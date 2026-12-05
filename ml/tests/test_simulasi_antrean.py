import json
import os
import subprocess
import sys
from dataclasses import replace
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from simulasi_antrean import (
    AllocationConfiguration,
    DEFAULT_SIMULATION_CONFIG,
    _SAMPLER_PROBABILITY_TOLERANCE,
    _allocation_candidates,
    _expected_group_count,
    _group_size,
    _is_no_show,
    _load_holiday_calendar,
    _normalized_arrival_weights,
    _oldest_eligible_index,
    _release_allocation,
    _reserve_allocation,
    _unseated_serviceability,
    TABLES,
    aggregate_daily_visitors,
    generate,
    is_arrival_allowed,
    load_run_configuration,
    main as simulator_main,
)
from validasi_sintetis import _validate_attendance_status, validate


def _short_test_occupancy_config(**overrides):
    return replace(
        DEFAULT_SIMULATION_CONFIG,
        main_occupancy_minutes=(1, 1),
        outlier_occupancy_minutes=(2, 2),
        outlier_probability=0,
        no_show_probability=0,
        **overrides,
    )


def test_schema_v3_joined_table_allocation_is_explicit_and_validated(tmp_path):
    configuration = AllocationConfiguration(
        configuration_id="test-joined-pair",
        arrangement_type="joined_tables",
        table_ids=("M01", "M02"),
        effective_capacity=8,
    )
    config = _short_test_occupancy_config(
        group_size_probabilities=((8, 1.0),),
        allocation_configurations=(configuration,),
    )

    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=64,
        config=config,
        schema_version=3,
    )
    visits = pd.read_csv(tmp_path / "visits.csv")
    usage = pd.read_csv(tmp_path / "table_usage.csv")
    hourly = pd.read_csv(tmp_path / "hourly_summary.csv")
    joined = visits.loc[visits.arrangement_type.eq("joined_tables")]

    assert not joined.empty
    assert joined.allocation_configuration_id.eq("test-joined-pair").all()
    assert joined.effective_capacity.eq(8).all()
    assert joined.assigned_table_id.isna().all()
    assert usage.groupby("allocation_id").table_id.nunique().eq(2).all()
    assert usage.guests_assigned_to_table.isna().all()
    assert int(hourly.groups_seated.sum()) == len(joined)
    assert validate(tmp_path)["table_overlap_violations"] == 0


def test_schema_v3_single_table_allocation_preserves_legacy_seating_behavior(tmp_path):
    config = _short_test_occupancy_config(
        group_size_probabilities=((4, 1.0),),
    )
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=32,
        config=config,
        schema_version=3,
    )
    visits = pd.read_csv(tmp_path / "visits.csv")
    usage = pd.read_csv(tmp_path / "table_usage.csv")
    seated = visits.loc[visits.arrangement_type.eq("single_table")]

    assert not seated.empty
    assert seated.assigned_table_id.notna().all()
    assert seated.effective_capacity.eq(
        seated.assigned_table_id.map(dict(TABLES))
    ).all()
    assert usage.groupby("allocation_id").table_id.nunique().eq(1).all()
    assert validate(tmp_path)["table_overlap_violations"] == 0


def test_schema_v3_split_table_allocation_records_guest_partition(tmp_path):
    configuration = AllocationConfiguration(
        configuration_id="test-split-pair",
        arrangement_type="split_tables",
        table_ids=("M03", "S04"),
        effective_capacity=10,
        guest_counts_by_group_size=((10, (4, 6)),),
    )
    config = _short_test_occupancy_config(
        group_size_probabilities=((10, 1.0),),
        allocation_configurations=(configuration,),
    )

    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=80,
        config=config,
        schema_version=3,
    )
    visits = pd.read_csv(tmp_path / "visits.csv")
    usage = pd.read_csv(tmp_path / "table_usage.csv")
    split = visits.loc[visits.arrangement_type.eq("split_tables")]

    assert not split.empty
    for allocation_id in split.allocation_id:
        rows = usage.loc[usage.allocation_id.eq(allocation_id)]
        assert sorted(rows.guests_assigned_to_table.astype(int).tolist()) == [4, 6]
        assert int(rows.guests_assigned_to_table.sum()) == 10
    assert int(pd.read_csv(tmp_path / "hourly_summary.csv").groups_seated.sum()) == len(split)
    assert validate(tmp_path)["allocation_atomicity_violations"] == 0


def test_schema_v4_requires_explicit_service_event_configuration(tmp_path):
    with pytest.raises(ValueError, match="schema v4 memerlukan"):
        generate(
            days=1,
            seed=2026,
            output=tmp_path / "unresolved-v4",
            weekday_visitors=0,
            weekend_visitors=0,
            schema_version=4,
        )
    assert not (tmp_path / "unresolved-v4").exists()

    configured = replace(
        DEFAULT_SIMULATION_CONFIG,
        meal_duration_minutes=20,
        seating_to_meal_start_delay_minutes=3,
        cleaning_duration_minutes=5,
        post_meal_cleaning_delay_minutes=0,
    )
    incomplete_config_path = _write_run_config(
        tmp_path / "missing-seating-delay.json",
        {
            "meal_duration_minutes": _parameter(20),
            "cleaning_duration_minutes": _parameter(5),
            "post_meal_cleaning_delay_minutes": _parameter(0),
        },
    )
    with pytest.raises(ValueError, match="dikonfigurasi bersama"):
        load_run_configuration(incomplete_config_path)

    wrong_provenance = _write_run_config(
        tmp_path / "wrong-seating-delay-provenance.json",
        {
            "seating_to_meal_start_delay_minutes": _parameter(
                3, "PIC_estimate", "No PIC delay estimate exists."
            )
        },
    )
    with pytest.raises(ValueError, match="scenario_assumption"):
        load_run_configuration(wrong_provenance)

    for schema_version in (2, 3):
        output = tmp_path / f"service-events-schema-{schema_version}"
        with pytest.raises(ValueError, match="memerlukan schema_version=4"):
            generate(
                days=1,
                seed=2026,
                output=output,
                weekday_visitors=0,
                weekend_visitors=0,
                config=configured,
                schema_version=schema_version,
            )
        assert not output.exists()


