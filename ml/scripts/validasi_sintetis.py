"""Validate relational, temporal, capacity, and hourly consistency of synthetic data."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd

TABLE_COUNT = 27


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


def validate(data: Path) -> dict:
    visits = pd.read_csv(data / "visits.csv")
    queue = pd.read_csv(data / "queue.csv")
    usage = pd.read_csv(data / "table_usage.csv")
    hourly = pd.read_csv(data / "hourly_summary.csv")
    calibration = json.loads((data / "calibration.json").read_text(encoding="utf-8"))

    visit_ids = set(visits.visit_id)
    assert visits.visit_id.is_unique
    assert queue.queue_id.is_unique
    assert set(queue.visit_id).issubset(visit_ids)
    assert set(usage.visit_id).issubset(visit_ids)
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
    assert (
        pd.to_datetime(seated_visits.departure_time, utc=True)
        == pd.to_datetime(usage_by_visit.occupancy_end_time, utc=True)
    ).all()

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
    departure_times = pd.to_datetime(visits.departure_time, utc=True, errors="coerce").dt.tz_convert("Asia/Jakarta")
    visit_waits = (seating_times - arrival_times).dt.total_seconds().div(60).round(2)
    usage_starts = pd.to_datetime(usage.occupancy_start_time, utc=True).dt.tz_convert("Asia/Jakarta")
    usage_ends = pd.to_datetime(usage.occupancy_end_time, utc=True).dt.tz_convert("Asia/Jakarta")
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
        },
        "unique_visit_ids": visits.visit_id.nunique(),
        "unique_queue_ids": queue.queue_id.nunique(),
        "queue_visit_reference_issues": int((~queue.visit_id.isin(visit_ids)).sum()),
        "table_usage_visit_reference_issues": int((~usage.visit_id.isin(visit_ids)).sum()),
        "seated_visit_usage_mismatches": int(len(set(seated_visits.index) ^ set(usage.visit_id))),
        "waiting_timestamp_mismatches": int(
            not np.allclose(actual_wait.to_numpy(), wait[completed].astype(float).round(2).to_numpy())
        ),
        "incomplete_rows_with_wait": int((~completed & wait.notna()).sum()),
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
    (data / "validation.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=Path(__file__).resolve().parents[1] / "data" / "sintetis")
    args = parser.parse_args()
    validate(args.data)


if __name__ == "__main__":
    main()
