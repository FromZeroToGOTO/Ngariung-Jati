"""Melatih model estimasi tunggu dan kepadatan dari dataset sintetis."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error


def train_wait(queue: pd.DataFrame, model_dir: Path) -> dict:
    df = queue.copy()
    df["queue_entry_timestamp"] = pd.to_datetime(
        df["queue_entry_timestamp"], utc=True
    ).dt.tz_convert("Asia/Jakarta")
    df["seating_timestamp"] = pd.to_datetime(
        df["seating_timestamp"], utc=True, errors="coerce"
    ).dt.tz_convert("Asia/Jakarta")
    completed = df["queue_status"].eq("duduk") & df["seating_timestamp"].notna()
    if df.loc[completed, "waiting_time_minutes"].isna().any():
        raise ValueError("Antrean selesai harus memiliki waktu tunggu aktual")
    if df.loc[~completed, "waiting_time_minutes"].notna().any():
        raise ValueError("Antrean yang belum selesai tidak boleh memiliki waktu tunggu")
    actual_wait = (
        df.loc[completed, "seating_timestamp"] - df.loc[completed, "queue_entry_timestamp"]
    ).dt.total_seconds().div(60).round(2)
    recorded_wait = df.loc[completed, "waiting_time_minutes"].astype(float).round(2)
    if not np.allclose(actual_wait.to_numpy(), recorded_wait.to_numpy()):
        raise ValueError("waiting_time_minutes tidak sesuai timestamp antre dan duduk")
    df = df.loc[completed].copy()
    df["date"] = df.queue_entry_timestamp.dt.floor("D")
    df["target_waiting_minutes"] = actual_wait.to_numpy()

    feature_cols = ["group_size", "hour", "groups_ahead_at_entry", "people_ahead_at_entry",
                    "tables_empty_at_entry", "occupied_tables_at_entry"]
    df["day_weekend"] = (df.queue_entry_timestamp.dt.dayofweek >= 5).astype(int)
    feature_cols += ["day_weekend"]

    dates = sorted(df["date"].unique())
    if len(dates) < 2:
        raise ValueError("Perlu setidaknya dua tanggal antrean selesai untuk split kronologis")
    split_index = max(1, min(int(len(dates) * 0.8), len(dates) - 1))
    split_date = dates[split_index]
    train = df[df.date < split_date].copy()
    test = df[df.date >= split_date].copy()
    if set(train.date) & set(test.date):
        raise AssertionError("Tanggal train dan test tumpang tindih")

    target = "target_waiting_minutes"
    baseline_map = train.groupby("groups_ahead_at_entry")[target].mean()
    baseline_pred = test.groups_ahead_at_entry.map(baseline_map)
    fallback = train[target].mean()
    baseline_pred = baseline_pred.fillna(fallback)

    candidates = {
        "linear": LinearRegression(),
        "random_forest": RandomForestRegressor(n_estimators=80, max_depth=10,
                                               min_samples_leaf=5, random_state=2026, n_jobs=-1),
        "hist_gradient_boosting": HistGradientBoostingRegressor(max_iter=100, max_leaf_nodes=31,
                                                               learning_rate=0.08, random_state=2026),
    }
    results = {}
    for name, model in candidates.items():
        model.fit(train[feature_cols], train[target])
        pred = np.maximum(model.predict(test[feature_cols]), 0)
        results[name] = (mean_absolute_error(test[target], pred), model)

    best_name, (best_mae, best_model) = min(results.items(), key=lambda item: item[1][0])
    pred = np.maximum(best_model.predict(test[feature_cols]), 0)

    weekday = test.day_weekend == 0
    weekend = test.day_weekend == 1
    report = {
        "model_name": best_name,
        "model_version": "rayhan-wait-v1",
        "feature_columns": feature_cols,
        "target_column": target,
        "excluded_non_features": [
            "queue_id", "visit_id", "queue_number", "queue_entry_timestamp", "seating_timestamp",
            "waiting_time_minutes", "queue_status", "visit_date",
        ],
        "train_date_range": [str(train.date.min().date()), str(train.date.max().date())],
        "test_date_range": [str(test.date.min().date()), str(test.date.max().date())],
        "train_rows": len(train), "test_rows": len(test),
        "completed_queue_rows": len(df),
        "baseline_mae": round(mean_absolute_error(test[target], baseline_pred), 3),
        "model_mae": round(best_mae, 3),
        "weekday_test_rows": int(weekday.sum()),
        "weekend_test_rows": int(weekend.sum()),
        "weekday_mae": round(mean_absolute_error(test.loc[weekday, target], pred[weekday]), 3),
        "weekend_mae": round(mean_absolute_error(test.loc[weekend, target], pred[weekend]), 3),
    }
    model_dir.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": best_model, "feature_columns": feature_cols,
                 "fallback_mae": report["baseline_mae"]}, model_dir / "wait_time.joblib")
    return report


def train_crowd(hourly: pd.DataFrame, model_dir: Path) -> dict:
    df = hourly.copy()
    df["date"] = pd.to_datetime(df["date"])
    df["weekday"] = df["date"].dt.dayofweek
    df["weekend"] = (df["weekday"] >= 5).astype(int)

    cut = df["date"].quantile(0.8)
    train = df[df.date <= cut].copy()
    test = df[df.date > cut].copy()

    baseline = []
    for _, row in test.iterrows():
        previous = df[(df.date == row.date - pd.Timedelta(days=7)) & (df.hour == row.hour)]
        baseline.append(float(previous.arriving_groups.iloc[0]) if len(previous) else
                        float(df[df.hour == row.hour].arriving_groups.mean()))

    features = ["hour", "weekday", "weekend"]
    model = HistGradientBoostingRegressor(max_iter=100, max_leaf_nodes=31,
                                          learning_rate=0.08, random_state=2026)
    model.fit(train[features], train.arriving_groups)
    pred = np.maximum(model.predict(test[features]), 0)

    actual = test.arriving_groups.to_numpy()
    nonzero = actual != 0
    mape = float(np.mean(np.abs((actual[nonzero] - pred[nonzero]) / actual[nonzero])) * 100) if nonzero.any() else None
    baseline_mape = float(np.mean(np.abs((actual[nonzero] - np.array(baseline)[nonzero]) / actual[nonzero])) * 100) if nonzero.any() else None

    report = {
        "model_name": "hist_gradient_boosting",
        "model_version": "rayhan-crowd-v1",
        "feature_columns": features,
        "train_date_range": [str(train.date.min().date()), str(train.date.max().date())],
        "test_date_range": [str(test.date.min().date()), str(test.date.max().date())],
        "baseline_mae": round(mean_absolute_error(actual, baseline), 3),
        "model_mae": round(mean_absolute_error(actual, pred), 3),
        "baseline_mape_percent": round(baseline_mape, 3) if baseline_mape is not None else None,
        "model_mape_percent": round(mape, 3) if mape is not None else None,
        "zero_actual_hours_excluded_from_mape": int((~nonzero).sum()),
    }
    joblib.dump({"model": model, "feature_columns": features}, model_dir / "crowd_forecast.joblib")
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", type=Path, default=Path(__file__).resolve().parents[1] / "data" / "sintetis")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "models")
    parser.add_argument("--report", type=Path, default=Path(__file__).resolve().parents[1] / "reports")
    args = parser.parse_args()

    queue = pd.read_csv(args.data / "queue.csv")
    hourly = pd.read_csv(args.data / "hourly_summary.csv")
    wait = train_wait(queue, args.output)
    crowd = train_crowd(hourly, args.output)

    calibration = json.loads((args.data / "calibration.json").read_text(encoding="utf-8"))
    final = {"dataset": calibration, "waiting_time": wait, "crowd_forecast": crowd,
             "limitations": ["Semua data berasal dari simulator sintetis.",
                             "Performa tidak membuktikan akurasi pada operasi restoran nyata.",
                             "Beberapa parameter restoran adalah asumsi tim, bukan angka terkonfirmasi PIC."]}
    args.report.mkdir(parents=True, exist_ok=True)
    (args.report / "evaluasi_model.json").write_text(json.dumps(final, indent=2), encoding="utf-8")
    print(json.dumps(final, indent=2))


if __name__ == "__main__":
    main()