def test_schema_v4_models_meal_cleaning_and_table_readiness_separately(
    tmp_path,
):
    weekend_weights = [1.0] + [0.0] * 17
    config_path = _write_run_config(
        tmp_path / "service-events.json",
        {
            "seed": _parameter(2026),
            "group_size_probabilities": _parameter(
                [{"size": 4, "probability": 1.0}]
            ),
            "weekend_arrival_weights": _parameter(weekend_weights),
            "meal_duration_minutes": _parameter(
                20,
                note="Fixed scenario choice within the PIC-estimated 20-30 minute range.",
            ),
            "cleaning_duration_minutes": _parameter(
                10,
                note="Fixed scenario choice within the PIC-estimated 2-10 minute range.",
            ),
            "post_meal_cleaning_delay_minutes": _parameter(
                2,
                note="Explicit scenario delay; no PIC timing estimate is available.",
            ),
            "seating_to_meal_start_delay_minutes": _parameter(
                4,
                note="Explicit scenario delay; no PIC timing estimate is available.",
            ),
            "food_preparation_duration_minutes": _parameter(
                None,
                "unknown",
                "Measurement boundaries are unknown; do not activate.",
            ),
        },
    )
    values, config, provenance = load_run_configuration(config_path)
    unknown_provenance = {
        name: record
        for name, record in provenance.items()
        if record["provenance"] == "unknown"
    }

    outputs = [tmp_path / "service-events-first", tmp_path / "service-events-repeat"]
    stats_list = []
    for output in outputs:
        stats_list.append(
            generate(
                days=1,
                seed=values["seed"],
                output=output,
                weekday_visitors=0,
                weekend_visitors=240,
                config=config,
                configuration_provenance=provenance,
                unknown_parameter_records=unknown_provenance,
                schema_version=4,
            )
        )

    visits = pd.read_csv(outputs[0] / "visits.csv")
    usage = pd.read_csv(outputs[0] / "table_usage.csv")
    seated = visits.loc[visits.seating_start_time.notna()].copy()
    assert not seated.empty
    assert seated.meal_start_time.notna().all()
    assert seated.cleaning_start_time.notna().all()
    assert seated.seating_to_meal_start_delay_minutes.eq(4).all()
    assert (
        pd.to_datetime(seated.meal_start_time, utc=True)
        - pd.to_datetime(seated.seating_start_time, utc=True)
    ).dt.total_seconds().div(60).eq(4).all()
    assert (
        pd.to_datetime(seated.meal_end_time, utc=True)
        - pd.to_datetime(seated.meal_start_time, utc=True)
    ).dt.total_seconds().div(60).eq(20).all()
    assert (
        pd.to_datetime(seated.cleaning_start_time, utc=True)
        - pd.to_datetime(seated.meal_end_time, utc=True)
    ).dt.total_seconds().div(60).eq(2).all()
    assert (
        pd.to_datetime(seated.cleaning_end_time, utc=True)
        - pd.to_datetime(seated.cleaning_start_time, utc=True)
    ).dt.total_seconds().div(60).eq(10).all()
    assert pd.to_datetime(seated.table_ready_time, utc=True).equals(
        pd.to_datetime(seated.cleaning_end_time, utc=True)
    )
    assert pd.to_datetime(seated.table_available_time, utc=True).equals(
        pd.to_datetime(seated.table_ready_time, utc=True)
    )
    assert seated.table_occupancy_duration_minutes.eq(36).all()
    assert usage.occupancy_duration_minutes.eq(36).all()
    assert not any("food_preparation" in column for column in visits.columns)

    usage_times = usage.assign(
        start=pd.to_datetime(usage.occupancy_start_time, utc=True),
        end=pd.to_datetime(usage.occupancy_end_time, utc=True),
    )
    seated_by_visit = seated.set_index("visit_id")
    for row in usage_times.itertuples(index=False):
        visit = seated_by_visit.loc[row.visit_id]
        assert row.start == pd.to_datetime(visit.seating_start_time, utc=True)
        assert row.end == pd.to_datetime(visit.cleaning_end_time, utc=True)
    assert usage_times.groupby("table_id").size().max() > 1
    for _, table_rows in usage_times.sort_values("start").groupby("table_id"):
        assert (
            table_rows.start.iloc[1:].reset_index(drop=True)
            >= table_rows.end.iloc[:-1].reset_index(drop=True)
        ).all()

    calibration = json.loads(
        (outputs[0] / "calibration.json").read_text(encoding="utf-8")
    )
    service_model = calibration["service_event_model"]
    parameters = calibration["run_configuration"]["parameters"]
    assert calibration["simulation_schema_version"] == 4
    assert calibration["assumptions"]["table_occupancy_definition"] == (
        "Table occupancy starts at seating_start_time; meal_start_time = "
        "seating_start_time + seating_to_meal_start_delay_minutes "
        f"({config.seating_to_meal_start_delay_minutes} minutes); "
        "occupancy ends after cleaning at table_ready_time=cleaning_end_time"
    )
    assert service_model["active"] is True
    assert service_model["food_preparation"]["status"] == "unresolved"
    assert service_model["food_preparation"]["active"] is False
    assert service_model["food_preparation"]["timestamps_generated"] is False
    assert calibration["run_configuration"]["unknown_parameters_not_used"][
        "food_preparation_duration_minutes"
    ]["used_in_simulation"] is False
    for name in (
        "meal_duration_minutes",
        "seating_to_meal_start_delay_minutes",
        "cleaning_duration_minutes",
        "post_meal_cleaning_delay_minutes",
    ):
        assert parameters[name]["provenance"] == "scenario_assumption"
        assert parameters[name]["source"] == "configuration_file"
    for name in (
        "main_occupancy_minutes",
        "outlier_occupancy_minutes",
        "outlier_probability",
    ):
        assert parameters[name]["used_in_simulation"] is False

    report = validate(outputs[0])
    assert report["schema_version"] == 4
    assert report["service_event_timeline_violations"] == 0
    assert report["food_preparation_modeled"] is False
    pd.testing.assert_frame_equal(
        visits,
        pd.read_csv(outputs[1] / "visits.csv"),
    )
    pd.testing.assert_frame_equal(
        usage,
        pd.read_csv(outputs[1] / "table_usage.csv"),
    )
    assert stats_list[0] == stats_list[1]


def test_multi_table_reservation_and_release_are_atomic():
    first = AllocationConfiguration(
        "test-shared-first", "joined_tables", ("M01", "M02"), 8
    )
    second = AllocationConfiguration(
        "test-shared-second", "joined_tables", ("M02", "S04"), 10
    )
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        allocation_configurations=(first, second),
    )
    first_candidate = next(
        candidate for candidate in _allocation_candidates(8, config)
        if candidate.configuration_id == "test-shared-first"
    )
    second_candidate = next(
        candidate for candidate in _allocation_candidates(8, config)
        if candidate.configuration_id == "test-shared-second"
    )
    busy_until = {table_id: None for table_id, _ in TABLES}
    busy_ids = {table_id: None for table_id in busy_until}
    active = {}
    release_at = pd.Timestamp("2026-08-01T10:00:00+07:00")

    assert _reserve_allocation(
        first_candidate, "A-1", release_at, busy_until, busy_ids, active
    )
    assert not _reserve_allocation(
        second_candidate, "A-2", release_at, busy_until, busy_ids, active
    )
    assert busy_ids["S04"] is None
    assert not _release_allocation(
        "A-1", busy_until, busy_ids, {"A-1": ("M01", "M02", "S04")}
    )
    assert busy_until["M01"] == busy_until["M02"] == release_at
    assert busy_ids["M01"] == busy_ids["M02"] == "A-1"
    assert _release_allocation("A-1", busy_until, busy_ids, active)
    assert all(value is None for value in busy_ids.values())
    assert not active


def test_oldest_eligible_selection_skips_only_incompatible_older_group():
    waiting = [{"size": 8}, {"size": 4}, {"size": 6}]
    available_sizes = {4, 6}

    assert _oldest_eligible_index(
        waiting, lambda size: size in available_sizes
    ) == 1
    assert _oldest_eligible_index(
        waiting[1:], lambda size: size in available_sizes
    ) == 0


def test_schema_v3_marks_incompatible_groups_without_fake_waiting(tmp_path):
    incompatible_config = _short_test_occupancy_config(
        group_size_probabilities=((20, 1.0),),
    )
    assert _unseated_serviceability(20, incompatible_config) == "incompatible"
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=200,
        config=incompatible_config,
        schema_version=3,
    )
    incompatible_visits = pd.read_csv(tmp_path / "visits.csv")
    incompatible_queue = pd.read_csv(tmp_path / "queue.csv")
    assert incompatible_visits.serviceability_status.eq("incompatible").all()
    assert incompatible_queue.queue_status.eq("tidak_kompatibel").all()
    assert incompatible_queue.waiting_time_minutes.isna().all()
    assert validate(tmp_path)["table_usage_visit_reference_issues"] == 0


def test_release_failure_does_not_become_right_censored_or_publish_outputs(
    tmp_path, monkeypatch
):
    censored_output = tmp_path / "censored"
    configuration = AllocationConfiguration(
        "test-censor-pair", "joined_tables", ("M01", "M02"), 8
    )
    censored_config = _short_test_occupancy_config(
        group_size_probabilities=((8, 1.0),),
        allocation_configurations=(configuration,),
    )
    assert _unseated_serviceability(8, censored_config) == "right_censored"
    def keep_allocation_occupied(*_args, **_kwargs):
        return False

    monkeypatch.setattr(
        "simulasi_antrean._release_allocation",
        keep_allocation_occupied,
    )
    with pytest.raises(RuntimeError, match="Release atomik gagal.*simulasi dibatalkan"):
        generate(
            days=1,
            seed=2026,
            output=censored_output,
            weekday_visitors=0,
            weekend_visitors=160,
            config=censored_config,
            schema_version=3,
        )

    generated_files = {
        "visits.csv",
        "queue.csv",
        "table_usage.csv",
        "hourly_summary.csv",
        "daily_visitors.csv",
        "calibration.json",
        "daily_peaks.json",
    }
    assert not any((censored_output / filename).exists() for filename in generated_files)
    assert not list(censored_output.glob(".simulasi-staging-*"))


def test_schema_v2_rejects_multi_table_configuration_without_changing_output_contract():
    configuration = AllocationConfiguration(
        "test-v2-guard", "joined_tables", ("M01", "M02"), 8
    )
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        allocation_configurations=(configuration,),
    )
    with pytest.raises(ValueError, match="schema_version=3"):
        generate(
            days=1,
            seed=2026,
            output=Path("unused-v2-output"),
            config=config,
        )


def test_daily_visitor_aggregation_counts_attended_unseated_groups_and_excludes_no_shows():
    visits = pd.DataFrame(
        [
            {
                "visit_id": "V1",
                "visit_date": "2026-08-01",
                "group_size": 10,
                "attendance_status": "attended",
                "seating_start_time": "2026-08-01T10:00:00+07:00",
            },
            {
                "visit_id": "V2",
                "visit_date": "2026-08-01",
                "group_size": 20,
                "attendance_status": "attended",
                "seating_start_time": None,
            },
            {
                "visit_id": "V3",
                "visit_date": "2026-08-01",
                "group_size": 15,
                "attendance_status": "no_show",
                "seating_start_time": None,
            },
            {
                "visit_id": "V4",
                "visit_date": "2026-08-02",
                "group_size": 8,
                "attendance_status": "no_show",
                "seating_start_time": None,
            },
        ]
    )

    daily = aggregate_daily_visitors(
        visits,
        simulation_dates=("2026-08-01", "2026-08-02", "2026-08-03"),
        holiday_dates=("2026-08-01",),
    )

    assert daily.date.tolist() == ["2026-08-01", "2026-08-02", "2026-08-03"]
    assert daily.day_of_week.tolist() == [5, 6, 0]
    assert daily.is_weekend.tolist() == [True, True, False]
    assert daily.is_national_holiday.tolist() == [True, False, False]
    assert daily.total_groups.tolist() == [2, 0, 0]
    assert daily.total_visitors.tolist() == [30, 0, 0]
    assert daily.date.is_unique

    duplicate = pd.concat([visits, visits.iloc[[0]]], ignore_index=True)
    with pytest.raises(ValueError, match="visit_id harus unik"):
        aggregate_daily_visitors(duplicate, simulation_dates=("2026-08-01",))


