import sys
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from latih_model import train_wait
from simulasi_antrean import generate


def test_training_uses_completed_waits_chronological_split_and_no_leakage(tmp_path):
    data = tmp_path / "data"
    model_dir = tmp_path / "models"
    generate(days=56, seed=2026, output=data)
    queue = pd.read_csv(data / "queue.csv")

    report = train_wait(queue, model_dir)

    assert report["train_rows"] + report["test_rows"] == report["completed_queue_rows"]
    assert report["completed_queue_rows"] == int((queue.queue_status == "duduk").sum())
    assert pd.Timestamp(report["train_date_range"][1]) < pd.Timestamp(report["test_date_range"][0])
    assert report["target_column"] == "target_waiting_minutes"
    assert "waiting_time_minutes" in report["excluded_non_features"]
    assert "seating_timestamp" in report["excluded_non_features"]
    assert "groups_ahead_at_entry" in report["feature_columns"]
    assert "waiting_time_minutes" not in report["feature_columns"]
    assert "seating_timestamp" not in report["feature_columns"]
    assert report["model_mae"] < report["baseline_mae"]
    assert report["weekday_test_rows"] > 0
    assert report["weekend_test_rows"] > 0
    assert (model_dir / "wait_time.joblib").is_file()


def test_incomplete_observations_cannot_supply_wait_targets(tmp_path):
    data = tmp_path / "data"
    generate(days=28, seed=2026, output=data)
    queue = pd.read_csv(data / "queue.csv")
    incomplete = queue.iloc[0].copy()
    incomplete["queue_id"] = "Q_INCOMPLETE"
    incomplete["queue_status"] = "belum_duduk_akhir_simulasi"
    incomplete["seating_timestamp"] = None
    incomplete["waiting_time_minutes"] = 120
    queue = pd.concat([queue, incomplete.to_frame().T], ignore_index=True)

    with pytest.raises(ValueError, match="belum selesai"):
        train_wait(queue, tmp_path / "models")


def test_completed_wait_target_must_match_timestamps(tmp_path):
    data = tmp_path / "data"
    generate(days=28, seed=2026, output=data)
    queue = pd.read_csv(data / "queue.csv")
    queue.loc[0, "waiting_time_minutes"] += 1

    with pytest.raises(ValueError, match="tidak sesuai timestamp"):
        train_wait(queue, tmp_path / "models")
