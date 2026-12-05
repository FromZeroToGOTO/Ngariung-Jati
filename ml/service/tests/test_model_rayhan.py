"""Pengujian integrasi model Rayhan dan validasi data sintetis."""
from pathlib import Path
import json

from app.routers import prediktif

from .conftest import KUNCI


def test_wait_time_model_response_contract(client):
    body = client.post("/ai/wait-time", json={
        "waktu": "2026-11-22T05:10:00.000Z", "jumlah_orang": 5,
        "grup_di_depan": 3, "orang_di_depan": 11,
        "meja": {"total": 27, "kosong": 2, "kosong_per_kapasitas": {"4": 1, "6": 1}},
        "rata_rata_lama_duduk_menit": 62,
    }, headers=KUNCI)
    assert body.status_code == 200
    payload = body.json()
    assert 0 <= payload["estimasi_min"] <= payload["estimasi_menit"] <= payload["estimasi_max"]
    if prediktif.WAIT_BUNDLE is not None:
        assert payload["model_versi"] == "rayhan-wait-v1"
    else:
        assert payload["model_versi"] == "cadangan-rumus"


def test_crowd_model_response_contract(client):
    body = client.post("/ai/crowd-forecast", json={
        "tanggal": "2026-11-24",
        "riwayat": [{"tanggal": "2026-11-17", "jam": "12:00", "grup_datang": 14, "orang_datang": 52}],
    }, headers=KUNCI)
    assert body.status_code == 200
    payload = body.json()
    assert payload["per_jam"]
    assert all(j["batas_bawah"] <= j["prediksi_grup"] <= j["batas_atas"] for j in payload["per_jam"])
    expected_version = "rayhan-crowd-v1" if prediktif.CROWD_BUNDLE is not None else "cadangan-riwayat"
    assert payload["model_versi"] == expected_version


def test_wait_missing_model_uses_named_fallback(monkeypatch, client):
    monkeypatch.setattr(prediktif, "WAIT_BUNDLE", None)
    body = client.post("/ai/wait-time", json={
        "waktu": "2026-11-22T05:10:00.000Z", "jumlah_orang": 5,
        "grup_di_depan": 3, "orang_di_depan": 11,
        "meja": {"total": 27, "kosong": 0, "kosong_per_kapasitas": {"4": 0, "6": 0}},
        "rata_rata_lama_duduk_menit": 62,
    }, headers=KUNCI)
    assert body.status_code == 200
    assert body.json()["model_versi"] == "cadangan-rumus"


def test_crowd_missing_model_uses_named_fallback(monkeypatch, client):
    monkeypatch.setattr(prediktif, "CROWD_BUNDLE", None)
    body = client.post("/ai/crowd-forecast", json={
        "tanggal": "2026-11-24",
        "riwayat": [{"tanggal": "2026-11-17", "jam": "12:00", "grup_datang": 14, "orang_datang": 52}],
    }, headers=KUNCI)
    assert body.status_code == 200
    assert body.json()["model_versi"] == "cadangan-riwayat"


def test_health_reports_loaded_model_versions(client):
    body = client.get("/health")
    assert body.status_code == 200
    expected_wait = "rayhan-wait-v1" if prediktif.WAIT_BUNDLE is not None else "cadangan-rumus"
    expected_crowd = "rayhan-crowd-v1" if prediktif.CROWD_BUNDLE is not None else "cadangan-riwayat"
    assert body.json()["model"]["wait_time"] == expected_wait
    assert body.json()["model"]["crowd_forecast"] == expected_crowd


def test_health_reports_fallback_when_models_are_missing(monkeypatch, client):
    monkeypatch.setattr(prediktif, "WAIT_BUNDLE", None)
    monkeypatch.setattr(prediktif, "CROWD_BUNDLE", None)
    body = client.get("/health")
    assert body.status_code == 200
    assert body.json()["model"]["wait_time"] == "cadangan-rumus"
    assert body.json()["model"]["crowd_forecast"] == "cadangan-riwayat"


def test_synthetic_validation_and_evaluation_exist():
    root = Path(__file__).resolve().parents[2]
    validation = json.loads((root / "data" / "sintetis" / "validation.json").read_text(encoding="utf-8"))
    evaluation = json.loads((root / "reports" / "evaluasi_model.json").read_text(encoding="utf-8"))
    assert validation["table_capacity_violations"] == 0
    assert validation["table_overlap_violations"] == 0
    assert validation["chronological_regressions"] == 0
    assert validation["hourly_measurement_mismatches"] == 0
    assert evaluation["waiting_time"]["model_mae"] < evaluation["waiting_time"]["baseline_mae"]