def test_shared_holiday_calendar_marks_dates_without_changing_weekday_category(tmp_path):
    generate(
        days=26,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=0,
    )
    daily = pd.read_csv(tmp_path / "daily_visitors.csv").set_index("date")

    assert daily.loc["2026-08-17", "is_national_holiday"]
    assert daily.loc["2026-08-25", "is_national_holiday"]
    assert not daily.loc["2026-08-18", "is_national_holiday"]
    assert not daily.loc["2026-08-17", "is_weekend"]
    assert not daily.loc["2026-08-25", "is_weekend"]
    metadata = json.loads((tmp_path / "calibration.json").read_text(encoding="utf-8"))
    assert metadata["assumptions"]["holiday_dates_source"] == "shared/data/libur-nasional.json"


def test_python_holiday_calendar_matches_api_names_and_keeps_estimates_explicit():
    calendar = _load_holiday_calendar()
    assert all(
        entry["certainty"] in {"official", "estimated"}
        for entry in calendar.values()
    )
    assert {
        date for date, entry in calendar.items() if entry["certainty"] == "estimated"
    } == {
        "2027-01-05",
        "2027-02-06",
        "2027-03-08",
        "2027-03-10",
        "2027-03-11",
        "2027-05-16",
        "2027-05-20",
        "2027-06-06",
        "2027-08-15",
    }

    script = (
        "import { namaLiburNasional } from './api/src/config/libur-nasional.js'; "
        "let input = ''; for await (const chunk of process.stdin) input += chunk; "
        "console.log(JSON.stringify(Object.fromEntries("
        "JSON.parse(input).map((date) => [date, namaLiburNasional(date)]))));"
    )
    result = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        cwd=ROOT.parent,
        input=json.dumps(list(calendar)),
        check=True,
        capture_output=True,
        text=True,
    )
    api_names = json.loads(result.stdout)
    assert api_names == {date: entry["name"] for date, entry in calendar.items()}


def test_group_size_scenarios_support_regular_sizes_and_large_groups():
    for size in (*range(4, 11), 20):
        config = replace(
            DEFAULT_SIMULATION_CONFIG,
            group_size_probabilities=((size, 1.0),),
        )
        assert _group_size(np.random.default_rng(2026), config) == size


def test_twenty_person_groups_are_generated_and_counted_when_configured(tmp_path):
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        no_show_probability=0,
        group_size_probabilities=((20, 1.0),),
    )
    stats = generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=400,
        config=config,
    )
    visits = pd.read_csv(tmp_path / "visits.csv")
    daily = pd.read_csv(tmp_path / "daily_visitors.csv")
    queue = pd.read_csv(tmp_path / "queue.csv")

    assert not visits.empty
    assert visits.group_size.eq(20).all()
    assert daily.total_visitors.iloc[0] == int(visits.group_size.sum())
    assert daily.total_visitors.iloc[0] == 20 * len(visits)
    assert stats["group_size_distribution"] == [{"group_size": 20, "probability": 1.0}]
    assert queue.visit_id.isin(visits.visit_id).all()
    assert queue.queue_status.eq("belum_duduk_akhir_simulasi").all()


def test_booking_no_show_rule_is_deterministic_and_walk_ins_never_no_show():
    assert _is_no_show("booking", 0.05, 0.049)
    assert not _is_no_show("booking", 0.05, 0.05)
    assert not _is_no_show("walk_in", 0.05, 0.0)


def test_daily_visitors_exclude_booking_no_shows_but_include_attended_groups():
    visits = pd.DataFrame(
        [
            {
                "visit_id": "V1",
                "visit_date": "2026-08-03",
                "group_size": 20,
                "visit_type": "booking",
                "attendance_status": "no_show",
            },
            {
                "visit_id": "V2",
                "visit_date": "2026-08-03",
                "group_size": 4,
                "visit_type": "walk_in",
                "attendance_status": "attended",
            },
            {
                "visit_id": "V3",
                "visit_date": "2026-08-03",
                "group_size": 10,
                "visit_type": "booking",
                "attendance_status": "attended",
            },
        ]
    )
    daily = aggregate_daily_visitors(visits, simulation_dates=("2026-08-03",))

    assert daily.total_groups.tolist() == [2]
    assert daily.total_visitors.tolist() == [14]


def test_generated_daily_visitors_match_attended_visits_and_preserve_existing_outputs(tmp_path):
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        no_show_probability=0,
        group_size_probabilities=((10, 1.0),),
    )
    shared = {
        "days": 1,
        "seed": 2026,
        "weekday_visitors": 0,
        "weekend_visitors": 200,
        "config": config,
        "holiday_dates": ("2026-08-01",),
    }
    first_output = tmp_path / "first"
    repeat_output = tmp_path / "repeat"
    generate(output=first_output, **shared)
    generate(output=repeat_output, **shared)

    visits = pd.read_csv(first_output / "visits.csv")
    repeat_visits = pd.read_csv(repeat_output / "visits.csv")
    queue = pd.read_csv(first_output / "queue.csv")
    usage = pd.read_csv(first_output / "table_usage.csv")
    daily = pd.read_csv(first_output / "daily_visitors.csv")
    repeat_daily = pd.read_csv(repeat_output / "daily_visitors.csv")
    validation = validate(first_output)

    attended = visits.loc[visits.attendance_status.eq("attended")]
    pd.testing.assert_frame_equal(visits, repeat_visits)
    assert daily.to_dict("records") == repeat_daily.to_dict("records")
    assert daily.date.tolist() == ["2026-08-01"]
    assert daily.is_weekend.tolist() == [True]
    assert daily.is_national_holiday.tolist() == [True]
    assert daily.total_groups.tolist() == [len(attended)]
    assert daily.total_visitors.tolist() == [int(attended.group_size.sum())]
    assert set(attended.visit_id) == set(queue.visit_id)
    assert queue.queue_status.eq("belum_duduk_akhir_simulasi").all()
    assert usage.empty
    assert validation["dataset_rows"]["daily_visitors"] == 1
    assert validation["daily_visitor_group_mismatches"] == 0
    assert validation["daily_visitor_total_mismatches"] == 0

    assert {"visit_id", "visit_date", "arrival_time", "group_size", "attendance_status"}.issubset(
        visits.columns
    )
    assert "visit_type" in visits.columns
    assert {"queue_entry_timestamp", "seating_timestamp", "waiting_time_minutes"}.issubset(
        queue.columns
    )
    assert {"occupancy_start_time", "occupancy_end_time"}.issubset(usage.columns)
    assert {"arriving_groups", "arriving_guests", "groups_seated"}.issubset(
        pd.read_csv(first_output / "hourly_summary.csv").columns
    )


def test_generator_refuses_existing_output_without_overwriting_or_partial_writes(tmp_path):
    output = tmp_path / "existing-output"
    output.mkdir()
    sentinel = output / "queue.csv"
    sentinel.write_text("preserve this file\n", encoding="utf-8")
    output_filenames = {
        "visits.csv",
        "queue.csv",
        "table_usage.csv",
        "hourly_summary.csv",
        "daily_visitors.csv",
        "calibration.json",
        "daily_peaks.json",
    }

    with pytest.raises(FileExistsError, match="pilih folder output baru"):
        generate(
            days=1,
            seed=2026,
            output=output,
            weekday_visitors=0,
            weekend_visitors=0,
        )

    assert sentinel.read_text(encoding="utf-8") == "preserve this file\n"
    assert {
        path.name for path in output.iterdir() if path.name in output_filenames
    } == {"queue.csv"}
    assert not list(output.glob(".simulasi-staging-*"))


def test_output_conflict_is_found_before_rng_initialization(tmp_path, monkeypatch):
    output = tmp_path / "conflicting-output"
    output.mkdir()
    (output / "visits.csv").write_text("existing\n", encoding="utf-8")

    def unexpected_rng(*args, **kwargs):
        pytest.fail("RNG must not be initialized before output preflight")

    monkeypatch.setattr("simulasi_antrean.np.random.default_rng", unexpected_rng)
    with pytest.raises(FileExistsError, match="pilih folder output baru"):
        generate(days=1, seed=2026, output=output, weekday_visitors=0, weekend_visitors=0)


