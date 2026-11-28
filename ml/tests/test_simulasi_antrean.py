import sys
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from simulasi_antrean import generate
from validasi_sintetis import validate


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
    assert (hourly.queue_length_peak >= hourly.queue_length_start).all()
    assert (hourly.queue_length_peak >= hourly.queue_length_end).all()
    assert hourly.queue_length.equals(hourly.queue_length_peak)
    assert stats["peak_queue_groups"] == int(hourly.queue_length_peak.max())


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
