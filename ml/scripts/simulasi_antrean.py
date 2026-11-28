"""Event-driven synthetic queue simulator for Warung Pengkolan Jati Cabang 2."""
from __future__ import annotations

import argparse
import heapq
import json
from pathlib import Path

import numpy as np
import pandas as pd

TABLES = (
    [(f"M{i:02d}", 4) for i in range(1, 19)]
    + [(f"S{i:02d}", 4) for i in range(1, 4)]
    + [(f"S{i:02d}", 6) for i in range(4, 10)]
)
OPEN_HOUR = 9
CLOSE_HOUR = 18


def day_type(dt: pd.Timestamp) -> str:
    return "weekend" if dt.dayofweek >= 5 else "weekday"


def generate(
    days: int,
    seed: int,
    output: Path,
    weekday_visitors: int = 300,
    weekend_visitors: int = 700,
    demand_multiplier: float = 1.0,
    arrival_peakiness: float = 1.0,
    group_size_max: int = 6,
    service_min_minutes: int = 30,
    service_max_minutes: int = 60,
) -> dict:
    if days < 1:
        raise ValueError("days harus minimal 1")
    if weekday_visitors < 0 or weekend_visitors < 0:
        raise ValueError("target pengunjung tidak boleh negatif")
    if demand_multiplier <= 0:
        raise ValueError("demand_multiplier harus lebih besar dari 0")
    if arrival_peakiness <= 0:
        raise ValueError("arrival_peakiness harus lebih besar dari 0")
    if not 1 <= group_size_max <= 6:
        raise ValueError("group_size_max harus antara 1 dan 6 untuk satu meja")
    if not 1 <= service_min_minutes <= service_max_minutes:
        raise ValueError("rentang durasi layanan tidak valid")

    rng = np.random.default_rng(seed)
    start = pd.Timestamp("2026-08-01", tz="Asia/Jakarta")
    visits: list[dict] = []
    queues: list[dict] = []
    usages: list[dict] = []
    hourly: list[dict] = []
    visit_no = queue_no = 0
    max_waiting_observed = 0.0
    peak_queue_groups = peak_queue_guests = 0
    daily_peaks: list[dict] = []
    event_regressions = 0
    hourly_weights = np.array([0.03, 0.05, 0.08, 0.12, 0.18, 0.17, 0.12, 0.10, 0.09])
    hourly_weights = np.power(hourly_weights, arrival_peakiness)
    hourly_weights /= hourly_weights.sum()

    for day_i in range(days):
        date = start + pd.Timedelta(days=day_i)
        target_visitors = weekend_visitors if date.dayofweek >= 5 else weekday_visitors
        expected_groups = target_visitors / (4 * 0.95) * demand_multiplier
        group_count = int(rng.poisson(expected_groups))
        arrivals = []

        for _ in range(group_count):
            hour = int(rng.choice(np.arange(OPEN_HOUR, CLOSE_HOUR), p=hourly_weights))
            minute = int(rng.integers(0, 60))
            arrival = date.normalize() + pd.Timedelta(hours=hour, minutes=minute)
            size = int(np.clip(round(rng.normal(4, 1.2)), 1, group_size_max))
            attended = bool(rng.random() >= 0.05)
            visit_no += 1
            visit_id = f"V{visit_no:06d}"
            visit = {
                "visit_id": visit_id,
                "visit_date": date.strftime("%Y-%m-%d"),
                "arrival_time": arrival.isoformat(),
                "group_size": size,
                "day_type": day_type(date),
                "attendance_status": "attended" if attended else "no_show",
                "assigned_table_id": None,
                "seating_start_time": None,
                "seating_duration_minutes": None,
                "departure_time": None,
            }
            visits.append(visit)
            if attended:
                arrivals.append({"arrival": arrival, "visit_id": visit_id, "size": size, "visit": visit})

        arrivals.sort(key=lambda group: (group["arrival"], group["visit_id"]))
        # Event tuple: timestamp, priority (releases before arrivals), insertion order, kind, payload.
        events = []
        sequence = 0
        for group in arrivals:
            heapq.heappush(events, (group["arrival"], 1, sequence, "arrival", group))
            sequence += 1

        table_by_id = {table_id: capacity for table_id, capacity in TABLES}
        busy_until: dict[str, pd.Timestamp | None] = {table_id: None for table_id, _ in TABLES}
        busy_visit: dict[str, str | None] = {table_id: None for table_id, _ in TABLES}
        waiting: list[dict] = []
        state_events: list[tuple[pd.Timestamp, int, int, int]] = []
        seating_events: list[tuple[pd.Timestamp, float]] = []
        arrivals_by_hour = {hour: [] for hour in range(OPEN_HOUR, CLOSE_HOUR)}
        day_peak = {"date": date.strftime("%Y-%m-%d"), "groups": 0, "guests": 0}
        last_event_time: pd.Timestamp | None = None
        event_sequence = [sequence]
        daily_queue_number = 0

        def record_state(at: pd.Timestamp, groups_delta: int = 0, guests_delta: int = 0) -> None:
            nonlocal day_peak, peak_queue_groups, peak_queue_guests
            state_events.append((at, len(state_events), groups_delta, guests_delta))
            waiting_groups = sum(1 for _ in waiting)
            waiting_guests = sum(group["size"] for group in waiting)
            if waiting_groups > day_peak["groups"]:
                day_peak["groups"] = waiting_groups
            if waiting_guests > day_peak["guests"]:
                day_peak["guests"] = waiting_guests
            peak_queue_groups = max(peak_queue_groups, waiting_groups)
            peak_queue_guests = max(peak_queue_guests, waiting_guests)

        def available_table_for(size: int) -> str | None:
            possible = [
                table_id for table_id, capacity in TABLES
                if busy_until[table_id] is None and capacity >= size
            ]
            return min(possible, key=lambda table_id: (table_by_id[table_id], table_id)) if possible else None

        def seat(group: dict, table_id: str, at: pd.Timestamp, was_waiting: bool) -> None:
            duration = int(rng.integers(service_min_minutes, service_max_minutes + 1))
            departure = at + pd.Timedelta(minutes=duration)
            wait_minutes = round((at - group["arrival"]).total_seconds() / 60, 2)
            group["visit"].update({
                "assigned_table_id": table_id,
                "seating_start_time": at.isoformat(),
                "seating_duration_minutes": duration,
                "departure_time": departure.isoformat(),
            })
            usages.append({
                "table_id": table_id,
                "visit_id": group["visit_id"],
                "table_capacity": table_by_id[table_id],
                "occupancy_start_time": at.isoformat(),
                "occupancy_end_time": departure.isoformat(),
                "occupancy_duration_minutes": duration,
                "number_of_guests_seated": group["size"],
            })
            busy_until[table_id] = departure
            busy_visit[table_id] = group["visit_id"]
            event_sequence[0] += 1
            heapq.heappush(events, (departure, 0, event_sequence[0], "release",
                                    {"table_id": table_id, "visit_id": group["visit_id"]}))
            seating_events.append((at, wait_minutes))
            if was_waiting:
                queue_row = group["queue_row"]
                queue_row.update({
                    "seating_timestamp": at.isoformat(),
                    "waiting_time_minutes": wait_minutes,
                    "queue_status": "duduk",
                })
                record_state(at, -1, -group["size"])

        def seat_waiting(at: pd.Timestamp) -> None:
            while True:
                eligible = next((idx for idx, group in enumerate(waiting)
                                 if available_table_for(group["size"]) is not None), None)
                if eligible is None:
                    return
                group = waiting.pop(eligible)
                table_id = available_table_for(group["size"])
                if table_id is None:
                    waiting.insert(eligible, group)
                    return
                seat(group, table_id, at, was_waiting=True)

        while events:
            at, _, _, kind, payload = heapq.heappop(events)
            if last_event_time is not None and at < last_event_time:
                event_regressions += 1
                raise RuntimeError("Event simulator menghasilkan timestamp yang tidak kronologis")
            last_event_time = at
            if kind == "release":
                table_id = payload["table_id"]
                if busy_visit[table_id] != payload["visit_id"]:
                    continue
                busy_until[table_id] = None
                busy_visit[table_id] = None
                seat_waiting(at)
                continue

            group = payload
            hour = group["arrival"].hour
            arrivals_by_hour[hour].append(group)
            seat_waiting(at)
            table_id = available_table_for(group["size"])
            if table_id is not None:
                seat(group, table_id, at, was_waiting=False)
            else:
                daily_queue_number += 1
                queue_no += 1
                queue_row = {
                    "queue_id": f"Q{queue_no:06d}",
                    "visit_id": group["visit_id"],
                    "visit_date": date.strftime("%Y-%m-%d"),
                    "queue_number": daily_queue_number,
                    "queue_entry_timestamp": at.isoformat(),
                    "seating_timestamp": None,
                    "waiting_time_minutes": None,
                    "queue_status": "menunggu",
                    "day_type": day_type(date),
                    "hour": hour,
                    "group_size": group["size"],
                    "groups_ahead_at_entry": len(waiting),
                    "people_ahead_at_entry": sum(item["size"] for item in waiting),
                    "tables_empty_at_entry": sum(value is None for value in busy_until.values()),
                    "occupied_tables_at_entry": sum(value is not None for value in busy_until.values()),
                }
                group["queue_row"] = queue_row
                queues.append(queue_row)
                waiting.append(group)
                record_state(at, 1, group["size"])
                seat_waiting(at)

        # No synthetic close-time cutoff: the simulator drains all serviceable groups.
        # If a future configuration produces an impossible group size, keep its wait unobserved.
        for group in waiting:
            group["queue_row"]["queue_status"] = "belum_duduk_akhir_simulasi"
            group["queue_row"]["waiting_time_minutes"] = None
        if last_event_time is not None and last_event_time.date() > date.date():
            raise ValueError(
                "Antrean melampaui tengah malam; turunkan demand_multiplier/arrival_peakiness "
                "atau pendekkan durasi layanan agar ringkasan harian tetap valid"
            )
        if day_i + 1 < days:
            next_open = (date + pd.Timedelta(days=1)).normalize() + pd.Timedelta(hours=OPEN_HOUR)
            if last_event_time is not None and last_event_time > next_open:
                raise ValueError(
                    "Antrean hari ini belum selesai sebelum pembukaan berikutnya; "
                    "kurangi demand_multiplier/arrival_peakiness atau pendekkan durasi layanan"
                )

        # Reconstruct queue/table states at each hour boundary from event transitions.
        queue_groups = queue_guests = 0
        occupied = 0
        event_index = 0
        transitions = sorted(state_events, key=lambda row: (row[0], row[1]))
        last_seating_hour = max((at.hour for at, _ in seating_events), default=CLOSE_HOUR - 1)
        last_hour = max(CLOSE_HOUR - 1, last_seating_hour)
        for hour in range(OPEN_HOUR, last_hour + 1):
            hour_start = date.normalize() + pd.Timedelta(hours=hour)
            hour_end = hour_start + pd.Timedelta(hours=1)
            q_start, guests_start = queue_groups, queue_guests
            occupied_start = occupied
            q_peak, guests_peak = queue_groups, queue_guests
            max_wait = None

            # State transitions are queue-only; table snapshots come from interval occupancy.
            while event_index < len(transitions) and transitions[event_index][0] < hour_start:
                _, _, dg, dp = transitions[event_index]
                queue_groups += dg
                queue_guests += dp
                event_index += 1
            q_start, guests_start = queue_groups, queue_guests
            q_peak, guests_peak = q_start, guests_start
            cursor = event_index
            while cursor < len(transitions) and transitions[cursor][0] < hour_end:
                _, _, dg, dp = transitions[cursor]
                queue_groups += dg
                queue_guests += dp
                q_peak = max(q_peak, queue_groups)
                guests_peak = max(guests_peak, queue_guests)
                cursor += 1
            event_index = cursor
            q_end, guests_end = queue_groups, queue_guests

            hour_arrivals = arrivals_by_hour.get(hour, [])
            hour_seated = [wait for at, wait in seating_events if hour_start <= at < hour_end]
            for value in hour_seated:
                max_wait = value if max_wait is None else max(max_wait, value)
            occupied_end = sum(
                pd.Timestamp(usage["occupancy_start_time"]) < hour_end
                and pd.Timestamp(usage["occupancy_end_time"]) > hour_end
                for usage in usages
            )
            # Snapshot at exact hour boundary, using half-open hour intervals.
            occupied_start = sum(
                pd.Timestamp(usage["occupancy_start_time"]) < hour_start
                and pd.Timestamp(usage["occupancy_end_time"]) > hour_start
                for usage in usages
            )
            hourly.append({
                "date": date.strftime("%Y-%m-%d"),
                "hour": hour,
                "arriving_groups": len(hour_arrivals),
                "arriving_guests": sum(group["size"] for group in hour_arrivals),
                "groups_seated": len(hour_seated),
                "average_waiting_time_minutes": round(float(np.mean(hour_seated)), 2) if hour_seated else None,
                "maximum_observed_waiting_time_minutes": max_wait,
                "queue_length_start": q_start,
                "queue_guests_start": guests_start,
                "queue_length_peak": q_peak,
                "queue_guests_peak": guests_peak,
                "queue_length_end": q_end,
                "queue_guests_end": guests_end,
                "queue_length": q_peak,
                "available_tables_start": len(TABLES) - occupied_start,
                "occupied_tables_start": occupied_start,
                "available_tables_end": len(TABLES) - occupied_end,
                "occupied_tables_end": occupied_end,
            })
        daily_peaks.append(day_peak)
        max_waits = [row["waiting_time_minutes"] for row in queues
                     if row["visit_date"] == date.strftime("%Y-%m-%d")
                     and row["waiting_time_minutes"] is not None]
        if max_waits:
            max_waiting_observed = max(max_waiting_observed, max(max_waits))

    output.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(visits).to_csv(output / "visits.csv", index=False)
    pd.DataFrame(queues).to_csv(output / "queue.csv", index=False)
    pd.DataFrame(usages).to_csv(output / "table_usage.csv", index=False)
    pd.DataFrame(hourly).to_csv(output / "hourly_summary.csv", index=False)

    visit_df = pd.DataFrame(visits)
    attended = visit_df[visit_df["attendance_status"] == "attended"]
    stats = {
        "seed": seed,
        "days": days,
        "weekday_visitors_target": weekday_visitors,
        "weekend_visitors_target": weekend_visitors,
        "demand_multiplier": demand_multiplier,
        "arrival_peakiness": arrival_peakiness,
        "group_size_max": group_size_max,
        "service_duration_minutes": {"min": service_min_minutes, "max": service_max_minutes},
        "dataset_size": len(visit_df),
        "queue_entries": len(queues),
        "queue_groups_completed": sum(row["queue_status"] == "duduk" for row in queues),
        "queue_groups_incomplete": sum(row["waiting_time_minutes"] is None for row in queues),
        "average_group_size": round(float(attended["group_size"].mean()), 3) if len(attended) else 0,
        "weekday_visitors_per_day": round(float(
            attended[attended.day_type == "weekday"].groupby("visit_date").group_size.sum().mean()), 3),
        "weekend_visitors_per_day": round(float(
            attended[attended.day_type == "weekend"].groupby("visit_date").group_size.sum().mean()), 3),
        "no_show_rate": round(float((visit_df.attendance_status == "no_show").mean()), 4),
        "maximum_waiting_time_minutes": max_waiting_observed,
        "peak_queue_groups": peak_queue_groups,
        "peak_queue_guests": peak_queue_guests,
        "peak_queue_target_groups": 150,
        "peak_queue_daily_max_groups": max((row["groups"] for row in daily_peaks), default=0),
        "event_timestamp_regressions": event_regressions,
        "service_duration_observed": {
            "min": int(pd.DataFrame(usages).occupancy_duration_minutes.min()) if usages else 0,
            "max": int(pd.DataFrame(usages).occupancy_duration_minutes.max()) if usages else 0,
            "average": round(float(pd.DataFrame(usages).occupancy_duration_minutes.mean()), 3) if usages else 0,
        },
        "assumptions": {
            "operating_hours": "09:00-18:00; arrivals occur in [09:00, 18:00)",
            "arrival_distribution": "Configured stochastic hourly weights, concentrated at lunch",
            "queue_policy": "Oldest eligible group first; choose the smallest table that fits",
            "single_table_group_limit": group_size_max,
            "wait_cap": None,
            "no_show_rate": 0.05,
        },
    }
    (output / "calibration.json").write_text(json.dumps(stats, indent=2), encoding="utf-8")
    (output / "daily_peaks.json").write_text(json.dumps(daily_peaks, indent=2), encoding="utf-8")
    return stats


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--days", type=int, default=120)
    parser.add_argument("--seed", type=int, default=2026)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "data" / "sintetis")
    parser.add_argument("--weekday-visitors", type=int, default=300)
    parser.add_argument("--weekend-visitors", type=int, default=700)
    parser.add_argument("--demand-multiplier", type=float, default=1.0)
    parser.add_argument("--arrival-peakiness", type=float, default=1.0,
                        help="Positive power applied to hourly weights; >1 concentrates arrivals")
    parser.add_argument("--group-size-max", type=int, default=6)
    parser.add_argument("--service-minutes", type=int, nargs=2, default=(30, 60), metavar=("MIN", "MAX"))
    args = parser.parse_args()
    stats = generate(
        days=args.days,
        seed=args.seed,
        output=args.output,
        weekday_visitors=args.weekday_visitors,
        weekend_visitors=args.weekend_visitors,
        demand_multiplier=args.demand_multiplier,
        arrival_peakiness=args.arrival_peakiness,
        group_size_max=args.group_size_max,
        service_min_minutes=args.service_minutes[0],
        service_max_minutes=args.service_minutes[1],
    )
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