def test_generator_and_validator_accept_new_output_directory(tmp_path):
    output = tmp_path / "fresh-output"

    generate(
        days=1,
        seed=2026,
        output=output,
        weekday_visitors=0,
        weekend_visitors=0,
    )
    expected_outputs = {
        "visits.csv",
        "queue.csv",
        "table_usage.csv",
        "hourly_summary.csv",
        "daily_visitors.csv",
        "calibration.json",
        "daily_peaks.json",
    }
    assert {path.name for path in output.iterdir()} == expected_outputs
    assert not list(output.glob(".simulasi-staging-*"))
    report = validate(output)

    assert report["dataset_rows"]["daily_visitors"] == 1
    assert (output / "validation.json").is_file()


def test_staging_failure_leaves_previous_output_unchanged_and_cleans_staging(
    tmp_path, monkeypatch
):
    output = tmp_path / "staging-failure"
    output.mkdir()
    sentinel = output / "keep.txt"
    sentinel.write_text("existing output remains\n", encoding="utf-8")

    def fail_csv_write(self, *args, **kwargs):
        raise OSError("injected staging write failure")

    monkeypatch.setattr(pd.DataFrame, "to_csv", fail_csv_write)
    with pytest.raises(OSError, match="injected staging write failure"):
        generate(
            days=1,
            seed=2026,
            output=output,
            weekday_visitors=0,
            weekend_visitors=0,
        )

    assert sentinel.read_text(encoding="utf-8") == "existing output remains\n"
    assert list(output.iterdir()) == [sentinel]
    assert not list(output.glob(".simulasi-staging-*"))


@pytest.mark.parametrize("fail_at_link", [2, 4])
def test_publication_failure_rolls_back_new_files_and_preserves_old_output(
    tmp_path, monkeypatch, fail_at_link
):
    output = tmp_path / f"publication-failure-{fail_at_link}"
    output.mkdir()
    sentinel = output / "keep.txt"
    sentinel.write_bytes(b"previous output bytes")
    real_link = os.link
    link_calls = 0

    def fail_publication_on_nth_link(source, destination, *args, **kwargs):
        nonlocal link_calls
        link_calls += 1
        if link_calls == fail_at_link:
            raise OSError(f"injected publication failure at file {fail_at_link}")
        return real_link(source, destination, *args, **kwargs)

    monkeypatch.setattr("simulasi_antrean.os.link", fail_publication_on_nth_link)
    with pytest.raises(OSError, match=f"injected publication failure at file {fail_at_link}"):
        generate(
            days=1,
            seed=2026,
            output=output,
            weekday_visitors=0,
            weekend_visitors=0,
        )

    assert link_calls == fail_at_link
    assert sentinel.read_bytes() == b"previous output bytes"
    assert list(output.iterdir()) == [sentinel]
    assert not list(output.glob(".simulasi-staging-*"))


def test_validator_refuses_existing_report_without_overwriting_it(tmp_path):
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=0,
    )
    validate(tmp_path)
    report_path = tmp_path / "validation.json"
    existing_report = report_path.read_bytes()

    with pytest.raises(FileExistsError, match="folder output/validasi baru"):
        validate(tmp_path)

    assert report_path.read_bytes() == existing_report


def test_validator_rejects_daily_visitor_total_mismatch(tmp_path):
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=0,
    )
    daily = pd.read_csv(tmp_path / "daily_visitors.csv")
    daily.loc[0, "total_visitors"] = 1
    daily.to_csv(tmp_path / "daily_visitors.csv", index=False)

    with pytest.raises(AssertionError):
        validate(tmp_path)


def test_events_are_processed_chronologically_and_hourly_queue_is_measured(tmp_path):
    stats = generate(days=14, seed=2026, output=tmp_path)
    validation = validate(tmp_path)
    queue = pd.read_csv(tmp_path / "queue.csv")
    hourly = pd.read_csv(tmp_path / "hourly_summary.csv")

    assert stats["event_timestamp_regressions"] == 0
    for _, rows in queue.groupby("visit_date"):
        entries = pd.to_datetime(rows.queue_entry_timestamp)
        assert entries.is_monotonic_increasing

    assert validation["hourly_measurement_mismatches"] == 0
    assert validation["attended_groups_missing_from_seating_and_queue"] == 0
    assert (hourly.queue_length_peak >= hourly.queue_length_start).all()
    assert (hourly.queue_length_peak >= hourly.queue_length_end).all()
    assert hourly.queue_length.equals(hourly.queue_length_peak)
    assert stats["peak_queue_groups"] == int(hourly.queue_length_peak.max())
    assert stats["synthetic_data"] is True
    assert stats["table_occupancy_duration_config"]["main_minutes"] == [30, 60]
    assert stats["table_occupancy_duration_config"]["outlier_minutes"] == [61, 90]
    assert stats["table_occupancy_duration_config"]["outlier_probability"] == 0.1
    assert "for bookings" in stats["assumptions"]["no_show_source"]


def test_waits_are_actual_and_incomplete_observations_have_no_target(tmp_path):
    generate(days=14, seed=2026, output=tmp_path)
    queue = pd.read_csv(tmp_path / "queue.csv")
    complete = queue.queue_status.eq("duduk")
    entry = pd.to_datetime(queue.loc[complete, "queue_entry_timestamp"])
    seated = pd.to_datetime(queue.loc[complete, "seating_timestamp"])
    measured = (seated - entry).dt.total_seconds().div(60).round(2)
    assert measured.equals(queue.loc[complete, "waiting_time_minutes"].round(2))
    incomplete = ~complete
    assert queue.loc[incomplete, "waiting_time_minutes"].isna().all()
    assert queue.loc[incomplete, "seating_timestamp"].isna().all()


def test_capacity_table_overlap_and_foreign_keys(tmp_path):
    generate(days=14, seed=2026, output=tmp_path)
    result = validate(tmp_path)
    assert result["queue_visit_reference_issues"] == 0
    assert result["table_usage_visit_reference_issues"] == 0
    assert result["seated_visit_usage_mismatches"] == 0
    assert result["attended_groups_missing_from_seating_and_queue"] == 0
    assert result["table_capacity_violations"] == 0
    assert result["table_overlap_violations"] == 0
    assert result["chronological_regressions"] == 0
    assert result["hourly_measurement_mismatches"] == 0
    assert result["hourly_arrival_measurement_mismatches"] == 0
    assert result["hourly_seating_measurement_mismatches"] == 0
    assert result["hourly_table_snapshot_mismatches"] == 0


def test_peak_is_measured_and_not_forced_to_target(tmp_path):
    stats = generate(days=14, seed=2026, output=tmp_path)
    hourly = pd.read_csv(tmp_path / "hourly_summary.csv")
    actual_peak = int(hourly.queue_length_peak.max())
    assert stats["peak_queue_groups"] == actual_peak
    assert stats["peak_queue_target_groups"] == 150
    assert stats["peak_queue_groups"] != stats["peak_queue_target_groups"]


def test_day_type_and_queue_count_difference_are_explainable(tmp_path):
    generate(days=14, seed=2026, output=tmp_path)
    visits = pd.read_csv(tmp_path / "visits.csv")
    queue = pd.read_csv(tmp_path / "queue.csv")
    dates = pd.to_datetime(visits.visit_date)
    expected = dates.dt.dayofweek.ge(5).map({True: "weekend", False: "weekday"})
    assert expected.equals(visits.day_type)
    assert queue.visit_id.isin(visits.visit_id).all()
    assert len(queue) < len(visits)
    assert set(visits.loc[visits.attendance_status == "no_show", "visit_id"]).isdisjoint(queue.visit_id)


def test_excessive_demand_cannot_reset_tables_before_previous_events_finish(tmp_path):
    with pytest.raises(ValueError, match="melampaui tengah malam|belum selesai sebelum pembukaan berikutnya"):
        generate(days=2, seed=2026, output=tmp_path, demand_multiplier=10)
    assert not (tmp_path / "visits.csv").exists()


def test_occupancy_duration_uses_configured_main_and_outlier_ranges(tmp_path):
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        outlier_probability=0.5,
        no_show_probability=0,
    )
    stats = generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=400,
        config=config,
    )
    usage = pd.read_csv(tmp_path / "table_usage.csv")
    durations = usage.occupancy_duration_minutes

    assert (durations.between(30, 60) | durations.between(61, 90)).all()
    assert usage.loc[durations.between(30, 60), "occupancy_duration_class"].eq("main").all()
    assert usage.loc[durations.between(61, 90), "occupancy_duration_class"].eq("outlier").all()
    assert stats["table_occupancy_duration_config"]["outlier_probability"] == 0.5
    assert validate(tmp_path)["table_capacity_violations"] == 0
    assert "Effective run ranges: main 30-60 and outlier 61-90 minutes" in stats[
        "assumptions"
    ]["occupancy_duration_source"]


