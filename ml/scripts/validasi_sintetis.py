"""Validate relational, temporal, capacity, and hourly consistency of synthetic data."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

from simulasi_antrean import TABLES

TABLE_COUNT = len(TABLES)


def _interval_count(queue: pd.DataFrame, at: pd.Timestamp) -> tuple[int, int]:
    entry = pd.to_datetime(queue["queue_entry_timestamp"], utc=True).dt.tz_convert("Asia/Jakarta")
    seat = pd.to_datetime(
        queue["seating_timestamp"], utc=True, errors="coerce"
    ).dt.tz_convert("Asia/Jakarta")
    waiting = (entry < at) & (seat.isna() | (seat >= at))
    return int(waiting.sum()), int(queue.loc[waiting, "group_size"].sum())


def _hour_peak(queue: pd.DataFrame, start: pd.Timestamp, end: pd.Timestamp) -> tuple[int, int]:
    entry = pd.to_datetime(queue["queue_entry_timestamp"], utc=True).dt.tz_convert("Asia/Jakarta")
    seat = pd.to_datetime(
        queue["seating_timestamp"], utc=True, errors="coerce"
    ).dt.tz_convert("Asia/Jakarta")
    active_groups, active_guests = _interval_count(queue, start)
    peak_groups, peak_guests = active_groups, active_guests

    events = []
    for row_index, row in queue.iterrows():
        if pd.notna(seat.loc[row_index]) and start <= seat.loc[row_index] < end:
            events.append((seat.loc[row_index], 0, -1, -int(row["group_size"])))
        if start <= entry.loc[row_index] < end:
            events.append((entry.loc[row_index], 1, 1, int(row["group_size"])))
    events.sort(key=lambda event: (event[0], event[1]))
    for _, _, group_delta, guest_delta in events:
        active_groups += group_delta
        active_guests += guest_delta
        peak_groups = max(peak_groups, active_groups)
        peak_guests = max(peak_guests, active_guests)
    return peak_groups, peak_guests


def _validate_attendance_status(visits: pd.DataFrame) -> None:
    if not visits["attendance_status"].isin({"attended", "no_show"}).all():
        raise ValueError("attendance_status hanya boleh attended atau no_show")


def _validate_v3(visits: pd.DataFrame, queue: pd.DataFrame,
                 usage: pd.DataFrame, hourly: pd.DataFrame,
                 daily_visitors: pd.DataFrame, calibration: dict,
                 report_path: Path, schema_version: int = 3) -> dict:
    required_visit_columns = {
        "visit_id", "visit_date", "arrival_time", "group_size", "day_type",
        "is_national_holiday", "attendance_status", "assigned_table_id",
        "seating_start_time", "table_available_time", "allocation_id",
        "arrangement_type", "allocation_configuration_id", "effective_capacity",
        "serviceability_status",
    }
    required_queue_columns = {
        "queue_id", "visit_id", "visit_date", "queue_number",
        "queue_entry_timestamp", "seating_timestamp", "waiting_time_minutes",
        "queue_status", "group_size", "allocation_id", "serviceability_status",
    }
    required_usage_columns = {
        "allocation_id", "visit_id", "arrangement_type",
        "allocation_configuration_id", "table_id", "table_capacity",
        "effective_capacity", "guests_assigned_to_table",
        "occupancy_start_time", "occupancy_end_time", "occupancy_duration_minutes",
    }
    if schema_version == 4:
        required_visit_columns.update({
            "meal_start_time",
            "meal_end_time",
            "meal_duration_minutes",
            "seating_to_meal_start_delay_minutes",
            "cleaning_start_time",
            "cleaning_end_time",
            "cleaning_duration_minutes",
            "post_meal_cleaning_delay_minutes",
            "table_ready_time",
        })
    assert required_visit_columns.issubset(visits.columns)
    assert required_queue_columns.issubset(queue.columns)
    assert required_usage_columns.issubset(usage.columns)
    assert calibration["simulation_schema_version"] == schema_version
    assert calibration["synthetic_data"] is True
    assert calibration["simulation_timezone"] == "Asia/Jakarta"
    assert calibration["daily_visitors_dataset"]["synthetic_data"] is True
    service_values = None
    if schema_version == 4:
        service_model = calibration.get("service_event_model")
        assert isinstance(service_model, dict)
        assert service_model["active"] is True
        assert service_model["status"] == "active_scenario"
        assert service_model["meal_start_definition"] == (
            "seating_start_time plus explicit scenario delay"
        )
        assert service_model["table_ready_definition"] == "cleaning_end_time"
        assert service_model["food_preparation"]["status"] == "unresolved"
        assert service_model["food_preparation"]["active"] is False
        assert service_model["food_preparation"]["timestamps_generated"] is False
        assert calibration["table_occupancy_duration_config"]["used_in_simulation"] is False

        service_values = {}
        parameters = calibration["run_configuration"]["parameters"]
        for name in (
            "meal_duration_minutes",
            "seating_to_meal_start_delay_minutes",
            "cleaning_duration_minutes",
            "post_meal_cleaning_delay_minutes",
        ):
            record = parameters[name]
            assert record["provenance"] == "scenario_assumption"
            assert record["used_in_simulation"] is True
            service_values[name] = int(record["value"])
            assert service_model[name] == service_values[name]
        assert 20 <= service_values["meal_duration_minutes"] <= 30
        assert service_values["seating_to_meal_start_delay_minutes"] >= 0
        assert 2 <= service_values["cleaning_duration_minutes"] <= 10
        assert service_values["post_meal_cleaning_delay_minutes"] >= 0

    _validate_attendance_status(visits)
    assert visits.visit_id.is_unique
    assert queue.queue_id.is_unique
    assert queue.visit_id.is_unique
    assert usage.allocation_id.notna().all()
    assert set(usage.visit_id).issubset(set(visits.visit_id))
    assert set(queue.visit_id).issubset(set(visits.visit_id))

    table_capacity = dict(TABLES)
    catalog = calibration.get("allocation_configuration_catalog")
    assert isinstance(catalog, list)
    catalog_by_id = {entry.get("configuration_id"): entry for entry in catalog}
    assert len(catalog_by_id) == len(catalog)
    assert all(isinstance(key, str) and key for key in catalog_by_id)
    for configuration in catalog:
        arrangement = configuration.get("arrangement_type")
        table_ids = configuration.get("table_ids")
        effective_capacity = configuration.get("effective_capacity")
        assert arrangement in {"joined_tables", "split_tables"}
        assert isinstance(table_ids, list) and len(table_ids) >= 2
        assert len(table_ids) == len(set(table_ids))
        assert set(table_ids).issubset(table_capacity)
        assert isinstance(effective_capacity, int)
        assert 1 <= effective_capacity <= sum(table_capacity[table_id] for table_id in table_ids)
        if arrangement == "split_tables":
            entries = configuration.get("guest_counts_by_group_size")
            assert isinstance(entries, list) and entries
            seen_sizes = set()
            for entry in entries:
                size = entry.get("group_size")
                counts = entry.get("table_guest_counts")
                assert isinstance(size, int) and 1 <= size <= effective_capacity
                assert size not in seen_sizes
                assert isinstance(counts, list) and len(counts) == len(table_ids)
                assert all(
                    isinstance(count, int)
                    and 1 <= count <= table_capacity[table_id]
                    for count, table_id in zip(counts, table_ids)
                )
                assert sum(counts) == size
                seen_sizes.add(size)
        else:
            assert "guest_counts_by_group_size" not in configuration

    def has_compatible_allocation(group_size: int) -> bool:
        if any(capacity >= group_size for capacity in table_capacity.values()):
            return True
        for configuration in catalog:
            if group_size > configuration["effective_capacity"]:
                continue
            if configuration["arrangement_type"] == "joined_tables":
                return True
            if any(
                item["group_size"] == group_size
                for item in configuration["guest_counts_by_group_size"]
            ):
                return True
        return False

    visit_ids = set(visits.visit_id)
    visit_table = visits.set_index("visit_id")
    no_show = visits.attendance_status.eq("no_show")
    seated = visits.seating_start_time.notna()
    unseated_allocation_columns = [
        "allocation_id",
        "arrangement_type",
        "allocation_configuration_id",
        "effective_capacity",
    ]
    assert visits.loc[no_show, "serviceability_status"].eq("not_attended").all()
    assert visits.loc[seated, "serviceability_status"].eq("seated").all()
    assert visits.loc[no_show, "allocation_id"].isna().all()
    assert visits.loc[~seated, "allocation_id"].isna().all()
    assert visits.loc[~seated, unseated_allocation_columns].isna().all().all()
    assert visits.loc[seated, "allocation_id"].notna().all()
    assert visits.loc[seated, "allocation_id"].is_unique
    assert set(visits.loc[seated, "allocation_id"]) == set(usage.allocation_id)
    assert set(visits.loc[seated, "visit_id"]) == set(usage.visit_id)

    service_event_violations = 0
    if schema_version == 4:
        service_columns = [
            "meal_start_time",
            "meal_end_time",
            "meal_duration_minutes",
            "seating_to_meal_start_delay_minutes",
            "cleaning_start_time",
            "cleaning_end_time",
            "cleaning_duration_minutes",
            "post_meal_cleaning_delay_minutes",
            "table_ready_time",
        ]
        assert visits.loc[~seated, service_columns].isna().all().all()
        for visit in visits.loc[seated].itertuples(index=False):
            meal_start = pd.to_datetime(visit.meal_start_time, utc=True)
            meal_end = pd.to_datetime(visit.meal_end_time, utc=True)
            cleaning_start = pd.to_datetime(visit.cleaning_start_time, utc=True)
            cleaning_end = pd.to_datetime(visit.cleaning_end_time, utc=True)
            table_ready = pd.to_datetime(visit.table_ready_time, utc=True)
            seating_start = pd.to_datetime(visit.seating_start_time, utc=True)
            table_available = pd.to_datetime(visit.table_available_time, utc=True)
            occupancy_minutes = int(visit.table_occupancy_duration_minutes)

            assert int(visit.meal_duration_minutes) == service_values["meal_duration_minutes"]
            assert int(visit.seating_to_meal_start_delay_minutes) == (
                service_values["seating_to_meal_start_delay_minutes"]
            )
            assert int(visit.cleaning_duration_minutes) == (
                service_values["cleaning_duration_minutes"]
            )
            assert int(visit.post_meal_cleaning_delay_minutes) == (
                service_values["post_meal_cleaning_delay_minutes"]
            )
            assert meal_start - seating_start == pd.Timedelta(
                minutes=service_values["seating_to_meal_start_delay_minutes"]
            )
            assert meal_end - meal_start == pd.Timedelta(
                minutes=service_values["meal_duration_minutes"]
            )
            assert cleaning_start - meal_end == pd.Timedelta(
                minutes=service_values["post_meal_cleaning_delay_minutes"]
            )
            assert cleaning_end - cleaning_start == pd.Timedelta(
                minutes=service_values["cleaning_duration_minutes"]
            )
            assert table_ready == cleaning_end == table_available
            assert occupancy_minutes == (
                service_values["seating_to_meal_start_delay_minutes"]
                + service_values["meal_duration_minutes"]
                + service_values["post_meal_cleaning_delay_minutes"]
                + service_values["cleaning_duration_minutes"]
            )
            assert visit.occupancy_duration_class == "service_events"

    overlap_errors = 0
    for allocation_id, rows in usage.groupby("allocation_id", sort=False):
        assert rows.visit_id.nunique() == 1
        assert rows.arrangement_type.nunique() == 1
        assert rows.allocation_configuration_id.nunique() == 1
        assert rows.effective_capacity.nunique() == 1
        assert rows.occupancy_start_time.nunique() == 1
        assert rows.occupancy_end_time.nunique() == 1
        assert rows.table_id.is_unique
        visit_id = rows.visit_id.iloc[0]
        visit = visit_table.loc[visit_id]
        arrangement = rows.arrangement_type.iloc[0]
        configuration_id = rows.allocation_configuration_id.iloc[0]
        effective_capacity = int(rows.effective_capacity.iloc[0])
        group_size = int(visit.group_size)
        table_ids = tuple(rows.table_id)
        assert rows.table_id.isin(table_capacity).all()
        assert rows.table_id.map(table_capacity).eq(rows.table_capacity).all()
        assert group_size <= effective_capacity
        assert pd.to_datetime(rows.occupancy_start_time, utc=True).nunique() == 1
        assert pd.to_datetime(rows.occupancy_end_time, utc=True).nunique() == 1
        elapsed = (
            pd.to_datetime(rows.occupancy_end_time, utc=True)
            - pd.to_datetime(rows.occupancy_start_time, utc=True)
        ).dt.total_seconds().div(60)
        recorded = pd.to_numeric(rows.occupancy_duration_minutes, errors="raise")
        assert np.allclose(elapsed.to_numpy(), recorded.to_numpy())
        assert rows.occupancy_duration_minutes.nunique() == 1

        if arrangement == "single_table":
            assert len(rows) == 1
            assert configuration_id == f"single:{rows.table_id.iloc[0]}"
            assert effective_capacity == table_capacity[rows.table_id.iloc[0]]
            assert visit.assigned_table_id == rows.table_id.iloc[0]
            assert rows.guests_assigned_to_table.iloc[0] == group_size
        else:
            assert arrangement in {"joined_tables", "split_tables"}
            assert configuration_id in catalog_by_id
            configuration = catalog_by_id[configuration_id]
            assert arrangement == configuration["arrangement_type"]
            assert set(table_ids) == set(configuration["table_ids"])
            assert effective_capacity == configuration["effective_capacity"]
            assert pd.isna(visit.assigned_table_id)
            if arrangement == "joined_tables":
                assert rows.guests_assigned_to_table.isna().all()
            else:
                group_template = next(
                    (
                        item["table_guest_counts"]
                        for item in configuration["guest_counts_by_group_size"]
                        if item["group_size"] == group_size
                    ),
                    None,
                )
                assert group_template is not None
                expected_counts = dict(zip(configuration["table_ids"], group_template))
                recorded_counts = rows.set_index("table_id").guests_assigned_to_table
                assert recorded_counts.map(lambda value: int(value)).to_dict() == expected_counts
                assert int(recorded_counts.sum()) == group_size

        assert visit.arrangement_type == arrangement
        assert visit.allocation_configuration_id == configuration_id
        assert int(visit.effective_capacity) == effective_capacity
        assert visit.allocation_id == allocation_id
        assert pd.to_datetime(visit.seating_start_time, utc=True) == pd.to_datetime(
            rows.occupancy_start_time.iloc[0], utc=True
        )
        assert pd.to_datetime(visit.table_available_time, utc=True) == pd.to_datetime(
            rows.occupancy_end_time.iloc[0], utc=True
        )

    usage_times = usage.assign(
        _start=pd.to_datetime(usage.occupancy_start_time, utc=True),
        _end=pd.to_datetime(usage.occupancy_end_time, utc=True),
    )
    for _, rows in usage_times.sort_values("_start").groupby("table_id"):
        overlap_errors += int(
            (
                rows._start.iloc[1:].reset_index(drop=True)
                < rows._end.iloc[:-1].reset_index(drop=True)
            ).sum()
        )
    assert overlap_errors == 0

    attended_ids = set(visits.loc[visits.attendance_status.eq("attended"), "visit_id"])
    no_show_ids = set(visits.loc[no_show, "visit_id"])
    seated_ids = set(visits.loc[seated, "visit_id"])
    queued_ids = set(queue.visit_id)
    assert no_show_ids.isdisjoint(seated_ids | queued_ids)
    pending_queue_ids = set(queue.loc[~queue.queue_status.eq("duduk"), "visit_id"])
    assert attended_ids.difference(seated_ids) == pending_queue_ids
    assert queued_ids.issubset(attended_ids)
    assert queue.visit_id.map(visit_table.group_size).eq(queue.group_size).all()
    assert queue.visit_id.map(visit_table.serviceability_status).eq(
        queue.serviceability_status
    ).all()
    for row in queue.itertuples(index=False):
        visit = visit_table.loc[row.visit_id]
        if row.queue_status == "duduk":
            assert row.serviceability_status == "seated"
            assert row.allocation_id == visit.allocation_id
            assert pd.notna(row.seating_timestamp)
            assert pd.notna(row.waiting_time_minutes)
        else:
            assert pd.isna(row.seating_timestamp)
            assert pd.isna(row.waiting_time_minutes)
            assert pd.isna(row.allocation_id)
            if row.serviceability_status == "incompatible":
                assert row.queue_status == "tidak_kompatibel"
                assert not has_compatible_allocation(int(row.group_size))
            else:
                assert row.serviceability_status == "right_censored"
                assert row.queue_status == "belum_duduk_akhir_simulasi"
                assert has_compatible_allocation(int(row.group_size))

    entry = pd.to_datetime(queue.queue_entry_timestamp, utc=True)
    seat_times = pd.to_datetime(queue.seating_timestamp, utc=True, errors="coerce")
    waiting_times = pd.to_numeric(queue.waiting_time_minutes, errors="coerce")
    completed_queue = queue.queue_status.eq("duduk")
    actual_wait = (
        seat_times[completed_queue] - entry[completed_queue]
    ).dt.total_seconds().div(60).round(2)
    assert np.allclose(
        actual_wait.to_numpy(),
        waiting_times[completed_queue].astype(float).round(2).to_numpy(),
    )
    assert (seat_times[completed_queue] >= entry[completed_queue]).all()

    arrival_times = pd.to_datetime(visits.arrival_time, utc=True).dt.tz_convert("Asia/Jakarta")
    seating_times = pd.to_datetime(
        visits.seating_start_time, utc=True, errors="coerce"
    ).dt.tz_convert("Asia/Jakarta")
    dates = pd.date_range(
        start=calibration["simulation_start_date"],
        periods=int(calibration["days"]),
        freq="D",
    ).strftime("%Y-%m-%d").tolist()
    expected_daily = {}
    attended_visits = visits.loc[visits.attendance_status.eq("attended")]
    for date in dates:
        rows = attended_visits.loc[attended_visits.visit_date.eq(date)]
        expected_daily[date] = (len(rows), int(rows.group_size.sum()))
    assert daily_visitors.date.astype(str).tolist() == dates
    daily_mismatches = 0
    for row in daily_visitors.itertuples(index=False):
        expected_groups, expected_guests = expected_daily[row.date]
        daily_mismatches += int(row.total_groups != expected_groups)
        daily_mismatches += int(row.total_visitors != expected_guests)
    assert daily_mismatches == 0

    queue_by_date = {date: rows for date, rows in queue.groupby("visit_date")}
    hourly_errors = arrival_errors = seating_errors = snapshot_errors = 0
    for row in hourly.itertuples(index=False):
        start = pd.Timestamp(f"{row.date} {row.hour:02d}:00", tz="Asia/Jakarta")
        end = start + pd.Timedelta(hours=1)
        date_queue = queue_by_date.get(row.date, queue.iloc[0:0])
        start_groups, start_guests = _interval_count(date_queue, start)
        end_groups, end_guests = _interval_count(date_queue, end)
        peak_groups, peak_guests = _hour_peak(date_queue, start, end)
        hourly_errors += sum((
            row.queue_length_start != start_groups,
            row.queue_guests_start != start_guests,
            row.queue_length_end != end_groups,
            row.queue_guests_end != end_guests,
            row.queue_length_peak != peak_groups,
            row.queue_guests_peak != peak_guests,
            row.queue_length != row.queue_length_peak,
        ))
        arrivals_this_hour = (
            visits.attendance_status.eq("attended")
            & (arrival_times >= start)
            & (arrival_times < end)
        )
        seated_this_hour = seating_times.notna() & (seating_times >= start) & (seating_times < end)
        arrival_errors += int(row.arriving_groups != int(arrivals_this_hour.sum()))
        arrival_errors += int(
            row.arriving_guests
            != int(visits.loc[arrivals_this_hour, "group_size"].sum())
        )
        seating_errors += int(row.groups_seated != int(seated_this_hour.sum()))
        expected_waits = (
            seating_times[seated_this_hour] - arrival_times[seated_this_hour]
        ).dt.total_seconds().div(60).round(2)
        expected_average = round(float(expected_waits.mean()), 2) if len(expected_waits) else None
        expected_maximum = round(float(expected_waits.max()), 2) if len(expected_waits) else None
        recorded_average = (
            None if pd.isna(row.average_waiting_time_minutes)
            else row.average_waiting_time_minutes
        )
        recorded_maximum = (
            None if pd.isna(row.maximum_observed_waiting_time_minutes)
            else row.maximum_observed_waiting_time_minutes
        )
        seating_errors += int(recorded_average != expected_average)
        seating_errors += int(recorded_maximum != expected_maximum)
        occupied_start = int(
            (
                (pd.to_datetime(usage.occupancy_start_time, utc=True).dt.tz_convert("Asia/Jakarta") < start)
                & (pd.to_datetime(usage.occupancy_end_time, utc=True).dt.tz_convert("Asia/Jakarta") > start)
            ).sum()
        )
        occupied_end = int(
            (
                (pd.to_datetime(usage.occupancy_start_time, utc=True).dt.tz_convert("Asia/Jakarta") < end)
                & (pd.to_datetime(usage.occupancy_end_time, utc=True).dt.tz_convert("Asia/Jakarta") > end)
            ).sum()
        )
        snapshot_errors += int(row.occupied_tables_start != occupied_start)
        snapshot_errors += int(row.available_tables_start != TABLE_COUNT - occupied_start)
        snapshot_errors += int(row.occupied_tables_end != occupied_end)
        snapshot_errors += int(row.available_tables_end != TABLE_COUNT - occupied_end)
    assert hourly_errors == arrival_errors == seating_errors == snapshot_errors == 0

    report = {
        "schema_version": schema_version,
        "dataset_rows": {
            "visits": len(visits),
            "queue": len(queue),
            "table_usage": len(usage),
            "hourly_summary": len(hourly),
            "daily_visitors": len(daily_visitors),
        },
        "unique_visit_ids": visits.visit_id.nunique(),
        "unique_queue_ids": queue.queue_id.nunique(),
        "table_usage_visit_reference_issues": int((~usage.visit_id.isin(visit_ids)).sum()),
        "seated_visit_usage_mismatches": int(len(set(visits.loc[seated, "allocation_id"]) ^ set(usage.allocation_id))),
        "table_capacity_violations": 0,
        "table_overlap_violations": overlap_errors,
        "allocation_atomicity_violations": 0,
        "daily_visitor_mismatches": daily_mismatches,
        "hourly_measurement_mismatches": hourly_errors,
        "hourly_arrival_measurement_mismatches": arrival_errors,
        "hourly_seating_measurement_mismatches": seating_errors,
        "hourly_table_snapshot_mismatches": snapshot_errors,
    }
    if schema_version == 4:
        report.update({
            "service_event_timeline_violations": service_event_violations,
            "food_preparation_modeled": False,
        })
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return report


def validate(data: Path) -> dict:
    report_path = data / "validation.json"
    if report_path.exists():
        raise FileExistsError(
            f"{report_path} sudah ada; pilih folder output/validasi baru."
        )

    visits = pd.read_csv(data / "visits.csv")
    _validate_attendance_status(visits)
    queue = pd.read_csv(data / "queue.csv")
    usage = pd.read_csv(data / "table_usage.csv")
    hourly = pd.read_csv(data / "hourly_summary.csv")
    daily_visitors = pd.read_csv(data / "daily_visitors.csv")
    calibration = json.loads((data / "calibration.json").read_text(encoding="utf-8"))
    schema_version = int(calibration.get("simulation_schema_version", 1))
    if schema_version in {3, 4}:
        return _validate_v3(
            visits,
            queue,
            usage,
            hourly,
            daily_visitors,
            calibration,
            report_path,
            schema_version=schema_version,
        )
    if schema_version not in {1, 2}:
        raise ValueError(f"simulation_schema_version tidak didukung: {schema_version}")
    daily_metadata = calibration["daily_visitors_dataset"]
    assert calibration["synthetic_data"] is True
    assert calibration["simulation_timezone"] == "Asia/Jakarta"
    assert daily_metadata["target"] == "total_visitors"
    assert daily_metadata["synthetic_data"] is True
    assert daily_metadata["seed"] == calibration["seed"]
    assert daily_metadata["includes_attended_unseated_groups"] is True
    assert daily_metadata["excludes_no_shows"] is True
    assert daily_metadata["holiday_uplift_applied"] is False
    booking_policy_issues = 0
    walk_in_no_show_issues = 0
    if schema_version >= 2:
        assert daily_metadata["target_semantics"] == "expected_attended_visitors; daily realized totals vary"
        assert calibration["visitor_target_semantics"] == "expected_attended_visitors"
        booking_config = calibration["booking_configuration"]
        booking_proportion = float(booking_config["weekday_booking_proportion"])
        no_show_probability = float(booking_config["booking_no_show_probability"])
        assert 0 <= booking_proportion <= 1
        assert 0 <= no_show_probability < 1
        assert booking_config["weekend_booking_proportion"] == 0

        expected_attendance = calibration["expected_attendance_factor"]
        expected_group_size = float(calibration["expected_group_size"])
        demand_multiplier = float(calibration["demand_multiplier"])
        assert np.isclose(
            expected_attendance["weekday"],
            1 - booking_proportion * no_show_probability,
        )
        assert expected_attendance["weekend"] == 1
        expected_groups = calibration["expected_groups_per_day"]
        assert np.isclose(
            expected_groups["weekday"],
            calibration["weekday_visitors_target"] * demand_multiplier
            / (expected_group_size * expected_attendance["weekday"]),
        )
        assert np.isclose(
            expected_groups["weekend"],
            calibration["weekend_visitors_target"] * demand_multiplier
            / (expected_group_size * expected_attendance["weekend"]),
        )

        assert "visit_type" in visits.columns
        valid_visit_types = visits.visit_type.isin({"booking", "walk_in"})
        booking_on_weekend = visits.visit_type.eq("booking") & visits.day_type.eq("weekend")
        walk_in_no_show = visits.visit_type.eq("walk_in") & visits.attendance_status.eq("no_show")
        booking_policy_issues = int((~valid_visit_types).sum() + booking_on_weekend.sum())
        walk_in_no_show_issues = int(walk_in_no_show.sum())
        assert booking_policy_issues == 0
        assert walk_in_no_show_issues == 0

    group_size_configuration = daily_metadata.get("group_size_configuration", {})
    configured_distribution = group_size_configuration.get("probabilities")
    if configured_distribution is not None:
        configured_sizes = {
            int(entry["group_size"]) for entry in configured_distribution
        }
        assert set(pd.to_numeric(visits.group_size, errors="raise")).issubset(configured_sizes)

    visit_ids = set(visits.visit_id)
    assert visits.visit_id.is_unique
    assert queue.queue_id.is_unique
    assert set(queue.visit_id).issubset(visit_ids)
    assert set(usage.visit_id).issubset(visit_ids)
    assert usage.visit_id.is_unique
    table_capacity = dict(TABLES)
    assert usage.table_id.isin(table_capacity).all()
    assert usage.table_id.map(table_capacity).eq(usage.table_capacity).all()
    assert usage.number_of_guests_seated.le(usage.table_capacity).all()

    entry = pd.to_datetime(queue.queue_entry_timestamp, utc=True).dt.tz_convert("Asia/Jakarta")
    seat = pd.to_datetime(
        queue.seating_timestamp, utc=True, errors="coerce"
    ).dt.tz_convert("Asia/Jakarta")
    wait = pd.to_numeric(queue.waiting_time_minutes, errors="coerce")
    completed = queue.queue_status.eq("duduk")
    assert wait[~completed].isna().all()
    assert seat[~completed].isna().all()
    assert wait[completed].notna().all()
    assert seat[completed].notna().all()
    actual_wait = (seat[completed] - entry[completed]).dt.total_seconds().div(60).round(2)
    assert np.allclose(actual_wait.to_numpy(), wait[completed].astype(float).round(2).to_numpy())
    assert (seat[completed] >= entry[completed]).all()

    visit_table = visits.set_index("visit_id")
    assert queue.visit_id.map(visit_table.group_size).eq(queue.group_size).all()
    assert usage.visit_id.map(visit_table.group_size).eq(usage.number_of_guests_seated).all()
    usage_by_visit = usage.set_index("visit_id").sort_index()
    seated_visits = visits[visits.seating_start_time.notna()].set_index("visit_id").sort_index()
    assert set(seated_visits.index) == set(usage.visit_id)
    assert (
        seated_visits.assigned_table_id
        == usage_by_visit.table_id
    ).all()
    assert (
        pd.to_datetime(seated_visits.seating_start_time, utc=True)
        == pd.to_datetime(usage_by_visit.occupancy_start_time, utc=True)
    ).all()
    available_column = "table_available_time" if "table_available_time" in visits else "departure_time"
    assert (
        pd.to_datetime(seated_visits[available_column], utc=True)
        == pd.to_datetime(usage_by_visit.occupancy_end_time, utc=True)
    ).all()
    duration_column = (
        "table_occupancy_duration_minutes"
        if "table_occupancy_duration_minutes" in visits
        else "seating_duration_minutes"
    )
    start_times = pd.to_datetime(usage.occupancy_start_time, utc=True)
    end_times = pd.to_datetime(usage.occupancy_end_time, utc=True)
    elapsed_minutes = (end_times - start_times).dt.total_seconds().div(60)
    recorded_duration = pd.to_numeric(usage.occupancy_duration_minutes, errors="coerce")
    assert np.allclose(elapsed_minutes.to_numpy(), recorded_duration.to_numpy())
    assert np.allclose(
        pd.to_numeric(seated_visits[duration_column], errors="coerce").sort_index().to_numpy(dtype=float),
        pd.to_numeric(usage_by_visit.occupancy_duration_minutes, errors="coerce").to_numpy(dtype=float),
    )
    duration_config = calibration.get("table_occupancy_duration_config")
    if duration_config:
        main_min, main_max = duration_config["main_minutes"]
        outlier_min, outlier_max = duration_config["outlier_minutes"]
        in_main_range = recorded_duration.between(main_min, main_max)
        in_outlier_range = recorded_duration.between(outlier_min, outlier_max)
        assert (in_main_range | in_outlier_range).all()
        if "occupancy_duration_class" in usage:
            assert usage.loc[in_main_range, "occupancy_duration_class"].eq("main").all()
            assert usage.loc[in_outlier_range, "occupancy_duration_class"].eq("outlier").all()

    arrivals = pd.to_datetime(visits.arrival_time, utc=True).dt.tz_convert("Asia/Jakarta")
    assert arrivals.dt.strftime("%Y-%m-%d").reset_index(drop=True).equals(
        visits.visit_date.astype(str).reset_index(drop=True)
    )
    arrival_minutes = arrivals.dt.hour * 60 + arrivals.dt.minute
    assert arrival_minutes.ge(9 * 60).all()
    assert arrival_minutes.lt(18 * 60).all()

    attended_ids = set(visits.loc[visits.attendance_status.eq("attended"), "visit_id"])
    no_show_ids = set(visits.loc[visits.attendance_status.eq("no_show"), "visit_id"])
    seated_ids = set(seated_visits.index)
    queued_ids = set(queue.visit_id)
    daily_columns = {
        "date",
        "day_of_week",
        "is_weekend",
        "is_national_holiday",
        "total_groups",
        "total_visitors",
    }
    assert daily_columns.issubset(daily_visitors.columns)
    simulation_dates = pd.date_range(
        start=calibration["simulation_start_date"],
        periods=int(calibration["days"]),
        freq="D",
    )
    expected_dates = simulation_dates.strftime("%Y-%m-%d").tolist()
    assert daily_visitors["date"].astype(str).tolist() == expected_dates
    assert daily_visitors["date"].is_unique
    daily_dates = pd.to_datetime(
        daily_visitors["date"], format="%Y-%m-%d", errors="raise"
    )
    assert pd.to_numeric(daily_visitors["day_of_week"], errors="raise").tolist() == (
        daily_dates.dt.dayofweek.tolist()
    )
    assert pd.api.types.is_bool_dtype(daily_visitors["is_weekend"])
    assert pd.api.types.is_bool_dtype(daily_visitors["is_national_holiday"])
    assert daily_visitors["is_weekend"].tolist() == daily_dates.dt.dayofweek.ge(5).tolist()
    holiday_dates = set(calibration["national_holiday_dates"])
    assert daily_visitors["is_national_holiday"].tolist() == (
        daily_visitors["date"].isin(holiday_dates).tolist()
    )

    attended_visits = visits.loc[
        visits.attendance_status.eq("attended"),
        ["visit_id", "visit_date", "group_size"],
    ].copy()
    attended_visits["group_size"] = pd.to_numeric(
        attended_visits["group_size"], errors="raise"
    )
    expected_totals = (
        attended_visits.groupby("visit_date")
        .agg(
            total_groups=("visit_id", "size"),
            total_visitors=("group_size", "sum"),
        )
        .reset_index()
        .rename(columns={"visit_date": "date"})
    )
    expected_daily = pd.DataFrame({"date": expected_dates}).merge(
        expected_totals, on="date", how="left", validate="one_to_one"
    )
    expected_daily[["total_groups", "total_visitors"]] = (
        expected_daily[["total_groups", "total_visitors"]]
        .fillna(0)
        .astype("int64")
    )
    daily_groups = pd.to_numeric(daily_visitors["total_groups"], errors="raise")
    daily_people = pd.to_numeric(daily_visitors["total_visitors"], errors="raise")
    assert (daily_groups >= 0).all() and (daily_groups % 1 == 0).all()
    assert (daily_people >= 0).all() and (daily_people % 1 == 0).all()
    daily_group_mismatches = int(
        not np.array_equal(daily_groups.to_numpy(), expected_daily.total_groups.to_numpy())
    )
    daily_visitor_mismatches = int(
        not np.array_equal(daily_people.to_numpy(), expected_daily.total_visitors.to_numpy())
    )
    assert daily_group_mismatches == 0
    assert daily_visitor_mismatches == 0

    assert no_show_ids.isdisjoint(seated_ids | queued_ids)
    assert attended_ids.difference(seated_ids).issubset(queued_ids)
    incomplete_ids = set(queue.loc[~queue.queue_status.eq("duduk"), "visit_id"])
    assert attended_ids.difference(seated_ids) == incomplete_ids
    assert queue.loc[~queue.queue_status.eq("duduk"), "waiting_time_minutes"].isna().all()
    assert queue.loc[~queue.queue_status.eq("duduk"), "seating_timestamp"].isna().all()

    dated_queue = queue.assign(_entry=entry).sort_values(["visit_date", "_entry", "queue_number"])
    chronological_regressions = 0
    for _, rows in dated_queue.groupby("visit_date", sort=False):
        chronological_regressions += int((rows._entry.diff().dt.total_seconds() < 0).sum())
    assert chronological_regressions == 0
    assert calibration["event_timestamp_regressions"] == 0

    overlap_errors = 0
    for _, rows in usage.assign(
        _start=pd.to_datetime(usage.occupancy_start_time, utc=True),
        _end=pd.to_datetime(usage.occupancy_end_time, utc=True),
    ).sort_values("_start").groupby("table_id"):
        overlap_errors += int((rows._start.iloc[1:].reset_index(drop=True)
                               < rows._end.iloc[:-1].reset_index(drop=True)).sum())
    assert overlap_errors == 0

    visit_dates = pd.to_datetime(visits.visit_date)
    expected_day_types = np.where(visit_dates.dt.dayofweek >= 5, "weekend", "weekday")
    assert np.array_equal(expected_day_types, visits.day_type.to_numpy())
    assert queue.visit_id.map(visit_table.day_type).eq(queue.day_type).all()
    if "is_national_holiday" in visits:
        visit_holidays = visits.set_index("visit_id").is_national_holiday.astype(bool)
        if "is_national_holiday" in queue:
            assert queue.visit_id.map(visit_holidays).eq(queue.is_national_holiday.astype(bool)).all()
        if "is_national_holiday" in hourly:
            holiday_dates = set(calibration.get("national_holiday_dates", []))
            assert hourly.is_national_holiday.notna().all()
            assert hourly.is_national_holiday.eq(hourly.date.isin(holiday_dates)).all()
    assert queue.groupby("visit_date").queue_number.apply(
        lambda values: values.is_unique and sorted(values.tolist()) == list(range(1, len(values) + 1))
    ).all()

    queue_by_date = {date: rows for date, rows in queue.groupby("visit_date")}
    hourly_errors = 0
    arrival_errors = 0
    seating_errors = 0
    table_snapshot_errors = 0
    arrival_times = pd.to_datetime(visits.arrival_time, utc=True).dt.tz_convert("Asia/Jakarta")
    seating_times = pd.to_datetime(visits.seating_start_time, utc=True, errors="coerce").dt.tz_convert("Asia/Jakarta")
    visit_waits = (seating_times - arrival_times).dt.total_seconds().div(60).round(2)
    usage_starts = start_times.dt.tz_convert("Asia/Jakarta")
    usage_ends = end_times.dt.tz_convert("Asia/Jakarta")
    for row in hourly.itertuples(index=False):
        start = pd.Timestamp(f"{row.date} {row.hour:02d}:00", tz="Asia/Jakarta")
        end = start + pd.Timedelta(hours=1)
        date_queue = queue_by_date.get(row.date, queue.iloc[0:0])
        start_groups, start_guests = _interval_count(date_queue, start)
        end_groups, end_guests = _interval_count(date_queue, end)
        peak_groups, peak_guests = _hour_peak(date_queue, start, end)
        checks = (
            row.queue_length_start == start_groups,
            row.queue_guests_start == start_guests,
            row.queue_length_end == end_groups,
            row.queue_guests_end == end_guests,
            row.queue_length_peak == peak_groups,
            row.queue_guests_peak == peak_guests,
            row.queue_length == row.queue_length_peak,
        )
        hourly_errors += sum(not check for check in checks)
        arrivals_this_hour = (visits.attendance_status.eq("attended")
                              & (arrival_times >= start) & (arrival_times < end))
        seated_this_hour = seating_times.notna() & (seating_times >= start) & (seating_times < end)
        expected_arrivals = int(arrivals_this_hour.sum())
        expected_guests = int(visits.loc[arrivals_this_hour, "group_size"].sum())
        expected_seated = int(seated_this_hour.sum())
        expected_waits = visit_waits[seated_this_hour]
        arrival_errors += int(row.arriving_groups != expected_arrivals)
        arrival_errors += int(row.arriving_guests != expected_guests)
        seating_errors += int(row.groups_seated != expected_seated)
        actual_avg_wait = round(float(expected_waits.mean()), 2) if len(expected_waits) else None
        actual_max_wait = round(float(expected_waits.max()), 2) if len(expected_waits) else None
        recorded_avg_wait = None if pd.isna(row.average_waiting_time_minutes) else row.average_waiting_time_minutes
        recorded_max_wait = (None if pd.isna(row.maximum_observed_waiting_time_minutes)
                             else row.maximum_observed_waiting_time_minutes)
        seating_errors += int(recorded_avg_wait != actual_avg_wait)
        seating_errors += int(recorded_max_wait != actual_max_wait)
        occupied_start = int(((usage_starts < start) & (usage_ends > start)).sum())
        occupied_end = int(((usage_starts < end) & (usage_ends > end)).sum())
        table_snapshot_errors += int(row.occupied_tables_start != occupied_start)
        table_snapshot_errors += int(row.available_tables_start != TABLE_COUNT - occupied_start)
        table_snapshot_errors += int(row.occupied_tables_end != occupied_end)
        table_snapshot_errors += int(row.available_tables_end != TABLE_COUNT - occupied_end)
    assert hourly_errors == 0
    assert arrival_errors == 0
    assert seating_errors == 0
    assert table_snapshot_errors == 0
    measured_peak_groups = int(hourly.queue_length_peak.max()) if len(hourly) else 0
    measured_peak_guests = int(hourly.queue_guests_peak.max()) if len(hourly) else 0
    assert calibration["peak_queue_groups"] == measured_peak_groups
    assert calibration["peak_queue_guests"] == measured_peak_guests

    report = {
        "dataset_rows": {
            "visits": len(visits),
            "queue": len(queue),
            "table_usage": len(usage),
            "hourly_summary": len(hourly),
            "daily_visitors": len(daily_visitors),
        },
        "unique_visit_ids": visits.visit_id.nunique(),
        "unique_queue_ids": queue.queue_id.nunique(),
        "daily_visitor_group_mismatches": daily_group_mismatches,
        "daily_visitor_total_mismatches": daily_visitor_mismatches,
        "booking_policy_violations": booking_policy_issues,
        "walk_in_no_show_violations": walk_in_no_show_issues,
        "queue_visit_reference_issues": int((~queue.visit_id.isin(visit_ids)).sum()),
        "table_usage_visit_reference_issues": int((~usage.visit_id.isin(visit_ids)).sum()),
        "seated_visit_usage_mismatches": int(len(set(seated_visits.index) ^ set(usage.visit_id))),
        "waiting_timestamp_mismatches": int(
            not np.allclose(actual_wait.to_numpy(), wait[completed].astype(float).round(2).to_numpy())
        ),
        "incomplete_rows_with_wait": int((~completed & wait.notna()).sum()),
        "attended_groups_missing_from_seating_and_queue": len(attended_ids.difference(seated_ids | queued_ids)),
        "table_capacity_violations": int((usage.number_of_guests_seated > usage.table_capacity).sum()),
        "table_overlap_violations": overlap_errors,
        "chronological_regressions": chronological_regressions,
        "hourly_measurement_mismatches": hourly_errors,
        "hourly_arrival_measurement_mismatches": arrival_errors,
        "hourly_seating_measurement_mismatches": seating_errors,
        "hourly_table_snapshot_mismatches": table_snapshot_errors,
        "hourly_peak_queue_groups": measured_peak_groups,
        "hourly_peak_queue_guests": measured_peak_guests,
        "calibration": calibration,
    }
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=Path(__file__).resolve().parents[1] / "data" / "sintetis")
    args = parser.parse_args()
    validate(args.data)


if __name__ == "__main__":
    main()