def test_occupancy_metadata_reports_custom_ranges_not_legacy_defaults(tmp_path):
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        main_occupancy_minutes=(20, 25),
        outlier_occupancy_minutes=(26, 30),
    )
    stats = generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=0,
        config=config,
    )

    assert stats["table_occupancy_duration_config"]["main_minutes"] == [20, 25]
    assert stats["table_occupancy_duration_config"]["outlier_minutes"] == [26, 30]
    assert "Effective run ranges: main 20-25 and outlier 26-30 minutes" in stats[
        "assumptions"
    ]["occupancy_duration_source"]
    assert "not actual PIC meal duration" in stats["assumptions"]["occupancy_duration_source"]


def test_duration_scenarios_share_seeded_arrivals_and_nested_outlier_draws(tmp_path):
    base_config = replace(
        DEFAULT_SIMULATION_CONFIG,
        no_show_probability=0,
        group_size_probabilities=((4, 1.0),),
    )
    scenario_data = {}
    for rate in DEFAULT_SIMULATION_CONFIG.sensitivity_outlier_probabilities:
        output = tmp_path / str(rate)
        config = replace(base_config, outlier_probability=rate)
        generate(
            days=1,
            seed=2026,
            output=output,
            weekday_visitors=0,
            weekend_visitors=680,
            config=config,
        )
        scenario_data[rate] = (
            pd.read_csv(output / "visits.csv").set_index("visit_id"),
            pd.read_csv(output / "table_usage.csv").set_index("visit_id"),
        )

    baseline_visits = scenario_data[0.05][0]
    for visits, _ in scenario_data.values():
        pd.testing.assert_series_equal(visits.arrival_time, baseline_visits.arrival_time)
        pd.testing.assert_series_equal(visits.group_size, baseline_visits.group_size)

    outlier_ids = {
        rate: set(usage.index[usage.occupancy_duration_class.eq("outlier")])
        for rate, (_, usage) in scenario_data.items()
    }
    assert outlier_ids[0.05].issubset(outlier_ids[0.10])
    assert outlier_ids[0.10].issubset(outlier_ids[0.15])

    repeat_dir = tmp_path / "repeat"
    repeat_config = replace(base_config, outlier_probability=0.10)
    generate(
        days=1,
        seed=2026,
        output=repeat_dir,
        weekday_visitors=0,
        weekend_visitors=680,
        config=repeat_config,
    )
    repeat_usage = pd.read_csv(repeat_dir / "table_usage.csv").set_index("visit_id")
    pd.testing.assert_frame_equal(repeat_usage, scenario_data[0.10][1])


def test_closing_boundary_and_service_release_after_close(tmp_path):
    assert is_arrival_allowed(pd.Timestamp("2026-08-01T17:59:00+07:00"))
    assert not is_arrival_allowed(pd.Timestamp("2026-08-01T18:00:00+07:00"))

    config = replace(DEFAULT_SIMULATION_CONFIG, no_show_probability=0)
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=700,
        config=config,
    )
    visits = pd.read_csv(tmp_path / "visits.csv")
    usage = pd.read_csv(tmp_path / "table_usage.csv")
    arrivals = pd.to_datetime(visits.arrival_time)
    assert arrivals.ge(pd.Timestamp("2026-08-01T09:00:00+07:00")).all()
    assert arrivals.lt(pd.Timestamp("2026-08-01T18:00:00+07:00")).all()
    assert (pd.to_datetime(usage.occupancy_end_time) > pd.Timestamp("2026-08-01T18:00:00+07:00")).any()
    elapsed = (
        pd.to_datetime(usage.occupancy_end_time) - pd.to_datetime(usage.occupancy_start_time)
    ).dt.total_seconds().div(60)
    assert elapsed.equals(usage.occupancy_duration_minutes.astype(float))


def test_explicit_group_distribution_keeps_unseated_groups_in_queue(tmp_path):
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        no_show_probability=0,
        group_size_probabilities=((10, 1.0),),
    )
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=100,
        config=config,
    )
    visits = pd.read_csv(tmp_path / "visits.csv")
    queue = pd.read_csv(tmp_path / "queue.csv")
    usage = pd.read_csv(tmp_path / "table_usage.csv")

    attended_ids = set(visits.loc[visits.attendance_status.eq("attended"), "visit_id"])
    assert attended_ids == set(queue.visit_id)
    assert queue.queue_status.eq("belum_duduk_akhir_simulasi").all()
    assert queue.waiting_time_minutes.isna().all()
    assert usage.empty
    assert validate(tmp_path)["attended_groups_missing_from_seating_and_queue"] == 0


def test_national_holiday_is_an_explicit_flag_not_a_weekday_replacement(tmp_path):
    config = replace(DEFAULT_SIMULATION_CONFIG, no_show_probability=0)
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=20,
        config=config,
        holiday_dates=("2026-08-01",),
    )
    visits = pd.read_csv(tmp_path / "visits.csv")

    assert visits.day_type.eq("weekend").all()
    assert visits.is_national_holiday.all()


def test_booking_is_weekday_only_and_weekday_booking_share_is_a_scenario(tmp_path):
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        no_show_probability=0,
        weekday_booking_proportion=1,
        group_size_probabilities=((4, 1.0),),
    )
    first_output = tmp_path / "first"
    repeat_output = tmp_path / "repeat"
    arguments = {
        "days": 3,
        "seed": 2026,
        "weekday_visitors": 20,
        "weekend_visitors": 20,
        "config": config,
    }
    stats = generate(output=first_output, **arguments)
    generate(output=repeat_output, **arguments)

    visits = pd.read_csv(first_output / "visits.csv")
    repeat_visits = pd.read_csv(repeat_output / "visits.csv")
    dates = pd.to_datetime(visits.visit_date)
    assert visits.loc[dates.dt.day_of_week.lt(5), "visit_type"].eq("booking").all()
    assert visits.loc[dates.dt.day_of_week.ge(5), "visit_type"].eq("walk_in").all()
    assert visits.loc[dates.dt.day_of_week.ge(5), "attendance_status"].eq("attended").all()
    pd.testing.assert_frame_equal(visits, repeat_visits)
    assert stats["booking_configuration"]["weekday_booking_proportion"] == 1
    assert stats["booking_configuration"]["weekday_booking_proportion_source"] == (
        "synthetic scenario parameter; not supplied by PIC"
    )
    validation = validate(first_output)
    assert validation["booking_policy_violations"] == 0
    assert validation["walk_in_no_show_violations"] == 0


def test_expected_visitor_targets_allow_daily_variation(tmp_path):
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        no_show_probability=0.05,
        weekday_booking_proportion=0.5,
        group_size_probabilities=((4, 1.0),),
    )
    stats = generate(
        days=3,
        seed=2026,
        output=tmp_path,
        weekday_visitors=3,
        weekend_visitors=5,
        config=config,
    )
    daily = pd.read_csv(tmp_path / "daily_visitors.csv")

    assert stats["visitor_target_semantics"] == "expected_attended_visitors"
    assert stats["expected_attendance_factor"] == {"weekday": 0.975, "weekend": 1.0}
    assert stats["expected_groups_per_day"]["weekday"] == pytest.approx(3 / (4 * 0.975))
    assert stats["expected_groups_per_day"]["weekend"] == pytest.approx(5 / 4)
    targets = daily.is_weekend.map({True: 5, False: 3})
    assert daily.total_visitors.ne(targets).all()


def test_visitor_target_source_distinguishes_pic_defaults_from_custom_scenarios(tmp_path):
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        group_size_probabilities=((30, 1.0),),
    )
    pic_stats = generate(
        days=1,
        seed=2026,
        output=tmp_path / "pic-defaults",
        config=config,
    )
    custom_stats = generate(
        days=1,
        seed=2026,
        output=tmp_path / "custom-targets",
        weekday_visitors=301,
        weekend_visitors=701,
        config=config,
    )

    assert pic_stats["visitor_target_source"] == (
        "PIC default estimates (300 weekday, 700 weekend); not historical measurements"
    )
    assert pic_stats["visitor_targets_match_pic_defaults"] is True
    assert custom_stats["visitor_target_source"] == (
        "Caller-supplied scenario targets; not PIC estimates"
    )
    assert custom_stats["visitor_targets_match_pic_defaults"] is False
    assert pic_stats["assumptions"]["table_joining"] == (
        "Disabled; prior interview mentions 9-10 tables seating 50-70 guests, but layout and "
        "combination rules are unknown"
    )


def test_calibration_metadata_distinguishes_pic_information_from_legacy_assumptions(tmp_path):
    generate(days=1, seed=2026, output=tmp_path, holiday_dates=("2026-08-01",))
    metadata = json.loads((tmp_path / "calibration.json").read_text(encoding="utf-8"))
    operational = metadata["pic_operational_reference"]
    assumptions = metadata["assumptions"]

    assert operational["operating_hours"] == {
        "open": "09:00",
        "close": "18:00",
        "arrival_interval": "[09:00, 18:00)",
        "pre_close_arrivals_served_after_close": True,
    }
    assert operational["busy_periods"] == {
        "weekday": "11:30-13:00",
        "weekend": "starts at 09:30, remains busy until near closing, with a peak around midday",
        "pic_arrival_weights_available": False,
    }
    assert operational["group_size_estimate"]["distribution"] == "unknown"
    assert operational["table_inventory"]["joining_configuration"] == "unknown"
    assert operational["service_time_estimates"]["order_preparation_minutes"][
        "measurement_definition"
    ] == "unknown"

    assert metadata["visitor_target_source"] == (
        "PIC default estimates (300 weekday, 700 weekend); not historical measurements"
    )
    assert operational["visitor_estimates"] == {
        "weekday": 300,
        "weekend": 700,
        "source": "PIC estimates; not historical measurements",
    }
    assert metadata["synthetic_data"] is True
    assert metadata["daily_visitors_dataset"]["synthetic_data"] is True
    assert assumptions["arrival_distribution_source"] == (
        "Numeric weights are synthetic profile inputs, not PIC-provided; the legacy profile "
        "is retained for comparison and scenario profiles require explicit weights"
    )
    assert assumptions["arrival_profile_selection"] == {
        "weekday": "legacy",
        "weekend": "legacy",
    }
    assert assumptions["arrival_profile_weight_sources"] == {
        "weekday": "legacy synthetic default; not PIC-provided",
        "weekend": "legacy synthetic default; not PIC-provided",
    }
    assert assumptions["arrival_profile_weights"] == {
        "weekday": list(DEFAULT_SIMULATION_CONFIG.weekday_arrival_weights),
        "weekend": list(DEFAULT_SIMULATION_CONFIG.weekend_arrival_weights),
    }
    assert operational["no_show_estimate"] == {
        "probability": 0.05,
        "source": "PIC estimate; not statistically measured",
        "applies_to": "booking only",
    }
    assert metadata["daily_visitors_dataset"]["holiday_uplift_applied"] is False
    assert operational["national_holidays"]["uplift"] == "unknown"
    assert operational["national_holidays"]["applied_automatically"] is False


def _write_run_config(path, parameters):
    path.write_text(
        json.dumps({"version": 1, "parameters": parameters}),
        encoding="utf-8",
    )
    return path


def _parameter(value, provenance="scenario_assumption", note="Synthetic test scenario."):
    return {"value": value, "provenance": provenance, "note": note}


def test_load_run_configuration_accepts_supported_values_and_provenance(tmp_path):
    config_path = _write_run_config(
        tmp_path / "run.json",
        {
            "seed": _parameter(2026),
            "weekday_visitors": _parameter(300, "PIC_estimate", "PIC estimate, not history."),
            "weekend_visitors": _parameter(700, "PIC_estimate", "PIC estimate, not history."),
            "weekday_arrival_profile": _parameter("scenario"),
            "weekday_arrival_weights": _parameter([1] * 18),
            "weekend_arrival_weights": _parameter([2] * 18),
            "group_size_probabilities": _parameter(
                [{"size": 20, "probability": 1.0}]
            ),
            "allocation_configurations": _parameter(
                [
                    {
                        "configuration_id": "test-joined",
                        "arrangement_type": "joined_tables",
                        "table_ids": ["M01", "M02"],
                        "effective_capacity": 8,
                    }
                ]
            ),
        },
    )

    values, config, records = load_run_configuration(config_path)

    assert values["seed"] == 2026
    assert values["weekday_visitors"] == 300
    assert config.weekday_arrival_profile == "scenario"
    assert config.weekend_arrival_profile == "scenario"
    assert config.weekend_arrival_weights == (2.0,) * 18
    assert config.group_size_probabilities == ((20, 1.0),)
    assert config.allocation_configurations == (
        AllocationConfiguration(
            "test-joined", "joined_tables", ("M01", "M02"), 8
        ),
    )
    assert records["weekday_visitors"]["provenance"] == "PIC_estimate"
    assert records["weekday_visitors"]["configured"] is True
    assert records["weekday_arrival_profile"]["provenance"] == "scenario_assumption"
    assert records["weekend_arrival_profile"]["source"] == "inferred_from_weights"


def test_scenario_profile_requires_explicit_scenario_weights(tmp_path):
    config_path = _write_run_config(
        tmp_path / "scenario-without-weights.json",
        {"weekday_arrival_profile": _parameter("scenario")},
    )

    with pytest.raises(ValueError, match="memerlukan weekday_arrival_weights eksplisit"):
        load_run_configuration(config_path)
    with pytest.raises(ValueError, match="bobot skenario eksplisit"):
        replace(DEFAULT_SIMULATION_CONFIG, weekday_arrival_profile="scenario")


def test_scenario_profile_rejects_pic_provenance_for_synthetic_weights(tmp_path):
    config_path = _write_run_config(
        tmp_path / "scenario-weights-not-pic-data.json",
        {
            "weekday_arrival_profile": _parameter("scenario"),
            "weekday_arrival_weights": _parameter(
                [1, 2] + [0] * 16,
                "PIC_fact",
                "Synthetic test data must not be presented as PIC weights.",
            ),
        },
    )

    with pytest.raises(ValueError, match="scenario_assumption"):
        load_run_configuration(config_path)


def test_weekday_and_weekend_profiles_are_separate_and_reproducible(tmp_path):
    # These synthetic vectors are test fixtures only, not operational arrival weights.
    weekday_weights = [0.0] * 18
    weekday_weights[5:8] = [1.0, 3.0, 1.0]
    weekend_weights = [0.0] + [1.0] * 17
    weekend_weights[6] = 3.0
    config = _short_test_occupancy_config(
        group_size_probabilities=((20, 1.0),),
        weekday_arrival_profile="scenario",
        weekend_arrival_profile="scenario",
        weekday_arrival_weights=tuple(weekday_weights),
        weekend_arrival_weights=tuple(weekend_weights),
    )

    first_output = tmp_path / "first"
    second_output = tmp_path / "second"
    first_stats = generate(
        days=4,
        seed=2031,
        output=first_output,
        weekday_visitors=200,
        weekend_visitors=200,
        config=config,
        schema_version=3,
    )
    second_stats = generate(
        days=4,
        seed=2031,
        output=second_output,
        weekday_visitors=200,
        weekend_visitors=200,
        config=config,
        schema_version=3,
    )
    visits = pd.read_csv(first_output / "visits.csv")
    weekday = visits.loc[visits["day_type"].eq("weekday")]
    weekend = visits.loc[visits["day_type"].eq("weekend")]
    weekday_minutes = (
        pd.to_datetime(weekday["arrival_time"]).dt.hour * 60
        + pd.to_datetime(weekday["arrival_time"]).dt.minute
    )
    weekend_minutes = (
        pd.to_datetime(weekend["arrival_time"]).dt.hour * 60
        + pd.to_datetime(weekend["arrival_time"]).dt.minute
    )

    assert not weekday.empty
    assert not weekend.empty
    assert weekday_minutes.between(11 * 60 + 30, 12 * 60 + 59).all()
    assert weekend_minutes.ge(9 * 60 + 30).all()
    assert weekend_minutes.lt(18 * 60).all()
    assert visits["group_size"].eq(20).all()
    assert first_stats["assumptions"]["arrival_profile_selection"] == {
        "weekday": "scenario",
        "weekend": "scenario",
    }
    pd.testing.assert_frame_equal(
        visits,
        pd.read_csv(second_output / "visits.csv"),
    )
    assert first_stats == second_stats


def test_demand_multiplier_scales_group_demand_without_changing_arrival_probabilities(
    tmp_path,
):
    config = _short_test_occupancy_config(
        group_size_probabilities=((4, 1.0),),
    )
    baseline_stats = generate(
        days=1,
        seed=2033,
        output=tmp_path / "baseline-demand",
        weekday_visitors=0,
        weekend_visitors=240,
        demand_multiplier=1.0,
        arrival_peakiness=1.7,
        config=config,
    )
    increased_demand_stats = generate(
        days=1,
        seed=2033,
        output=tmp_path / "increased-demand",
        weekday_visitors=0,
        weekend_visitors=240,
        demand_multiplier=2.0,
        arrival_peakiness=1.7,
        config=config,
    )
    baseline_visits = pd.read_csv(tmp_path / "baseline-demand" / "visits.csv")
    increased_demand_visits = pd.read_csv(
        tmp_path / "increased-demand" / "visits.csv"
    )
    baseline_expected_groups = _expected_group_count(240, 1.0, 4.0, 1.0)
    increased_expected_groups = _expected_group_count(240, 2.0, 4.0, 1.0)
    baseline_profile_weights = baseline_stats["assumptions"]["arrival_profile_weights"][
        "weekend"
    ]
    increased_profile_weights = increased_demand_stats["assumptions"][
        "arrival_profile_weights"
    ]["weekend"]
    arrival_probabilities = _normalized_arrival_weights(
        baseline_profile_weights,
        baseline_stats["arrival_peakiness"],
    )

    assert baseline_stats["expected_groups_per_day"]["weekend"] == baseline_expected_groups
    assert (
        increased_demand_stats["expected_groups_per_day"]["weekend"]
        == increased_expected_groups
        == 2 * baseline_expected_groups
    )
    assert len(increased_demand_visits) > len(baseline_visits)
    assert baseline_stats["arrival_peakiness"] == increased_demand_stats["arrival_peakiness"]
    assert baseline_profile_weights == increased_profile_weights
    assert arrival_probabilities.sum() == pytest.approx(1.0)


def test_normalized_arrival_weights_apply_peakiness_power_and_sum_to_one():
    normalized = _normalized_arrival_weights((1.0, 2.0, 4.0), 2.0)

    np.testing.assert_allclose(normalized, (1 / 21, 4 / 21, 16 / 21))
    assert normalized.sum() == pytest.approx(1.0)


def test_cli_selects_schema_v3_and_preserves_allocation_configuration_provenance(
    tmp_path, monkeypatch
):
    config_path = _write_run_config(
        tmp_path / "v3-run.json",
        {
            "weekend_visitors": _parameter(16),
            "group_size_probabilities": _parameter(
                [{"size": 8, "probability": 1.0}]
            ),
            "allocation_configurations": _parameter(
                [
                    {
                        "configuration_id": "test-cli-joined",
                        "arrangement_type": "joined_tables",
                        "table_ids": ["M01", "M02"],
                        "effective_capacity": 8,
                    }
                ]
            ),
        },
    )
    output = tmp_path / "v3-cli-output"
    monkeypatch.setattr(
        "sys.argv",
        [
            "simulasi_antrean.py",
            "--config-file",
            str(config_path),
            "--schema-version",
            "3",
            "--days",
            "1",
            "--output",
            str(output),
        ],
    )

    simulator_main()

    metadata = json.loads((output / "calibration.json").read_text(encoding="utf-8"))
    assert metadata["simulation_schema_version"] == 3
    assert metadata["allocation_configuration_provenance"]["source"] == "configuration_file"
    assert validate(output)["schema_version"] == 3


@pytest.mark.parametrize(
    "provenance",
    ["PIC_fact", "PIC_estimate", "legacy_assumption", "scenario_assumption", "unknown"],
)
def test_load_run_configuration_accepts_provenance_categories(tmp_path, provenance):
    value = None if provenance == "unknown" else 2026
    config_path = _write_run_config(
        tmp_path / "provenance.json",
        {"seed": _parameter(value, provenance)},
    )

    _, _, records = load_run_configuration(config_path)

    assert records["seed"]["provenance"] == provenance


@pytest.mark.parametrize(
    ("name", "entry", "message"),
    [
        ("seed", _parameter(2, "invented"), "provenance"),
        ("weekday_arrival_weights", _parameter([1] * 17), "18 bobot"),
        ("weekday_visitors", _parameter(-1), "minimal 0"),
        ("weekday_visitors", _parameter(2.5), "bilangan bulat"),
        ("no_show_probability", _parameter(1.0), "kurang dari 1"),
        ("group_size_probabilities", _parameter([{"size": 20, "probability": 0.8}]), "berjumlah 1"),
        ("main_occupancy_minutes", _parameter([61, 90]), "outlier"),
        ("weekday_booking_proportion", _parameter(0.5, "unknown"), "unknown harus bernilai null"),
    ],
)
def test_load_run_configuration_rejects_invalid_values(tmp_path, name, entry, message):
    config_path = _write_run_config(tmp_path / "invalid.json", {name: entry})

    with pytest.raises(ValueError, match=message):
        load_run_configuration(config_path)


def test_load_run_configuration_rejects_unrepresentably_large_numeric_value(tmp_path):
    config_path = _write_run_config(
        tmp_path / "too-large.json",
        {"arrival_peakiness": _parameter(10**400)},
    )

    with pytest.raises(ValueError, match="angka terbatas"):
        load_run_configuration(config_path)


def test_load_run_configuration_rejects_ignored_legacy_group_parameters(tmp_path):
    config_path = _write_run_config(
        tmp_path / "conflicting-groups.json",
        {
            "legacy_group_size_max": _parameter(5, "legacy_assumption"),
            "group_size_probabilities": _parameter(
                [{"size": 20, "probability": 1.0}]
            ),
        },
    )

    with pytest.raises(ValueError, match="tidak dapat dikonfigurasi bersamaan"):
        load_run_configuration(config_path)


def test_group_probabilities_at_sampler_tolerance_are_normalized_and_outside_is_rejected():
    tolerance = _SAMPLER_PROBABILITY_TOLERANCE
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        group_size_probabilities=((1, 0.5), (2, 0.5 + tolerance / 2)),
    )
    assert sum(probability for _, probability in config.group_size_probabilities) == pytest.approx(1)

    with pytest.raises(ValueError, match="berjumlah 1"):
        replace(
            DEFAULT_SIMULATION_CONFIG,
            group_size_probabilities=((1, 0.5), (2, 0.5 + tolerance * 2)),
        )


def test_extreme_arrival_weights_and_peakiness_normalize_to_finite_probabilities(tmp_path):
    weights = (1e308, 1e-308) + (0.0,) * 16
    normalized = _normalized_arrival_weights(weights, 1e300)
    assert np.isfinite(normalized).all()
    assert (normalized >= 0).all()
    assert normalized.sum() == pytest.approx(1.0)

    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        weekday_arrival_weights=weights,
        weekend_arrival_weights=weights,
    )
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=0,
        arrival_peakiness=1e300,
        config=config,
    )


def test_non_finite_arrival_weights_and_invalid_duration_ranges_are_rejected(tmp_path):
    with pytest.raises(ValueError, match="bobot kedatangan"):
        replace(
            DEFAULT_SIMULATION_CONFIG,
            weekday_arrival_weights=(np.inf,) + (1.0,) * 17,
        )

    config_path = _write_run_config(
        tmp_path / "invalid-duration.json",
        {"main_occupancy_minutes": _parameter([0, 30])},
    )
    output = tmp_path / "invalid-duration-output"
    with pytest.raises(ValueError, match="dua bilangan bulat positif"):
        values, config, records = load_run_configuration(config_path)
        generate(
            days=1,
            seed=2026,
            output=output,
            weekday_visitors=0,
            weekend_visitors=0,
            config=config,
            configuration_provenance=records,
        )
    assert not output.exists()


def test_unknown_parameter_is_recorded_but_not_applied(tmp_path):
    config_path = _write_run_config(
        tmp_path / "unknown.json",
        {
            "weekday_booking_proportion": {
                "value": None,
                "unit": "proportion",
                "provenance": "unknown",
                "note": "The measured operational value is not available.",
            }
        },
    )
    values, config, records = load_run_configuration(config_path)
    output = tmp_path / "unknown-output"

    generate(
        days=1,
        seed=2026,
        output=output,
        weekday_visitors=0,
        weekend_visitors=0,
        config=config,
        configuration_provenance=records,
    )
    run_metadata = json.loads((output / "calibration.json").read_text(encoding="utf-8"))[
        "run_configuration"
    ]

    assert "weekday_booking_proportion" not in values
    assert config.weekday_booking_proportion == DEFAULT_SIMULATION_CONFIG.weekday_booking_proportion
    assert run_metadata["parameters"]["weekday_booking_proportion"]["value"] == 0.0
    assert run_metadata["parameters"]["weekday_booking_proportion"]["provenance"] == (
        "legacy_assumption"
    )
    assert run_metadata["unknown_parameters_not_used"]["weekday_booking_proportion"][
        "provenance"
    ] == "unknown"
    assert run_metadata["unknown_parameters_not_used"]["weekday_booking_proportion"][
        "used_in_simulation"
    ] is False
    assert run_metadata["unknown_parameters_not_used"]["holiday_uplift"]["status"] == "unknown"


def test_identical_run_configuration_is_deterministic_and_recorded(tmp_path):
    config_path = _write_run_config(
        tmp_path / "deterministic.json",
        {
            "seed": _parameter(2026),
            "weekday_visitors": _parameter(0),
            "weekend_visitors": _parameter(80),
            "group_size_probabilities": _parameter(
                [{"size": 4, "probability": 1.0}]
            ),
        },
    )
    values, config, records = load_run_configuration(config_path)
    outputs = [tmp_path / "first", tmp_path / "second"]
    for output in outputs:
        generate(
            days=1,
            seed=values["seed"],
            output=output,
            weekday_visitors=values["weekday_visitors"],
            weekend_visitors=values["weekend_visitors"],
            config=config,
            configuration_provenance=records,
        )

    for filename in ("visits.csv", "queue.csv", "table_usage.csv", "hourly_summary.csv"):
        assert (outputs[0] / filename).read_bytes() == (outputs[1] / filename).read_bytes()
    metadata = json.loads((outputs[0] / "calibration.json").read_text(encoding="utf-8"))
    weekend_record = metadata["run_configuration"]["parameters"]["weekend_visitors"]
    assert weekend_record["value"] == records["weekend_visitors"]["value"]
    assert weekend_record["source"] == records["weekend_visitors"]["source"]
    assert weekend_record["provenance"] == records["weekend_visitors"]["provenance"]
    assert weekend_record["unit"] == "visitors/day"
    assert metadata["simulation_schema_version"] == 2
    assert metadata["synthetic_data"] is True


def test_configured_pic_target_values_keep_explicit_scenario_provenance(tmp_path):
    config_path = _write_run_config(
        tmp_path / "scenario-targets.json",
        {
            "weekday_visitors": _parameter(300),
            "weekend_visitors": _parameter(700),
            "group_size_probabilities": _parameter(
                [{"size": 30, "probability": 1.0}]
            ),
        },
    )
    values, config, records = load_run_configuration(config_path)
    output = tmp_path / "scenario-target-output"
    stats = generate(
        days=1,
        seed=2026,
        output=output,
        weekday_visitors=values["weekday_visitors"],
        weekend_visitors=values["weekend_visitors"],
        config=config,
        configuration_provenance=records,
    )

    assert stats["visitor_targets_match_pic_defaults"] is True
    assert stats["visitor_target_source"] == (
        "Targets numerically match PIC estimates, but run provenance is not inferred from value; "
        "see run_configuration"
    )


def test_cli_rejects_invalid_configuration_before_creating_output(tmp_path, monkeypatch):
    config_path = _write_run_config(
        tmp_path / "invalid.json",
        {"weekday_arrival_weights": _parameter([0] * 18)},
    )
    output = tmp_path / "must-not-be-created"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "simulasi_antrean.py",
            "--config-file",
            str(config_path),
            "--output",
            str(output),
        ],
    )

    from simulasi_antrean import main

    with pytest.raises(ValueError, match="18 bobot"):
        main()
    assert not output.exists()


def test_cli_runs_with_json_configuration_and_uses_configured_seed(tmp_path, monkeypatch):
    config_path = _write_run_config(
        tmp_path / "valid.json",
        {
            "seed": _parameter(2026),
            "weekday_visitors": _parameter(0),
            "weekend_visitors": _parameter(0),
        },
    )
    output = tmp_path / "configured-output"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "simulasi_antrean.py",
            "--config-file",
            str(config_path),
            "--output",
            str(output),
            "--days",
            "1",
        ],
    )

    from simulasi_antrean import main

    main()
    metadata = json.loads((output / "calibration.json").read_text(encoding="utf-8"))

    assert metadata["seed"] == 2026
    assert metadata["run_configuration"]["parameters"]["seed"]["source"] == (
        "configuration_file"
    )
    assert metadata["run_configuration"]["parameters"]["no_show_probability"][
        "source"
    ] == "application_default"
    assert metadata["run_configuration"]["parameters"]["no_show_probability"][
        "provenance"
    ] == "PIC_estimate"
    assert metadata["run_configuration"]["parameters"]["no_show_probability"][
        "configured"
    ] is False


def test_cli_rejects_config_file_and_simulation_flags_instead_of_ignoring_them(
    tmp_path, monkeypatch, capsys
):
    config_path = _write_run_config(
        tmp_path / "valid.json",
        {"seed": _parameter(2026)},
    )
    output = tmp_path / "must-not-be-created"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "simulasi_antrean.py",
            "--config-file",
            str(config_path),
            "--seed",
            "17",
            "--output",
            str(output),
        ],
    )

    from simulasi_antrean import main

    with pytest.raises(SystemExit) as exc_info:
        main()
    assert exc_info.value.code == 2
    assert "--config-file tidak dapat digabung" in capsys.readouterr().err
    assert not output.exists()


def test_cli_records_explicit_values_as_cli_and_omitted_values_as_defaults(
    tmp_path, monkeypatch
):
    output = tmp_path / "cli-provenance-output"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "simulasi_antrean.py",
            "--days",
            "1",
            "--seed",
            "19",
            "--weekday-visitors",
            "0",
            "--weekend-visitors",
            "0",
            "--no-show-proportion",
            "0.1",
            "--output",
            str(output),
        ],
    )

    from simulasi_antrean import main

    main()
    records = json.loads((output / "calibration.json").read_text(encoding="utf-8"))[
        "run_configuration"
    ]["parameters"]
    assert records["seed"]["source"] == "cli"
    assert records["seed"]["provenance"] == "scenario_assumption"
    assert records["no_show_probability"]["source"] == "cli"
    assert records["weekday_arrival_weights"]["source"] == "application_default"
    assert records["weekday_arrival_weights"]["provenance"] == "legacy_assumption"


def test_cli_rejects_conflicting_group_size_flags(tmp_path, monkeypatch, capsys):
    output = tmp_path / "conflicting-groups-output"
    monkeypatch.setattr(
        sys,
        "argv",
        [
            "simulasi_antrean.py",
            "--days",
            "1",
            "--group-size-max",
            "5",
            "--group-size-probability",
            "10:1",
            "--output",
            str(output),
        ],
    )

    from simulasi_antrean import main

    with pytest.raises(SystemExit) as exc_info:
        main()
    assert exc_info.value.code == 2
    assert "--group-size-max tidak dapat digabung" in capsys.readouterr().err
    assert not output.exists()


def test_default_run_configuration_keeps_legacy_values_and_csv_schema(tmp_path):
    stats = generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=0,
    )
    metadata = json.loads((tmp_path / "calibration.json").read_text(encoding="utf-8"))
    run_parameters = metadata["run_configuration"]["parameters"]

    assert stats["arrival_peakiness"] == 1.0
    assert stats["group_size_sampling"] == "legacy clipped normal assumption"
    assert run_parameters["weekday_arrival_profile"]["value"] == "legacy"
    assert run_parameters["weekend_arrival_profile"]["value"] == "legacy"
    assert run_parameters["weekday_arrival_weights"]["value"] == list(
        DEFAULT_SIMULATION_CONFIG.weekday_arrival_weights
    )
    assert run_parameters["weekday_arrival_weights"]["provenance"] == "legacy_assumption"
    assert run_parameters["seed"]["value"] == 2026
    assert list(pd.read_csv(tmp_path / "visits.csv").columns) == [
        "visit_id", "visit_date", "arrival_time", "group_size", "day_type", "is_national_holiday",
        "attendance_status", "assigned_table_id", "seating_start_time",
        "table_occupancy_duration_minutes", "table_available_time", "occupancy_duration_class",
        "visit_type",
    ]


def test_validator_keeps_schema_v1_compatibility_path(tmp_path):
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=0,
    )
    calibration_path = tmp_path / "calibration.json"
    calibration = json.loads(calibration_path.read_text(encoding="utf-8"))
    calibration["simulation_schema_version"] = 1
    calibration_path.write_text(json.dumps(calibration), encoding="utf-8")

    report = validate(tmp_path)

    assert report["table_overlap_violations"] == 0


def test_attendance_status_validator_accepts_legacy_statuses():
    visits = pd.DataFrame({"attendance_status": ["attended", "no_show"]})
    _validate_attendance_status(visits)


def test_validator_rejects_unknown_attendance_status(tmp_path):
    generate(
        days=1,
        seed=2026,
        output=tmp_path,
        weekday_visitors=0,
        weekend_visitors=20,
    )
    visits = pd.read_csv(tmp_path / "visits.csv")
    visits.loc[0, "attendance_status"] = "unknown"
    visits.to_csv(tmp_path / "visits.csv", index=False)

    with pytest.raises(ValueError, match="attendance_status"):
        validate(tmp_path)


def test_validator_rejects_walk_in_no_show(tmp_path):
    config = replace(
        DEFAULT_SIMULATION_CONFIG,
        no_show_probability=0,
        weekday_booking_proportion=1,
        group_size_probabilities=((4, 1.0),),
    )
    generate(
        days=3,
        seed=2026,
        output=tmp_path,
        weekday_visitors=20,
        weekend_visitors=20,
        config=config,
    )
    visits = pd.read_csv(tmp_path / "visits.csv")
    walk_in_index = visits.index[visits.visit_type.eq("walk_in")][0]
    visits.loc[walk_in_index, "attendance_status"] = "no_show"
    visits.to_csv(tmp_path / "visits.csv", index=False)

    with pytest.raises(AssertionError):
        validate(tmp_path)
