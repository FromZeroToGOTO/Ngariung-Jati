"""Event-driven synthetic queue simulator for Warung Pengkolan Jati Cabang 2."""
from __future__ import annotations

import argparse
from dataclasses import dataclass, replace
import heapq
import json
import os
from pathlib import Path
from statistics import NormalDist
import tempfile
from typing import Callable, Sequence

import numpy as np
import pandas as pd

TABLES = (
    [(f"M{i:02d}", 4) for i in range(1, 19)]
    + [(f"S{i:02d}", 4) for i in range(1, 4)]
    + [(f"S{i:02d}", 6) for i in range(4, 10)]
)
OPEN_HOUR = 9
CLOSE_HOUR = 18
OPEN_MINUTE = OPEN_HOUR * 60
CLOSE_MINUTE = CLOSE_HOUR * 60
LEGACY_HOURLY_WEIGHTS = (0.03, 0.05, 0.08, 0.12, 0.18, 0.17, 0.12, 0.10, 0.09)
LEGACY_HALF_HOURLY_WEIGHTS = tuple(weight / 2 for weight in LEGACY_HOURLY_WEIGHTS for _ in range(2))
PIC_BUSY_WINDOW_DESCRIPTIONS = {
    "weekday": "11:30-13:00",
    "weekend": "starts at 09:30, remains busy until near closing, with a peak around midday",
}
SHARED_HOLIDAY_CALENDAR_PATH = (
    Path(__file__).resolve().parents[2] / "shared" / "data" / "libur-nasional.json"
)
_GENERATOR_OUTPUT_FILENAMES = (
    "visits.csv",
    "queue.csv",
    "table_usage.csv",
    "hourly_summary.csv",
    "daily_visitors.csv",
    "calibration.json",
    "daily_peaks.json",
)
_OUTPUT_STAGING_PREFIX = ".simulasi-staging-"
_CONFIG_PROVENANCE_CATEGORIES = {
    "PIC_fact",
    "PIC_estimate",
    "legacy_assumption",
    "scenario_assumption",
    "unknown",
}
_CONFIG_PARAMETER_NAMES = {
    "seed",
    "weekday_visitors",
    "weekend_visitors",
    "demand_multiplier",
    "arrival_peakiness",
    "weekday_arrival_profile",
    "weekend_arrival_profile",
    "weekday_arrival_weights",
    "weekend_arrival_weights",
    "legacy_group_size_max",
    "legacy_group_size_mean",
    "legacy_group_size_std",
    "group_size_probabilities",
    "weekday_booking_proportion",
    "no_show_probability",
    "main_occupancy_minutes",
    "outlier_occupancy_minutes",
    "outlier_probability",
    "allocation_configurations",
    "meal_duration_minutes",
    "seating_to_meal_start_delay_minutes",
    "cleaning_duration_minutes",
    "post_meal_cleaning_delay_minutes",
    "food_preparation_duration_minutes",
}
_SAMPLER_PROBABILITY_TOLERANCE = float(np.sqrt(np.finfo(np.float64).eps))
_MAX_DURATION_MINUTES = int(pd.Timedelta.max.value // 60_000_000_000)
_MAX_EXPECTED_GROUPS_PER_RUN = 1_000_000
_DEFAULT_PARAMETER_PROVENANCE = {
    "seed": ("scenario_assumption", "Default seed for reproducibility; not operational data."),
    "weekday_visitors": ("PIC_estimate", "Default target is a PIC estimate, not historical measurement."),
    "weekend_visitors": ("PIC_estimate", "Default target is a PIC estimate, not historical measurement."),
    "demand_multiplier": ("legacy_assumption", "Unchanged legacy default."),
    "arrival_peakiness": ("legacy_assumption", "Unchanged legacy default."),
    "weekday_arrival_profile": ("legacy_assumption", "Legacy profile is the comparison baseline."),
    "weekend_arrival_profile": ("legacy_assumption", "Legacy profile is the comparison baseline."),
    "weekday_arrival_weights": ("legacy_assumption", "Legacy synthetic profile; not numeric weights from PIC."),
    "weekend_arrival_weights": ("legacy_assumption", "Legacy synthetic profile; not numeric weights from PIC."),
    "legacy_group_size_max": ("legacy_assumption", "Legacy simulator default."),
    "legacy_group_size_mean": ("legacy_assumption", "Legacy simulator default."),
    "legacy_group_size_std": ("legacy_assumption", "Legacy simulator default."),
    "group_size_probabilities": ("legacy_assumption", "None selects the legacy clipped-normal fallback."),
    "weekday_booking_proportion": ("legacy_assumption", "Legacy neutral default; not a measured booking rate."),
    "no_show_probability": ("PIC_estimate", "Temporary PIC estimate for bookings; not statistically measured."),
    "main_occupancy_minutes": ("legacy_assumption", "Legacy simulator default; not actual meal duration."),
    "outlier_occupancy_minutes": ("legacy_assumption", "Legacy simulator default; not actual meal duration."),
    "outlier_probability": ("legacy_assumption", "Legacy simulator default."),
    "allocation_configurations": (
        "legacy_assumption",
        "No multi-table configurations are enabled by default.",
    ),
    "meal_duration_minutes": (
        "scenario_assumption",
        "A fixed scenario value selected within the PIC-estimated meal range.",
    ),
    "seating_to_meal_start_delay_minutes": (
        "scenario_assumption",
        "Explicit scenario delay; no PIC timing estimate is available.",
    ),
    "cleaning_duration_minutes": (
        "scenario_assumption",
        "A fixed scenario value selected within the PIC-estimated cleaning range.",
    ),
    "post_meal_cleaning_delay_minutes": (
        "scenario_assumption",
        "Explicit scenario delay; no PIC estimate is available.",
    ),
}
_PARAMETER_UNITS = {
    "seed": None,
    "weekday_visitors": "visitors/day",
    "weekend_visitors": "visitors/day",
    "demand_multiplier": "dimensionless",
    "arrival_peakiness": "dimensionless",
    "weekday_arrival_profile": "profile identifier",
    "weekend_arrival_profile": "profile identifier",
    "weekday_arrival_weights": "relative weight per 30-minute slot",
    "weekend_arrival_weights": "relative weight per 30-minute slot",
    "legacy_group_size_max": "people/group",
    "legacy_group_size_mean": "people/group",
    "legacy_group_size_std": "people/group",
    "group_size_probabilities": "people/group and probability",
    "weekday_booking_proportion": "proportion",
    "no_show_probability": "proportion",
    "main_occupancy_minutes": "minutes",
    "outlier_occupancy_minutes": "minutes",
    "outlier_probability": "proportion",
    "allocation_configurations": "explicit physical table configurations",
    "meal_duration_minutes": "minutes",
    "seating_to_meal_start_delay_minutes": "minutes",
    "cleaning_duration_minutes": "minutes",
    "post_meal_cleaning_delay_minutes": "minutes",
    "food_preparation_duration_minutes": "minutes",
}


def _publish_outputs_atomically(
    output: Path,
    csv_outputs: dict[str, pd.DataFrame],
    json_outputs: dict[str, object],
) -> None:
    provided_filenames = set(csv_outputs) | set(json_outputs)
    if provided_filenames != set(_GENERATOR_OUTPUT_FILENAMES):
        raise ValueError("payload output harus berisi tepat tujuh file simulator")

    with tempfile.TemporaryDirectory(
        prefix=_OUTPUT_STAGING_PREFIX,
        dir=output,
    ) as temporary_directory:
        staging = Path(temporary_directory)
        for filename in _GENERATOR_OUTPUT_FILENAMES:
            staged_path = staging / filename
            if filename in csv_outputs:
                csv_outputs[filename].to_csv(staged_path, index=False)
            else:
                with staged_path.open("x", encoding="utf-8") as staged_file:
                    json.dump(json_outputs[filename], staged_file, indent=2)
                    staged_file.write("\n")

        try:
            for filename in _GENERATOR_OUTPUT_FILENAMES:
                os.link(staging / filename, output / filename)
        except Exception as publication_error:
            rollback_errors = []
            for filename in _GENERATOR_OUTPUT_FILENAMES:
                staged_path = staging / filename
                target_path = output / filename
                try:
                    if os.path.samefile(staged_path, target_path):
                        target_path.unlink()
                except FileNotFoundError:
                    continue
                except OSError as rollback_error:
                    rollback_errors.append(f"{filename}: {rollback_error}")
            if rollback_errors:
                raise RuntimeError(
                    "Publikasi output gagal dan rollback tidak lengkap: "
                    + "; ".join(rollback_errors)
                ) from publication_error
            raise


def _is_number(value: object) -> bool:
    return isinstance(value, (int, float, np.integer, np.floating)) and not isinstance(value, bool)


def _is_finite_number(value: object) -> bool:
    if not _is_number(value):
        return False
    try:
        return bool(np.isfinite(float(value)))
    except (OverflowError, TypeError, ValueError):
        return False


@dataclass(frozen=True)
class AllocationConfiguration:
    configuration_id: str
    arrangement_type: str
    table_ids: tuple[str, ...]
    effective_capacity: int
    guest_counts_by_group_size: tuple[tuple[int, tuple[int, ...]], ...] = ()

    def __post_init__(self) -> None:
        table_capacity = dict(TABLES)
        if not isinstance(self.configuration_id, str) or not self.configuration_id.strip():
            raise ValueError("configuration_id alokasi harus berupa teks tidak kosong")
        if (
            not isinstance(self.arrangement_type, str)
            or self.arrangement_type not in {"joined_tables", "split_tables"}
        ):
            raise ValueError("arrangement_type konfigurasi harus joined_tables atau split_tables")
        if (
            not isinstance(self.table_ids, (tuple, list))
            or len(self.table_ids) < 2
            or any(
                not isinstance(table_id, str) or table_id not in table_capacity
                for table_id in self.table_ids
            )
            or len(self.table_ids) != len(set(self.table_ids))
        ):
            raise ValueError("konfigurasi multi-meja harus berisi ID meja valid dan unik")
        if (
            not isinstance(self.effective_capacity, (int, np.integer))
            or isinstance(self.effective_capacity, bool)
            or not 1 <= self.effective_capacity <= sum(table_capacity[table_id] for table_id in self.table_ids)
        ):
            raise ValueError("effective_capacity harus positif dan tidak melebihi kapasitas resource")
        if not isinstance(self.guest_counts_by_group_size, (tuple, list)):
            raise ValueError("guest_counts_by_group_size harus berupa daftar pembagian eksplisit")

        seen_sizes = set()
        for entry in self.guest_counts_by_group_size:
            if not isinstance(entry, (tuple, list)) or len(entry) != 2:
                raise ValueError("pembagian tamu harus berisi ukuran grup dan jumlah per meja")
            group_size, table_guest_counts = entry
            if (
                not isinstance(group_size, (int, np.integer))
                or isinstance(group_size, bool)
                or not 1 <= group_size <= min(30, self.effective_capacity)
                or group_size in seen_sizes
                or not isinstance(table_guest_counts, (tuple, list))
                or len(table_guest_counts) != len(self.table_ids)
                or any(
                    not isinstance(count, (int, np.integer))
                    or isinstance(count, bool)
                    or count < 1
                    or count > table_capacity[table_id]
                    for count, table_id in zip(table_guest_counts, self.table_ids)
                )
                or sum(table_guest_counts) != group_size
            ):
                raise ValueError("pembagian tamu harus unik, eksplisit, dan sesuai kapasitas setiap meja")
            seen_sizes.add(group_size)
        if self.arrangement_type == "joined_tables" and self.guest_counts_by_group_size:
            raise ValueError("joined_tables tidak membagi anggota grup ke meja komponen")
        if self.arrangement_type == "split_tables" and not self.guest_counts_by_group_size:
            raise ValueError("split_tables memerlukan pembagian tamu eksplisit untuk setiap ukuran grup")
        object.__setattr__(self, "table_ids", tuple(self.table_ids))
        object.__setattr__(
            self,
            "guest_counts_by_group_size",
            tuple(
                (group_size, tuple(counts))
                for group_size, counts in self.guest_counts_by_group_size
            ),
        )


@dataclass(frozen=True)
class AllocationCandidate:
    configuration_id: str
    arrangement_type: str
    table_ids: tuple[str, ...]
    effective_capacity: int
    guest_counts_by_table: tuple[int, ...] | None


@dataclass(frozen=True)
class SimulationConfig:
    main_occupancy_minutes: tuple[int, int] = (30, 60)
    outlier_occupancy_minutes: tuple[int, int] = (61, 90)
    outlier_probability: float = 0.10
    sensitivity_outlier_probabilities: tuple[float, ...] = (0.05, 0.10, 0.15)
    no_show_probability: float = 0.05
    legacy_group_size_max: int = 6
    legacy_group_size_mean: float = 4.0
    legacy_group_size_std: float = 1.2
    group_size_probabilities: tuple[tuple[int, float], ...] | None = None
    weekday_arrival_weights: tuple[float, ...] = LEGACY_HALF_HOURLY_WEIGHTS
    weekend_arrival_weights: tuple[float, ...] = LEGACY_HALF_HOURLY_WEIGHTS
    weekday_arrival_profile: str | None = None
    weekend_arrival_profile: str | None = None
    weekday_booking_proportion: float = 0.0
    allocation_configurations: tuple[AllocationConfiguration, ...] = ()
    meal_duration_minutes: int | None = None
    seating_to_meal_start_delay_minutes: int | None = None
    cleaning_duration_minutes: int | None = None
    post_meal_cleaning_delay_minutes: int | None = None

    def __post_init__(self) -> None:
        if (
            not isinstance(self.main_occupancy_minutes, (tuple, list))
            or len(self.main_occupancy_minutes) != 2
        ):
            raise ValueError("rentang okupansi utama tidak valid")
        if (
            not isinstance(self.outlier_occupancy_minutes, (tuple, list))
            or len(self.outlier_occupancy_minutes) != 2
        ):
            raise ValueError("rentang okupansi outlier harus setelah rentang utama")
        main_min, main_max = self.main_occupancy_minutes
        outlier_min, outlier_max = self.outlier_occupancy_minutes
        if (
            any(not isinstance(value, (int, np.integer)) or isinstance(value, bool)
                for value in (*self.main_occupancy_minutes, *self.outlier_occupancy_minutes))
            or not 1 <= main_min <= main_max <= _MAX_DURATION_MINUTES
        ):
            raise ValueError("rentang okupansi utama tidak valid")
        if not main_max < outlier_min <= outlier_max <= _MAX_DURATION_MINUTES:
            raise ValueError("rentang okupansi outlier harus setelah rentang utama")
        if any(
            not _is_finite_number(value) or not 0 <= value <= 1
            for value in self.sensitivity_outlier_probabilities
        ):
            raise ValueError("proporsi sensitivitas harus antara 0 dan 1")
        if not _is_finite_number(self.outlier_probability) or not 0 <= self.outlier_probability <= 1:
            raise ValueError("proporsi outlier harus antara 0 dan 1")
        if not _is_finite_number(self.no_show_probability) or not 0 <= self.no_show_probability < 1:
            raise ValueError("proporsi no-show harus antara 0 dan kurang dari 1")
        if (
            not _is_finite_number(self.weekday_booking_proportion)
            or not 0 <= self.weekday_booking_proportion <= 1
        ):
            raise ValueError("proporsi booking weekday harus antara 0 dan 1")
        if (
            not isinstance(self.legacy_group_size_max, (int, np.integer))
            or isinstance(self.legacy_group_size_max, bool)
            or not 1 <= self.legacy_group_size_max <= 6
        ):
            raise ValueError("batas grup pada konfigurasi meja tunggal harus antara 1 dan 6")
        if (
            not _is_finite_number(self.legacy_group_size_mean)
            or not _is_finite_number(self.legacy_group_size_std)
            or self.legacy_group_size_mean <= 0
            or self.legacy_group_size_std <= 0
        ):
            raise ValueError("parameter distribusi grup lama harus positif")
        for weights in (self.weekday_arrival_weights, self.weekend_arrival_weights):
            if (
                not isinstance(weights, (tuple, list))
                or len(weights) != 18
                or any(
                    not _is_finite_number(weight) or weight < 0
                    for weight in weights
                )
                or max(weights) <= 0
            ):
                raise ValueError("bobot kedatangan harus berisi 18 bobot setengah jam yang valid")
        for profile_name, weights in (
            (self.weekday_arrival_profile, self.weekday_arrival_weights),
            (self.weekend_arrival_profile, self.weekend_arrival_weights),
        ):
            if profile_name is not None and (
                not isinstance(profile_name, str)
                or profile_name not in {"legacy", "scenario"}
            ):
                raise ValueError("arrival profile harus bernilai legacy atau scenario")
            if profile_name == "legacy" and tuple(weights) != LEGACY_HALF_HOURLY_WEIGHTS:
                raise ValueError("profil legacy harus menggunakan bobot legacy yang tidak berubah")
            if profile_name == "scenario" and tuple(weights) == LEGACY_HALF_HOURLY_WEIGHTS:
                raise ValueError("profil scenario harus memberikan bobot skenario eksplisit")
        if self.group_size_probabilities is not None:
            if not isinstance(self.group_size_probabilities, (tuple, list)):
                raise ValueError("distribusi ukuran grup eksplisit harus unik, 1-30, dan berjumlah 1")
            if any(
                not isinstance(pair, (tuple, list)) or len(pair) != 2
                for pair in self.group_size_probabilities
            ):
                raise ValueError("distribusi ukuran grup eksplisit harus unik, 1-30, dan berjumlah 1")
            sizes = [size for size, _ in self.group_size_probabilities]
            probabilities = [probability for _, probability in self.group_size_probabilities]
            probability_total = sum(probabilities)
            if (
                not sizes
                or len(sizes) != len(set(sizes))
                or any(not isinstance(size, (int, np.integer)) or not 1 <= size <= 30 for size in sizes)
                or any(
                    not _is_finite_number(probability)
                    or not 0 <= probability <= 1
                    for probability in probabilities
                )
                or not np.isfinite(probability_total)
                or abs(probability_total - 1.0) > _SAMPLER_PROBABILITY_TOLERANCE
            ):
                raise ValueError("distribusi ukuran grup eksplisit harus unik, 1-30, dan berjumlah 1")
            object.__setattr__(
                self,
                "group_size_probabilities",
                tuple((size, probability / probability_total) for size, probability in self.group_size_probabilities),
            )
        if not isinstance(self.allocation_configurations, (tuple, list)):
            raise ValueError("allocation_configurations harus berupa daftar konfigurasi eksplisit")
        configuration_ids = [
            configuration.configuration_id
            for configuration in self.allocation_configurations
            if isinstance(configuration, AllocationConfiguration)
        ]
        if (
            len(configuration_ids) != len(self.allocation_configurations)
            or len(configuration_ids) != len(set(configuration_ids))
        ):
            raise ValueError("ID konfigurasi alokasi harus unik dan bertipe AllocationConfiguration")
        service_durations = (
            self.meal_duration_minutes,
            self.seating_to_meal_start_delay_minutes,
            self.cleaning_duration_minutes,
            self.post_meal_cleaning_delay_minutes,
        )
        if any(value is not None for value in service_durations) and any(
            value is None for value in service_durations
        ):
            raise ValueError(
                "meal, seating-to-meal-start, cleaning, dan post-meal cleaning delay "
                "harus dikonfigurasi bersama"
            )
        if self.meal_duration_minutes is not None and (
            not isinstance(self.meal_duration_minutes, (int, np.integer))
            or isinstance(self.meal_duration_minutes, bool)
            or not 20 <= self.meal_duration_minutes <= 30
        ):
            raise ValueError("meal_duration_minutes harus berada dalam estimasi PIC 20-30 menit")
        if self.cleaning_duration_minutes is not None and (
            not isinstance(self.cleaning_duration_minutes, (int, np.integer))
            or isinstance(self.cleaning_duration_minutes, bool)
            or not 2 <= self.cleaning_duration_minutes <= 10
        ):
            raise ValueError("cleaning_duration_minutes harus berada dalam estimasi PIC 2-10 menit")
        if self.seating_to_meal_start_delay_minutes is not None and (
            not isinstance(self.seating_to_meal_start_delay_minutes, (int, np.integer))
            or isinstance(self.seating_to_meal_start_delay_minutes, bool)
            or not 0 <= self.seating_to_meal_start_delay_minutes <= _MAX_DURATION_MINUTES
        ):
            raise ValueError(
                "seating_to_meal_start_delay_minutes harus berupa integer non-negatif"
            )
        if self.post_meal_cleaning_delay_minutes is not None and (
            not isinstance(self.post_meal_cleaning_delay_minutes, (int, np.integer))
            or isinstance(self.post_meal_cleaning_delay_minutes, bool)
            or not 0 <= self.post_meal_cleaning_delay_minutes <= _MAX_DURATION_MINUTES
        ):
            raise ValueError("post_meal_cleaning_delay_minutes harus berupa integer non-negatif")
        if all(value is not None for value in service_durations) and sum(service_durations) > _MAX_DURATION_MINUTES:
            raise ValueError("total service event melampaui durasi timestamp yang didukung")
        object.__setattr__(
            self,
            "allocation_configurations",
            tuple(self.allocation_configurations),
        )


DEFAULT_SIMULATION_CONFIG = SimulationConfig()


def _selected_arrival_profile(config: SimulationConfig, day_category: str) -> str:
    if day_category not in {"weekday", "weekend"}:
        raise ValueError(f"jenis hari untuk arrival profile tidak dikenal: {day_category}")
    profile_name = getattr(config, f"{day_category}_arrival_profile")
    if profile_name is not None:
        return profile_name
    weights = getattr(config, f"{day_category}_arrival_weights")
    return "legacy" if tuple(weights) == LEGACY_HALF_HOURLY_WEIGHTS else "scenario"


def _arrival_profile_weights(config: SimulationConfig, day_category: str) -> tuple[float, ...]:
    if _selected_arrival_profile(config, day_category) == "legacy":
        return LEGACY_HALF_HOURLY_WEIGHTS
    return getattr(config, f"{day_category}_arrival_weights")


def _expected_group_count(
    target_visitors: int,
    demand_multiplier: float,
    expected_group_size: float,
    expected_attendance_factor: float,
) -> float:
    return target_visitors * demand_multiplier / (
        expected_group_size * expected_attendance_factor
    )


def _validate_config_parameter(name: str, value: object) -> object:
    if name in {"seed", "weekday_visitors", "weekend_visitors", "legacy_group_size_max"}:
        minimum = 1 if name == "legacy_group_size_max" else 0
        maximum = 6 if name == "legacy_group_size_max" else None
        if not isinstance(value, int) or isinstance(value, bool) or value < minimum:
            raise ValueError(f"{name} harus berupa bilangan bulat minimal {minimum}")
        if maximum is not None and value > maximum:
            raise ValueError(f"{name} harus antara {minimum} dan {maximum}")
        return value

    if name in {
        "demand_multiplier",
        "arrival_peakiness",
        "legacy_group_size_mean",
        "legacy_group_size_std",
    }:
        if not _is_finite_number(value) or value <= 0:
            raise ValueError(f"{name} harus berupa angka terbatas dan lebih besar dari 0")
        return float(value)

    if name in {"weekday_booking_proportion", "outlier_probability"}:
        if not _is_finite_number(value) or not 0 <= value <= 1:
            raise ValueError(f"{name} harus berupa angka antara 0 dan 1")
        return float(value)

    if name == "no_show_probability":
        if not _is_finite_number(value) or not 0 <= value < 1:
            raise ValueError(f"{name} harus berupa angka antara 0 dan kurang dari 1")
        return float(value)

    if name in {"weekday_arrival_weights", "weekend_arrival_weights"}:
        if (
            not isinstance(value, list)
            or len(value) != 18
            or any(not _is_finite_number(weight) or weight < 0 for weight in value)
            or max(value) <= 0
        ):
            raise ValueError(f"{name} harus berisi 18 bobot non-negatif dengan total lebih dari 0")
        return tuple(float(weight) for weight in value)

    if name in {"weekday_arrival_profile", "weekend_arrival_profile"}:
        if not isinstance(value, str) or value not in {"legacy", "scenario"}:
            raise ValueError(f"{name} harus bernilai legacy atau scenario")
        return value

    if name == "meal_duration_minutes":
        if (
            not isinstance(value, int)
            or isinstance(value, bool)
            or not 20 <= value <= 30
        ):
            raise ValueError("meal_duration_minutes harus berada dalam estimasi PIC 20-30 menit")
        return value

    if name == "cleaning_duration_minutes":
        if (
            not isinstance(value, int)
            or isinstance(value, bool)
            or not 2 <= value <= 10
        ):
            raise ValueError("cleaning_duration_minutes harus berada dalam estimasi PIC 2-10 menit")
        return value

    if name == "seating_to_meal_start_delay_minutes":
        if (
            not isinstance(value, int)
            or isinstance(value, bool)
            or not 0 <= value <= _MAX_DURATION_MINUTES
        ):
            raise ValueError(
                "seating_to_meal_start_delay_minutes harus berupa integer non-negatif"
            )
        return value

    if name == "post_meal_cleaning_delay_minutes":
        if (
            not isinstance(value, int)
            or isinstance(value, bool)
            or not 0 <= value <= _MAX_DURATION_MINUTES
        ):
            raise ValueError("post_meal_cleaning_delay_minutes harus integer non-negatif")
        return value

    if name == "food_preparation_duration_minutes":
        raise ValueError(
            "food_preparation_duration_minutes unresolved; measurement boundaries are unknown"
        )

    if name in {"main_occupancy_minutes", "outlier_occupancy_minutes"}:
        if (
            not isinstance(value, list)
            or len(value) != 2
            or any(not isinstance(part, int) or isinstance(part, bool) for part in value)
            or any(part < 1 or part > _MAX_DURATION_MINUTES for part in value)
        ):
            raise ValueError(
                f"{name} harus berupa array dua bilangan bulat positif [min, max] "
                f"tidak melebihi {_MAX_DURATION_MINUTES} menit"
            )
        return tuple(value)

    if name == "group_size_probabilities":
        if not isinstance(value, list):
            raise ValueError("group_size_probabilities harus berupa array objek ukuran/probabilitas")
        pairs = []
        for item in value:
            if not isinstance(item, dict) or set(item) != {"size", "probability"}:
                raise ValueError(
                    "setiap group_size_probabilities harus memiliki size dan probability"
                )
            size = item["size"]
            probability = item["probability"]
            if not isinstance(size, int) or isinstance(size, bool) or not 1 <= size <= 30:
                raise ValueError("ukuran grup harus berupa bilangan bulat antara 1 dan 30")
            if (
                not _is_number(probability)
                or not _is_finite_number(probability)
                or not 0 <= probability <= 1
            ):
                raise ValueError("probabilitas ukuran grup harus berupa angka antara 0 dan 1")
            pairs.append((size, float(probability)))
        probability_total = sum(probability for _, probability in pairs)
        if (
            not np.isfinite(probability_total)
            or abs(probability_total - 1.0) > _SAMPLER_PROBABILITY_TOLERANCE
        ):
            raise ValueError(
                "probabilitas ukuran grup harus berjumlah 1 dalam toleransi sampler "
                f"({_SAMPLER_PROBABILITY_TOLERANCE:g})"
            )
        pairs = [(size, probability / probability_total) for size, probability in pairs]
        return tuple(pairs)

    if name == "allocation_configurations":
        if not isinstance(value, list):
            raise ValueError("allocation_configurations harus berupa array konfigurasi")
        configurations = []
        for item in value:
            if not isinstance(item, dict):
                raise ValueError("setiap konfigurasi alokasi harus berupa objek")
            arrangement_type = item.get("arrangement_type")
            expected_keys = {
                "configuration_id",
                "arrangement_type",
                "table_ids",
                "effective_capacity",
            }
            if arrangement_type == "split_tables":
                expected_keys.add("guest_counts_by_group_size")
            if set(item) != expected_keys:
                raise ValueError("properti konfigurasi alokasi tidak sesuai arrangement_type")
            table_ids = item["table_ids"]
            if not isinstance(table_ids, list) or any(not isinstance(table_id, str) for table_id in table_ids):
                raise ValueError("table_ids harus berupa array string")
            raw_guest_counts = item.get("guest_counts_by_group_size", [])
            if not isinstance(raw_guest_counts, list):
                raise ValueError("guest_counts_by_group_size harus berupa array")
            guest_counts = []
            for entry in raw_guest_counts:
                if (
                    not isinstance(entry, dict)
                    or set(entry) != {"group_size", "table_guest_counts"}
                    or not isinstance(entry["table_guest_counts"], list)
                ):
                    raise ValueError("setiap pembagian harus memuat group_size dan table_guest_counts")
                guest_counts.append(
                    (entry["group_size"], tuple(entry["table_guest_counts"]))
                )
            configurations.append(
                AllocationConfiguration(
                    configuration_id=item["configuration_id"],
                    arrangement_type=arrangement_type,
                    table_ids=tuple(table_ids),
                    effective_capacity=item["effective_capacity"],
                    guest_counts_by_group_size=tuple(guest_counts),
                )
            )
        return tuple(configurations)

    raise ValueError(f"parameter konfigurasi tidak didukung: {name}")


def load_run_configuration(path: Path) -> tuple[dict, SimulationConfig, dict]:
    """Load and validate a versioned JSON configuration before simulation starts."""
    try:
        document = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"konfigurasi tidak dapat dibaca sebagai JSON: {exc}") from exc
    if not isinstance(document, dict) or set(document) != {"version", "parameters"}:
        raise ValueError("konfigurasi harus memiliki tepat properti version dan parameters")
    if not isinstance(document["version"], int) or isinstance(document["version"], bool) or document["version"] != 1:
        raise ValueError("version konfigurasi harus bernilai 1")
    parameters = document["parameters"]
    if not isinstance(parameters, dict) or not parameters:
        raise ValueError("parameters harus berupa objek berisi setidaknya satu parameter")

    runtime_values = {}
    provenance_records = {}
    for name, entry in parameters.items():
        if name not in _CONFIG_PARAMETER_NAMES:
            raise ValueError(f"parameter konfigurasi tidak didukung: {name}")
        if not isinstance(entry, dict) or not {"value", "provenance", "note"}.issubset(entry):
            raise ValueError(
                f"parameter {name} harus memiliki value, provenance, dan note"
            )
        if set(entry).difference({"value", "provenance", "note", "unit"}):
            raise ValueError(f"parameter {name} memiliki properti yang tidak dikenal")
        provenance = entry["provenance"]
        note = entry["note"]
        if not isinstance(provenance, str) or provenance not in _CONFIG_PROVENANCE_CATEGORIES:
            raise ValueError(f"provenance parameter {name} tidak dikenal: {provenance}")
        if not isinstance(note, str) or not note.strip():
            raise ValueError(f"note parameter {name} harus berupa teks yang tidak kosong")
        if "unit" in entry and entry["unit"] is not None and not isinstance(entry["unit"], str):
            raise ValueError(f"unit parameter {name} harus berupa teks atau null")
        if provenance == "unknown":
            if name in {"weekday_arrival_profile", "weekend_arrival_profile"}:
                raise ValueError(f"parameter {name} harus memilih profil yang digunakan")
            if entry["value"] is not None:
                raise ValueError(f"parameter {name} berprovenance unknown harus bernilai null")
            normalized_value = None
        else:
            normalized_value = _validate_config_parameter(name, entry["value"])
            if name in {
                "meal_duration_minutes",
                "seating_to_meal_start_delay_minutes",
                "cleaning_duration_minutes",
                "post_meal_cleaning_delay_minutes",
            } and provenance != "scenario_assumption":
                raise ValueError(
                    f"{name} adalah nilai skenario tetap dan harus berprovenance scenario_assumption"
                )
            runtime_values[name] = normalized_value
        provenance_records[name] = {
            "value": _json_parameter_value(name, normalized_value),
            "unit": entry.get("unit"),
            "provenance": provenance,
            "note": note,
            "configured": True,
            "used_in_simulation": provenance != "unknown",
            "source": "configuration_file",
        }

    for day_category in ("weekday", "weekend"):
        profile_name = f"{day_category}_arrival_profile"
        weights_name = f"{day_category}_arrival_weights"
        profile = runtime_values.get(profile_name)
        weights = runtime_values.get(weights_name)
        configured_profile = profile_name in runtime_values
        configured_weights = weights_name in runtime_values
        uses_scenario = profile == "scenario" or (
            profile is None
            and configured_weights
            and tuple(weights) != LEGACY_HALF_HOURLY_WEIGHTS
        )
        if profile == "scenario" and not configured_weights:
            raise ValueError(
                f"{profile_name}=scenario memerlukan {weights_name} eksplisit"
            )
        if profile == "legacy" and configured_weights and tuple(weights) != LEGACY_HALF_HOURLY_WEIGHTS:
            raise ValueError(
                f"{profile_name}=legacy tidak dapat digabung dengan bobot non-legacy"
            )
        if uses_scenario and configured_weights:
            weight_provenance = provenance_records[weights_name]["provenance"]
            if weight_provenance != "scenario_assumption":
                raise ValueError(
                    f"{weights_name} untuk profil skenario harus berprovenance "
                    "scenario_assumption; tidak ada bobot numerik dari PIC"
                )
        if configured_profile:
            expected_profile_provenance = (
                "scenario_assumption" if profile == "scenario" else "legacy_assumption"
            )
            if provenance_records[profile_name]["provenance"] != expected_profile_provenance:
                raise ValueError(
                    f"{profile_name}={profile} harus berprovenance "
                    f"{expected_profile_provenance}"
                )
        if uses_scenario and not configured_profile:
            runtime_values[profile_name] = "scenario"
            provenance_records[profile_name] = {
                "value": "scenario",
                "unit": _PARAMETER_UNITS[profile_name],
                "provenance": "scenario_assumption",
                "note": f"Profile inferred from explicitly supplied {weights_name}; not PIC data.",
                "configured": False,
                "used_in_simulation": True,
                "source": "inferred_from_weights",
            }

    if "group_size_probabilities" in runtime_values and {
        "legacy_group_size_max",
        "legacy_group_size_mean",
        "legacy_group_size_std",
    }.intersection(runtime_values):
        raise ValueError(
            "group_size_probabilities tidak dapat dikonfigurasi bersamaan dengan parameter "
            "legacy_group_size karena parameter legacy tidak digunakan pada mode distribusi eksplisit"
        )

    simulation_values = {
        key: value
        for key, value in runtime_values.items()
        if key in {
            "legacy_group_size_max",
            "legacy_group_size_mean",
            "legacy_group_size_std",
            "weekday_arrival_profile",
            "weekend_arrival_profile",
            "weekday_arrival_weights",
            "weekend_arrival_weights",
            "weekday_booking_proportion",
            "no_show_probability",
            "main_occupancy_minutes",
            "outlier_occupancy_minutes",
            "outlier_probability",
            "group_size_probabilities",
            "allocation_configurations",
            "meal_duration_minutes",
            "seating_to_meal_start_delay_minutes",
            "cleaning_duration_minutes",
            "post_meal_cleaning_delay_minutes",
        }
    }
    simulation_config = replace(DEFAULT_SIMULATION_CONFIG, **simulation_values)
    return runtime_values, simulation_config, provenance_records


def _json_config_value(value: object) -> object:
    if isinstance(value, tuple):
        return [_json_config_value(item) for item in value]
    return value


def _json_parameter_value(name: str, value: object) -> object:
    if name == "group_size_probabilities" and value is not None:
        return [
            {"size": size, "probability": probability}
            for size, probability in value
        ]
    if name == "allocation_configurations" and value is not None:
        return [
            {
                "configuration_id": configuration.configuration_id,
                "arrangement_type": configuration.arrangement_type,
                "table_ids": list(configuration.table_ids),
                "effective_capacity": configuration.effective_capacity,
                **(
                    {
                        "guest_counts_by_group_size": [
                            {
                                "group_size": group_size,
                                "table_guest_counts": list(table_guest_counts),
                            }
                            for group_size, table_guest_counts
                            in configuration.guest_counts_by_group_size
                        ]
                    }
                    if configuration.arrangement_type == "split_tables"
                    else {}
                ),
            }
            for configuration in value
        ]
    return _json_config_value(value)


def _parameter_record(
    name: str,
    value: object,
    source: str,
    provenance: str,
    note: str,
    configured: bool,
    used_in_simulation: bool = True,
) -> dict:
    return {
        "value": _json_parameter_value(name, value),
        "unit": _PARAMETER_UNITS[name],
        "provenance": provenance,
        "note": note,
        "configured": configured,
        "used_in_simulation": used_in_simulation,
        "source": source,
    }


def _effective_parameter_values(
    seed: int,
    weekday_visitors: int,
    weekend_visitors: int,
    demand_multiplier: float,
    arrival_peakiness: float,
    config: SimulationConfig,
    include_service_events: bool = False,
) -> dict:
    values = {
        "seed": seed,
        "weekday_visitors": weekday_visitors,
        "weekend_visitors": weekend_visitors,
        "demand_multiplier": demand_multiplier,
        "arrival_peakiness": arrival_peakiness,
        "weekday_arrival_profile": _selected_arrival_profile(config, "weekday"),
        "weekend_arrival_profile": _selected_arrival_profile(config, "weekend"),
        "weekday_arrival_weights": _arrival_profile_weights(config, "weekday"),
        "weekend_arrival_weights": _arrival_profile_weights(config, "weekend"),
        "legacy_group_size_max": config.legacy_group_size_max,
        "legacy_group_size_mean": config.legacy_group_size_mean,
        "legacy_group_size_std": config.legacy_group_size_std,
        "group_size_probabilities": config.group_size_probabilities,
        "weekday_booking_proportion": config.weekday_booking_proportion,
        "no_show_probability": config.no_show_probability,
        "main_occupancy_minutes": config.main_occupancy_minutes,
        "outlier_occupancy_minutes": config.outlier_occupancy_minutes,
        "outlier_probability": config.outlier_probability,
    }
    if include_service_events:
        values.update({
            "meal_duration_minutes": config.meal_duration_minutes,
            "seating_to_meal_start_delay_minutes": (
                config.seating_to_meal_start_delay_minutes
            ),
            "cleaning_duration_minutes": config.cleaning_duration_minutes,
            "post_meal_cleaning_delay_minutes": config.post_meal_cleaning_delay_minutes,
        })
    return values


def _build_parameter_records(
    effective_values: dict,
    defaulted_parameters: set[str],
    configured_parameters: dict | None,
    group_size_probabilities: tuple[tuple[int, float], ...] | None,
    unknown_parameter_records: dict | None = None,
    unused_parameters: set[str] | None = None,
) -> tuple[dict, dict]:
    configured_parameters = configured_parameters or {}
    unused_parameters = unused_parameters or set()
    records = {}
    unknown_records = dict(unknown_parameter_records or {})
    for name, value in effective_values.items():
        configured = configured_parameters.get(name)
        if configured and configured["provenance"] == "unknown":
            unknown_records[name] = configured
            configured = None
        if configured is not None:
            records[name] = _parameter_record(
                name,
                value,
                configured["source"],
                configured["provenance"],
                configured["note"],
                configured=configured.get("configured", True),
                used_in_simulation=(
                    configured["used_in_simulation"] and name not in unused_parameters
                ),
            )
            if configured.get("unit") is not None:
                records[name]["unit"] = configured["unit"]
            continue

        used_in_simulation = not (
            group_size_probabilities is not None
            and name in {
                "legacy_group_size_max",
                "legacy_group_size_mean",
                "legacy_group_size_std",
            }
        ) and name not in unused_parameters
        if name in defaulted_parameters:
            if name in {"weekday_arrival_profile", "weekend_arrival_profile"}:
                provenance = (
                    "scenario_assumption" if value == "scenario" else "legacy_assumption"
                )
                note = (
                    "Profile inferred from explicitly supplied scenario weights; not PIC data."
                    if value == "scenario"
                    else "Legacy synthetic profile retained as the comparison baseline."
                )
                source = (
                    "inferred_from_weights"
                    if value == "scenario"
                    else "application_default"
                )
            else:
                provenance, note = _DEFAULT_PARAMETER_PROVENANCE[name]
                source = "application_default"
            is_configured = False
        else:
            if name in {"weekday_arrival_profile", "weekend_arrival_profile"}:
                provenance = (
                    "scenario_assumption" if value == "scenario" else "legacy_assumption"
                )
                note = (
                    "Explicit scenario profile selection; profile weights are experimental, not PIC data."
                    if value == "scenario"
                    else "Explicit selection of the legacy synthetic comparison baseline."
                )
            else:
                provenance = "scenario_assumption"
                note = "Explicit Python API value; no PIC provenance was supplied."
            source = "python_api"
            is_configured = True
        records[name] = _parameter_record(
            name,
            value,
            source,
            provenance,
            note,
            configured=is_configured,
            used_in_simulation=used_in_simulation,
        )
    return records, unknown_records


def _run_configuration_metadata(
    parameter_records: dict,
    unknown_parameter_records: dict | None = None,
    service_events_active: bool = False,
) -> dict:
    records = parameter_records
    unknown_parameters = {
        name: {
            **entry,
            "status": "unknown",
            "used_in_simulation": False,
        }
        for name, entry in (unknown_parameter_records or {}).items()
    }
    sources = sorted({entry["source"] for entry in records.values()})
    unmodeled_parameters = {
        "joined_table_layout": {
            "status": "unknown",
            "used_in_simulation": False,
            "note": "Joined-table layout and combination rules are unknown.",
        },
        "reschedule": {
            "status": "unknown",
            "used_in_simulation": False,
            "note": "Rescheduling is not modeled.",
        },
        "cancellation": {
            "status": "unknown",
            "used_in_simulation": False,
            "note": "Cancellation is not modeled.",
        },
        "food_preparation": {
            "status": "unknown",
            "used_in_simulation": False,
            "note": "Preparation-time measurement boundaries are unknown.",
        },
        "staggered_serving": {
            "status": "unknown",
            "used_in_simulation": False,
            "note": "Staggered serving is not modeled.",
        },
        "holiday_uplift": {
            "status": "unknown",
            "used_in_simulation": False,
            "note": "Holiday uplift is unknown and is not applied.",
        },
    }
    if not service_events_active:
        unmodeled_parameters.update({
            "meal_duration": {
                "status": "unknown",
                "used_in_simulation": False,
                "note": "Meal duration is not active in the selected schema.",
            },
            "cleaning_duration": {
                "status": "unknown",
                "used_in_simulation": False,
                "note": "Cleaning duration is not active in the selected schema.",
            },
        })
    return {
        "format_version": 1,
        "source": sources[0] if len(sources) == 1 else "mixed",
        "sources": sources,
        "parameters": records,
        "unknown_parameters_not_used": {**unknown_parameters, **unmodeled_parameters},
    }


def _arrival_profile_source(record: dict) -> str:
    if record["source"] == "application_default":
        return "legacy synthetic default; not PIC-provided"
    return (
        f"{record['source']} value; provenance {record['provenance']}; "
        "numeric arrival weights were not provided by PIC"
    )


def _normalized_arrival_weights(weights: Sequence[float], peakiness: float) -> np.ndarray:
    profile_weights = np.asarray(weights, dtype=float)
    if (
        profile_weights.ndim != 1
        or not profile_weights.size
        or not np.isfinite(profile_weights).all()
        or (profile_weights < 0).any()
        or not _is_finite_number(peakiness)
        or peakiness <= 0
    ):
        raise ValueError("bobot kedatangan dan arrival_peakiness harus finite dan valid")
    positive_weights = profile_weights > 0
    if not positive_weights.any():
        raise ValueError("bobot kedatangan harus memiliki setidaknya satu nilai positif")
    log_weights = np.full(profile_weights.shape, -np.inf, dtype=float)
    log_weights[positive_weights] = np.log(profile_weights[positive_weights])
    with np.errstate(over="ignore", under="ignore", invalid="raise"):
        scaled_log_weights = (log_weights - np.max(log_weights)) * peakiness
        normalized_weights = np.exp(scaled_log_weights)
    weight_total = normalized_weights.sum()
    if (
        not np.isfinite(normalized_weights).all()
        or not np.isfinite(weight_total)
        or weight_total <= 0
    ):
        raise ValueError("normalisasi bobot kedatangan menghasilkan nilai tidak valid")
    normalized_weights /= weight_total
    if not np.isfinite(normalized_weights).all():
        raise ValueError("normalisasi bobot kedatangan menghasilkan nilai tidak finite")
    return normalized_weights


def _occupancy_duration_source(
    main_minutes: tuple[int, int],
    outlier_minutes: tuple[int, int],
    parameter_records: dict,
) -> str:
    is_legacy_default = (
        main_minutes == DEFAULT_SIMULATION_CONFIG.main_occupancy_minutes
        and outlier_minutes == DEFAULT_SIMULATION_CONFIG.outlier_occupancy_minutes
        and parameter_records["main_occupancy_minutes"]["source"] == "application_default"
        and parameter_records["outlier_occupancy_minutes"]["source"] == "application_default"
    )
    if is_legacy_default:
        description = "Legacy default ranges currently used: main 30-60 and outlier 61-90 minutes"
    else:
        description = (
            f"Effective run ranges: main {main_minutes[0]}-{main_minutes[1]} and "
            f"outlier {outlier_minutes[0]}-{outlier_minutes[1]} minutes"
        )
    return (
        f"{description}; not actual PIC meal duration, and cleaning is not modeled separately"
    )


def day_type(dt: pd.Timestamp) -> str:
    return "weekend" if dt.dayofweek >= 5 else "weekday"


def _load_holiday_calendar() -> dict[str, dict[str, str]]:
    calendar = json.loads(SHARED_HOLIDAY_CALENDAR_PATH.read_text(encoding="utf-8"))
    return {entry["date"]: entry for entry in calendar["dates"]}


def aggregate_daily_visitors(
    visits: pd.DataFrame,
    simulation_dates: Sequence[str],
    holiday_dates: Sequence[str] = (),
) -> pd.DataFrame:
    required = {"visit_id", "visit_date", "group_size", "attendance_status"}
    missing = required.difference(visits.columns)
    if missing:
        raise ValueError(f"kolom visits wajib tidak tersedia: {sorted(missing)}")
    if visits["visit_id"].duplicated().any():
        raise ValueError("visit_id harus unik untuk agregasi pengunjung harian")
    visits = visits.reset_index(drop=True)
    if not visits["attendance_status"].isin({"attended", "no_show"}).all():
        raise ValueError("status kehadiran harus attended atau no_show")

    group_sizes = pd.to_numeric(visits["group_size"], errors="raise")
    if (
        group_sizes.isna().any()
        or (group_sizes <= 0).any()
        or (group_sizes % 1 != 0).any()
    ):
        raise ValueError("group_size harus berupa bilangan bulat positif")

    dates = []
    for value in simulation_dates:
        date = pd.Timestamp(value)
        if date.tzinfo is not None:
            date = date.tz_convert("Asia/Jakarta")
        dates.append(date.strftime("%Y-%m-%d"))
    if len(dates) != len(set(dates)):
        raise ValueError("tanggal simulasi harus unik")
    if not set(visits["visit_date"].astype(str)).issubset(dates):
        raise ValueError("visit_date harus termasuk dalam periode simulasi")

    attended = visits.loc[
        visits["attendance_status"].eq("attended"),
        ["visit_id", "visit_date"],
    ].copy()
    attended["group_size"] = group_sizes.loc[attended.index]
    totals = (
        attended.groupby("visit_date")
        .agg(
            total_groups=("visit_id", "size"),
            total_visitors=("group_size", "sum"),
        )
        .reset_index()
        .rename(columns={"visit_date": "date"})
    )

    daily = pd.DataFrame({"date": dates})
    date_values = pd.to_datetime(daily["date"], format="%Y-%m-%d")
    daily["day_of_week"] = date_values.dt.dayofweek
    daily["is_weekend"] = daily["day_of_week"].ge(5)
    daily["is_national_holiday"] = daily["date"].isin(set(holiday_dates))
    daily = daily.merge(totals, on="date", how="left", validate="one_to_one")
    daily[["total_groups", "total_visitors"]] = (
        daily[["total_groups", "total_visitors"]].fillna(0).astype("int64")
    )
    return daily[
        [
            "date",
            "day_of_week",
            "is_weekend",
            "is_national_holiday",
            "total_groups",
            "total_visitors",
        ]
    ]


def is_arrival_allowed(at: pd.Timestamp) -> bool:
    timestamp = pd.Timestamp(at)
    if timestamp.tzinfo is not None:
        timestamp = timestamp.tz_convert("Asia/Jakarta")
    minute_of_day = timestamp.hour * 60 + timestamp.minute
    return OPEN_MINUTE <= minute_of_day < CLOSE_MINUTE


def _group_size(rng: np.random.Generator, config: SimulationConfig) -> int:
    if config.group_size_probabilities is not None:
        sizes, probabilities = zip(*config.group_size_probabilities)
        return int(rng.choice(sizes, p=probabilities))
    return int(np.clip(
        round(rng.normal(config.legacy_group_size_mean, config.legacy_group_size_std)),
        1,
        config.legacy_group_size_max,
    ))


def _allocation_candidates(size: int, config: SimulationConfig) -> list[AllocationCandidate]:
    candidates = [
        AllocationCandidate(
            configuration_id=f"single:{table_id}",
            arrangement_type="single_table",
            table_ids=(table_id,),
            effective_capacity=capacity,
            guest_counts_by_table=(size,),
        )
        for table_id, capacity in TABLES
        if size <= capacity
    ]
    for configuration in config.allocation_configurations:
        if size > configuration.effective_capacity:
            continue
        if configuration.arrangement_type == "joined_tables":
            candidates.append(
                AllocationCandidate(
                    configuration_id=configuration.configuration_id,
                    arrangement_type=configuration.arrangement_type,
                    table_ids=tuple(configuration.table_ids),
                    effective_capacity=configuration.effective_capacity,
                    guest_counts_by_table=None,
                )
            )
            continue
        guest_counts = next(
            (
                counts
                for group_size, counts in configuration.guest_counts_by_group_size
                if group_size == size
            ),
            None,
        )
        if guest_counts is not None:
            candidates.append(
                AllocationCandidate(
                    configuration_id=configuration.configuration_id,
                    arrangement_type=configuration.arrangement_type,
                    table_ids=tuple(configuration.table_ids),
                    effective_capacity=configuration.effective_capacity,
                    guest_counts_by_table=tuple(guest_counts),
                )
            )
    return sorted(
        candidates,
        key=lambda candidate: (
            candidate.effective_capacity,
            len(candidate.table_ids),
            candidate.configuration_id,
        ),
    )


def _oldest_eligible_index(
    waiting: Sequence[dict],
    has_available_allocation: Callable[[int], bool],
) -> int | None:
    return next(
        (
            index
            for index, group in enumerate(waiting)
            if has_available_allocation(group["size"])
        ),
        None,
    )


def _reserve_allocation(
    allocation: AllocationCandidate,
    allocation_id: str,
    available_at: pd.Timestamp,
    busy_until: dict[str, pd.Timestamp | None],
    busy_allocation_id: dict[str, str | None],
    active_allocation_tables: dict[str, tuple[str, ...]],
) -> bool:
    if allocation_id in active_allocation_tables or any(
        table_id not in busy_until
        or busy_until[table_id] is not None
        or busy_allocation_id[table_id] is not None
        for table_id in allocation.table_ids
    ):
        return False
    for table_id in allocation.table_ids:
        busy_until[table_id] = available_at
        busy_allocation_id[table_id] = allocation_id
    active_allocation_tables[allocation_id] = allocation.table_ids
    return True


def _release_allocation(
    allocation_id: str,
    busy_until: dict[str, pd.Timestamp | None],
    busy_allocation_id: dict[str, str | None],
    active_allocation_tables: dict[str, tuple[str, ...]],
) -> bool:
    table_ids = active_allocation_tables.get(allocation_id)
    if not table_ids or any(
        table_id not in busy_until
        or busy_allocation_id[table_id] != allocation_id
        or busy_until[table_id] is None
        for table_id in table_ids
    ):
        return False
    for table_id in table_ids:
        busy_until[table_id] = None
        busy_allocation_id[table_id] = None
    del active_allocation_tables[allocation_id]
    return True


def _unseated_serviceability(size: int, config: SimulationConfig) -> str:
    return "right_censored" if _allocation_candidates(size, config) else "incompatible"


def _expected_group_size(config: SimulationConfig) -> float:
    if config.group_size_probabilities is not None:
        return sum(size * probability for size, probability in config.group_size_probabilities)

    distribution = NormalDist(config.legacy_group_size_mean, config.legacy_group_size_std)
    expected_size = 0.0
    for size in range(1, config.legacy_group_size_max + 1):
        lower = float("-inf") if size == 1 else size - 0.5
        upper = float("inf") if size == config.legacy_group_size_max else size + 0.5
        probability = distribution.cdf(upper) - distribution.cdf(lower)
        expected_size += size * probability
    return expected_size


def _is_no_show(visit_type: str, probability: float, draw: float) -> bool:
    if visit_type not in {"booking", "walk_in"}:
        raise ValueError("jenis kunjungan harus booking atau walk_in")
    return visit_type == "booking" and draw < probability


def _parse_group_size_probability(value: str) -> tuple[int, float]:
    try:
        size_text, probability_text = value.split(":", 1)
        return int(size_text), float(probability_text)
    except ValueError as exc:
        raise argparse.ArgumentTypeError(
            "probabilitas ukuran grup harus berformat SIZE:PROBABILITY"
        ) from exc


def generate(
    days: int,
    seed: int,
    output: Path,
    weekday_visitors: int | None = None,
    weekend_visitors: int | None = None,
    demand_multiplier: float | None = None,
    arrival_peakiness: float | None = None,
    config: SimulationConfig | None = None,
    holiday_dates: Sequence[str] | None = None,
    configuration_provenance: dict | None = None,
    unknown_parameter_records: dict | None = None,
    schema_version: int = 2,
) -> dict:
    defaulted_parameters = set()
    if weekday_visitors is None:
        weekday_visitors = 300
        defaulted_parameters.add("weekday_visitors")
    if weekend_visitors is None:
        weekend_visitors = 700
        defaulted_parameters.add("weekend_visitors")
    if demand_multiplier is None:
        demand_multiplier = 1.0
        defaulted_parameters.add("demand_multiplier")
    if arrival_peakiness is None:
        arrival_peakiness = 1.0
        defaulted_parameters.add("arrival_peakiness")
    if config is None:
        config = DEFAULT_SIMULATION_CONFIG
        defaulted_parameters.update(
            name for name in _CONFIG_PARAMETER_NAMES
            if name in _PARAMETER_UNITS and name not in {
                "seed",
                "weekday_visitors",
                "weekend_visitors",
                "demand_multiplier",
                "arrival_peakiness",
            }
        )
    elif configuration_provenance and any(
        entry.get("source") == "configuration_file"
        for entry in configuration_provenance.values()
        if isinstance(entry, dict)
    ):
        defaulted_parameters.update(
            name for name in _CONFIG_PARAMETER_NAMES
            if name in _PARAMETER_UNITS
            and (
                name not in configuration_provenance
                or configuration_provenance[name]["provenance"] == "unknown"
            )
            and name not in {
                "seed",
                "weekday_visitors",
                "weekend_visitors",
                "demand_multiplier",
                "arrival_peakiness",
            }
        )

    if not isinstance(days, int) or isinstance(days, bool) or days < 1:
        raise ValueError("days harus minimal 1")
    if (
        not isinstance(seed, int)
        or isinstance(seed, bool)
        or seed < 0
    ):
        raise ValueError("seed harus berupa bilangan bulat non-negatif")
    if (
        not isinstance(weekday_visitors, int)
        or isinstance(weekday_visitors, bool)
        or not isinstance(weekend_visitors, int)
        or isinstance(weekend_visitors, bool)
        or weekday_visitors < 0
        or weekend_visitors < 0
    ):
        raise ValueError("target pengunjung tidak boleh negatif")
    if not _is_finite_number(demand_multiplier) or demand_multiplier <= 0:
        raise ValueError("demand_multiplier harus finite dan lebih besar dari 0")
    if not _is_finite_number(arrival_peakiness) or arrival_peakiness <= 0:
        raise ValueError("arrival_peakiness harus finite dan lebih besar dari 0")
    if not isinstance(config, SimulationConfig):
        raise ValueError("config harus berupa SimulationConfig yang valid")
    if (
        not isinstance(schema_version, int)
        or isinstance(schema_version, bool)
        or schema_version not in {2, 3, 4}
    ):
        raise ValueError("schema_version harus bernilai 2, 3, atau 4")
    if schema_version == 2 and config.allocation_configurations:
        raise ValueError(
            "alokasi multi-meja memerlukan schema_version=3; schema v2 hanya mendukung satu meja per grup"
        )
    service_values = (
        config.meal_duration_minutes,
        config.seating_to_meal_start_delay_minutes,
        config.cleaning_duration_minutes,
        config.post_meal_cleaning_delay_minutes,
    )
    if schema_version == 4 and any(value is None for value in service_values):
        raise ValueError(
            "schema v4 memerlukan meal_duration_minutes, "
            "seating_to_meal_start_delay_minutes, cleaning_duration_minutes, "
            "dan post_meal_cleaning_delay_minutes eksplisit"
        )
    if schema_version != 4 and any(value is not None for value in service_values):
        raise ValueError(
            "parameter service event memerlukan schema_version=4; schema v2/v3 tidak berubah"
        )
    if schema_version == 4 and configuration_provenance is not None:
        for name in (
            "meal_duration_minutes",
            "seating_to_meal_start_delay_minutes",
            "cleaning_duration_minutes",
            "post_meal_cleaning_delay_minutes",
        ):
            record = configuration_provenance.get(name)
            if record is not None and record.get("provenance") != "scenario_assumption":
                raise ValueError(
                    f"{name} harus berprovenance scenario_assumption; "
                    "nilai tetap ini bukan hasil pengukuran PIC"
                )

    holiday_calendar = _load_holiday_calendar() if holiday_dates is None else None
    holiday_values = holiday_calendar if holiday_calendar is not None else holiday_dates
    holiday_date_set = set()
    for value in holiday_values:
        holiday_date = pd.Timestamp(value)
        if holiday_date.strftime("%Y-%m-%d") != value:
            raise ValueError("tanggal libur harus berformat YYYY-MM-DD")
        holiday_date_set.add(value)
    holiday_dates_source = (
        "shared/data/libur-nasional.json"
        if holiday_calendar is not None
        else "Explicitly supplied holiday_dates"
    )
    start = pd.Timestamp("2026-08-01", tz="Asia/Jakarta")
    try:
        latest_arrival = (
            (start + pd.Timedelta(days=days - 1)).normalize()
            + pd.Timedelta(hours=CLOSE_HOUR - 1, minutes=59)
        )
        maximum_occupancy = (
            sum(service_values)
            if schema_version == 4
            else max(
                config.main_occupancy_minutes[1],
                config.outlier_occupancy_minutes[1],
            )
        )
        latest_arrival + pd.Timedelta(minutes=maximum_occupancy)
    except (OverflowError, ValueError) as exc:
        raise ValueError("days atau durasi okupansi melampaui rentang timestamp yang didukung") from exc

    expected_group_size = _expected_group_size(config)
    if not np.isfinite(expected_group_size) or expected_group_size <= 0:
        raise ValueError("rata-rata ukuran grup efektif harus finite dan lebih besar dari 0")
    expected_groups_by_day = []
    total_expected_groups = 0.0
    for day_i in range(days):
        date = start + pd.Timedelta(days=day_i)
        category = day_type(date)
        target_visitors = weekend_visitors if category == "weekend" else weekday_visitors
        booking_proportion = (
            config.weekday_booking_proportion if category == "weekday" else 0.0
        )
        expected_attendance_factor = 1 - booking_proportion * config.no_show_probability
        expected_groups = _expected_group_count(
            target_visitors,
            demand_multiplier,
            expected_group_size,
            expected_attendance_factor,
        )
        if not np.isfinite(expected_groups) or expected_groups < 0:
            raise ValueError("ekspektasi jumlah grup harus finite dan tidak negatif")
        expected_groups_by_day.append(expected_groups)
        total_expected_groups += expected_groups
        if (
            not np.isfinite(total_expected_groups)
            or total_expected_groups > _MAX_EXPECTED_GROUPS_PER_RUN
        ):
            raise ValueError(
                "ekspektasi jumlah grup run melampaui batas teknis "
                f"{_MAX_EXPECTED_GROUPS_PER_RUN:,}; kurangi target/demand atau hari simulasi"
            )

    effective_parameter_values = _effective_parameter_values(
        seed,
        weekday_visitors,
        weekend_visitors,
        demand_multiplier,
        arrival_peakiness,
        config,
        include_service_events=schema_version == 4,
    )
    parameter_records, unknown_parameter_records = _build_parameter_records(
        effective_parameter_values,
        defaulted_parameters,
        configuration_provenance,
        config.group_size_probabilities,
        unknown_parameter_records,
        unused_parameters=(
            {
                "main_occupancy_minutes",
                "outlier_occupancy_minutes",
                "outlier_probability",
            }
            if schema_version == 4
            else set()
        ),
    )

    output.mkdir(parents=True, exist_ok=True)
    existing_outputs = [
        filename
        for filename in _GENERATOR_OUTPUT_FILENAMES
        if (output / filename).exists()
    ]
    if existing_outputs:
        raise FileExistsError(
            "Output simulator sudah ada "
            f"({', '.join(existing_outputs)}); pilih folder output baru."
        )

    rng = np.random.default_rng(seed)
    duration_rng = np.random.default_rng(np.random.SeedSequence([seed, 9173]))
    visits: list[dict] = []
    queues: list[dict] = []
    usages: list[dict] = []
    hourly: list[dict] = []
    visit_no = queue_no = 0
    max_waiting_observed = 0.0
    peak_queue_groups = peak_queue_guests = 0
    daily_peaks: list[dict] = []
    event_regressions = 0
    for day_i in range(days):
        date = start + pd.Timedelta(days=day_i)
        category = day_type(date)
        is_holiday = date.strftime("%Y-%m-%d") in holiday_date_set
        target_visitors = weekend_visitors if category == "weekend" else weekday_visitors
        booking_proportion = config.weekday_booking_proportion if category == "weekday" else 0.0
        expected_groups = expected_groups_by_day[day_i]
        group_count = int(rng.poisson(expected_groups))
        arrivals = []
        profile_weights = _normalized_arrival_weights(
            _arrival_profile_weights(config, category),
            arrival_peakiness,
        )

        for _ in range(group_count):
            half_hour_slot = int(rng.choice(np.arange(18), p=profile_weights))
            hour = OPEN_HOUR + half_hour_slot // 2
            minute = (half_hour_slot % 2) * 30 + int(rng.integers(0, 30))
            arrival = date.normalize() + pd.Timedelta(hours=hour, minutes=minute)
            if not is_arrival_allowed(arrival):
                raise RuntimeError("Generator menghasilkan kedatangan di luar jam operasional")
            size = _group_size(rng, config)
            visit_type = (
                "booking"
                if category == "weekday" and rng.random() < booking_proportion
                else "walk_in"
            )
            no_show = _is_no_show(
                visit_type,
                config.no_show_probability,
                float(rng.random()),
            )
            visit_no += 1
            visit_id = f"V{visit_no:06d}"
            visit = {
                "visit_id": visit_id,
                "visit_date": date.strftime("%Y-%m-%d"),
                "arrival_time": arrival.isoformat(),
                "group_size": size,
                "day_type": category,
                "is_national_holiday": is_holiday,
                "visit_type": visit_type,
                "attendance_status": "no_show" if no_show else "attended",
                "assigned_table_id": None,
                "seating_start_time": None,
                "table_occupancy_duration_minutes": None,
                "table_available_time": None,
                "occupancy_duration_class": None,
            }
            if schema_version in {3, 4}:
                visit.update({
                    "allocation_id": None,
                    "arrangement_type": None,
                    "allocation_configuration_id": None,
                    "effective_capacity": None,
                    "serviceability_status": (
                        "not_attended" if no_show else "waiting_resource"
                    ),
                })
            if schema_version == 4:
                visit.update({
                    "meal_start_time": None,
                    "meal_end_time": None,
                    "meal_duration_minutes": None,
                    "seating_to_meal_start_delay_minutes": None,
                    "cleaning_start_time": None,
                    "cleaning_end_time": None,
                    "cleaning_duration_minutes": None,
                    "post_meal_cleaning_delay_minutes": None,
                    "table_ready_time": None,
                })
            visits.append(visit)
            if not no_show:
                arrivals.append({
                    "arrival": arrival,
                    "visit_id": visit_id,
                    "size": size,
                    "visit": visit,
                    "duration_class_draw": float(duration_rng.random()),
                    "main_duration_minutes": int(duration_rng.integers(
                        config.main_occupancy_minutes[0], config.main_occupancy_minutes[1] + 1
                    )),
                    "outlier_duration_minutes": int(duration_rng.integers(
                        config.outlier_occupancy_minutes[0], config.outlier_occupancy_minutes[1] + 1
                    )),
                })

        arrivals.sort(key=lambda group: (group["arrival"], group["visit_id"]))
        # Event tuple: timestamp, priority (releases before arrivals), insertion order, kind, payload.
        events = []
        sequence = 0
        for group in arrivals:
            heapq.heappush(events, (group["arrival"], 1, sequence, "arrival", group))
            sequence += 1

        table_by_id = {table_id: capacity for table_id, capacity in TABLES}
        busy_until: dict[str, pd.Timestamp | None] = {table_id: None for table_id, _ in TABLES}
        busy_allocation_id: dict[str, str | None] = {
            table_id: None for table_id, _ in TABLES
        }
        active_allocation_tables: dict[str, tuple[str, ...]] = {}
        waiting: list[dict] = []
        state_events: list[tuple[pd.Timestamp, int, int, int]] = []
        seating_events: list[tuple[pd.Timestamp, float]] = []
        arrivals_by_hour = {hour: [] for hour in range(OPEN_HOUR, CLOSE_HOUR)}
        day_peak = {
            "date": date.strftime("%Y-%m-%d"),
            "is_national_holiday": is_holiday,
            "groups": 0,
            "guests": 0,
        }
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

        def available_allocation_for(size: int) -> AllocationCandidate | None:
            return next(
                (
                    candidate
                    for candidate in _allocation_candidates(size, config)
                    if all(busy_until[table_id] is None for table_id in candidate.table_ids)
                ),
                None,
            )

        def seat(
            group: dict,
            allocation: AllocationCandidate,
            at: pd.Timestamp,
            was_waiting: bool,
        ) -> None:
            if schema_version == 4:
                meal_start = at + pd.Timedelta(
                    minutes=config.seating_to_meal_start_delay_minutes
                )
                meal_end = meal_start + pd.Timedelta(
                    minutes=config.meal_duration_minutes
                )
                cleaning_start = meal_end + pd.Timedelta(
                    minutes=config.post_meal_cleaning_delay_minutes
                )
                cleaning_end = cleaning_start + pd.Timedelta(
                    minutes=config.cleaning_duration_minutes
                )
                table_available = cleaning_end
                duration = int(
                    config.seating_to_meal_start_delay_minutes
                    + config.meal_duration_minutes
                    + config.post_meal_cleaning_delay_minutes
                    + config.cleaning_duration_minutes
                )
                duration_class = "service_events"
            else:
                is_outlier = group["duration_class_draw"] < config.outlier_probability
                duration = (
                    group["outlier_duration_minutes"]
                    if is_outlier
                    else group["main_duration_minutes"]
                )
                table_available = at + pd.Timedelta(minutes=duration)
                duration_class = "outlier" if is_outlier else "main"
            wait_minutes = round((at - group["arrival"]).total_seconds() / 60, 2)
            allocation_id = f"A-{group['visit_id']}"
            if not _reserve_allocation(
                allocation,
                allocation_id,
                table_available,
                busy_until,
                busy_allocation_id,
                active_allocation_tables,
            ):
                raise RuntimeError("alokasi resource berubah sebelum reservasi atomik")
            group["visit"].update({
                "assigned_table_id": (
                    allocation.table_ids[0] if len(allocation.table_ids) == 1 else None
                ),
                "seating_start_time": at.isoformat(),
                "table_occupancy_duration_minutes": duration,
                "table_available_time": table_available.isoformat(),
                "occupancy_duration_class": duration_class,
            })
            if schema_version in {3, 4}:
                group["visit"].update({
                    "allocation_id": allocation_id,
                    "arrangement_type": allocation.arrangement_type,
                    "allocation_configuration_id": allocation.configuration_id,
                    "effective_capacity": allocation.effective_capacity,
                    "serviceability_status": "seated",
                })
            if schema_version == 4:
                group["visit"].update({
                    "meal_start_time": meal_start.isoformat(),
                    "meal_end_time": meal_end.isoformat(),
                    "meal_duration_minutes": config.meal_duration_minutes,
                    "seating_to_meal_start_delay_minutes": (
                        config.seating_to_meal_start_delay_minutes
                    ),
                    "cleaning_start_time": cleaning_start.isoformat(),
                    "cleaning_end_time": cleaning_end.isoformat(),
                    "cleaning_duration_minutes": config.cleaning_duration_minutes,
                    "post_meal_cleaning_delay_minutes": (
                        config.post_meal_cleaning_delay_minutes
                    ),
                    "table_ready_time": cleaning_end.isoformat(),
                })
            for index, table_id in enumerate(allocation.table_ids):
                usage = {
                    "table_id": table_id,
                    "visit_id": group["visit_id"],
                    "table_capacity": table_by_id[table_id],
                    "occupancy_start_time": at.isoformat(),
                    "occupancy_end_time": table_available.isoformat(),
                    "occupancy_duration_minutes": duration,
                    "occupancy_duration_class": duration_class,
                    "number_of_guests_seated": group["size"],
                }
                if schema_version in {3, 4}:
                    usage.update({
                        "allocation_id": allocation_id,
                        "arrangement_type": allocation.arrangement_type,
                        "allocation_configuration_id": allocation.configuration_id,
                        "effective_capacity": allocation.effective_capacity,
                        "guests_assigned_to_table": (
                            allocation.guest_counts_by_table[index]
                            if allocation.guest_counts_by_table is not None
                            else None
                        ),
                    })
                usages.append(usage)
            event_sequence[0] += 1
            heapq.heappush(
                events,
                (
                    table_available,
                    0,
                    event_sequence[0],
                    "release",
                    {
                        "allocation_id": allocation_id,
                    },
                ),
            )
            seating_events.append((at, wait_minutes))
            if was_waiting:
                queue_row = group["queue_row"]
                queue_row.update({
                    "seating_timestamp": at.isoformat(),
                    "waiting_time_minutes": wait_minutes,
                    "queue_status": "duduk",
                })
                if schema_version in {3, 4}:
                    queue_row.update({
                        "allocation_id": allocation_id,
                        "serviceability_status": "seated",
                    })
                record_state(at, -1, -group["size"])

        def seat_waiting(at: pd.Timestamp) -> None:
            while True:
                eligible = _oldest_eligible_index(
                    waiting,
                    lambda size: available_allocation_for(size) is not None,
                )
                if eligible is None:
                    return
                group = waiting.pop(eligible)
                allocation = available_allocation_for(group["size"])
                if allocation is None:
                    waiting.insert(eligible, group)
                    return
                seat(group, allocation, at, was_waiting=True)

        while events:
            at, _, _, kind, payload = heapq.heappop(events)
            if last_event_time is not None and at < last_event_time:
                event_regressions += 1
                raise RuntimeError("Event simulator menghasilkan timestamp yang tidak kronologis")
            last_event_time = at
            if kind == "release":
                allocation_id = payload["allocation_id"]
                if not _release_allocation(
                    allocation_id,
                    busy_until,
                    busy_allocation_id,
                    active_allocation_tables,
                ):
                    raise RuntimeError(
                        f"Release atomik gagal untuk allocation_id={allocation_id} "
                        f"pada {at.isoformat()}; simulasi dibatalkan."
                    )
                seat_waiting(at)
                continue

            group = payload
            hour = group["arrival"].hour
            arrivals_by_hour[hour].append(group)
            seat_waiting(at)
            allocation = available_allocation_for(group["size"])
            if allocation is not None:
                seat(group, allocation, at, was_waiting=False)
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
                    "day_type": category,
                    "is_national_holiday": is_holiday,
                    "hour": hour,
                    "group_size": group["size"],
                    "groups_ahead_at_entry": len(waiting),
                    "people_ahead_at_entry": sum(item["size"] for item in waiting),
                    "tables_empty_at_entry": sum(value is None for value in busy_until.values()),
                    "occupied_tables_at_entry": sum(value is not None for value in busy_until.values()),
                }
                if schema_version in {3, 4}:
                    queue_row.update({
                        "allocation_id": None,
                        "serviceability_status": (
                            "waiting_resource"
                            if _allocation_candidates(group["size"], config)
                            else "incompatible"
                        ),
                    })
                group["queue_row"] = queue_row
                queues.append(queue_row)
                waiting.append(group)
                record_state(at, 1, group["size"])
                seat_waiting(at)

        # No synthetic close-time cutoff: the simulator drains all serviceable groups.
        # If a future configuration produces an impossible group size, keep its wait unobserved.
        for group in waiting:
            serviceability = _unseated_serviceability(group["size"], config)
            group["queue_row"]["queue_status"] = "belum_duduk_akhir_simulasi"
            group["queue_row"]["waiting_time_minutes"] = None
            if schema_version in {3, 4}:
                group["queue_row"]["queue_status"] = (
                    "belum_duduk_akhir_simulasi"
                    if serviceability == "right_censored"
                    else "tidak_kompatibel"
                )
                group["visit"]["serviceability_status"] = serviceability
                group["queue_row"]["serviceability_status"] = serviceability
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
                "day_type": category,
                "is_national_holiday": is_holiday,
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

    visit_columns = [
        "visit_id", "visit_date", "arrival_time", "group_size", "day_type", "is_national_holiday",
        "attendance_status", "assigned_table_id", "seating_start_time", "table_occupancy_duration_minutes",
        "table_available_time", "occupancy_duration_class", "visit_type",
    ]
    queue_columns = [
        "queue_id", "visit_id", "visit_date", "queue_number", "queue_entry_timestamp", "seating_timestamp",
        "waiting_time_minutes", "queue_status", "day_type", "is_national_holiday", "hour", "group_size",
        "groups_ahead_at_entry", "people_ahead_at_entry", "tables_empty_at_entry", "occupied_tables_at_entry",
    ]
    usage_columns = [
        "table_id", "visit_id", "table_capacity", "occupancy_start_time", "occupancy_end_time",
        "occupancy_duration_minutes", "occupancy_duration_class", "number_of_guests_seated",
    ]
    if schema_version in {3, 4}:
        visit_columns.extend([
            "allocation_id",
            "arrangement_type",
            "allocation_configuration_id",
            "effective_capacity",
            "serviceability_status",
        ])
        queue_columns.extend(["allocation_id", "serviceability_status"])
        usage_columns = [
            "allocation_id",
            "visit_id",
            "arrangement_type",
            "allocation_configuration_id",
            "table_id",
            "table_capacity",
            "effective_capacity",
            "guests_assigned_to_table",
            "occupancy_start_time",
            "occupancy_end_time",
            "occupancy_duration_minutes",
            "occupancy_duration_class",
        ]
    if schema_version == 4:
        visit_columns.extend([
            "meal_start_time",
            "meal_end_time",
            "meal_duration_minutes",
            "seating_to_meal_start_delay_minutes",
            "cleaning_start_time",
            "cleaning_end_time",
            "cleaning_duration_minutes",
            "post_meal_cleaning_delay_minutes",
            "table_ready_time",
        ])
    hourly_columns = [
        "date", "hour", "day_type", "is_national_holiday", "arriving_groups", "arriving_guests", "groups_seated",
        "average_waiting_time_minutes", "maximum_observed_waiting_time_minutes", "queue_length_start",
        "queue_guests_start", "queue_length_peak", "queue_guests_peak", "queue_length_end", "queue_guests_end",
        "queue_length", "available_tables_start", "occupied_tables_start", "available_tables_end",
        "occupied_tables_end",
    ]
    visit_df = pd.DataFrame(visits, columns=visit_columns)
    queue_df = pd.DataFrame(queues, columns=queue_columns)
    usage_df = pd.DataFrame(usages, columns=usage_columns)
    hourly_df = pd.DataFrame(hourly, columns=hourly_columns)
    simulation_dates = [
        (start + pd.Timedelta(days=day_i)).strftime("%Y-%m-%d")
        for day_i in range(days)
    ]
    daily_visitors = aggregate_daily_visitors(
        visit_df,
        simulation_dates=simulation_dates,
        holiday_dates=sorted(holiday_date_set),
    )

    attended = visit_df[visit_df["attendance_status"] == "attended"]
    occupied_durations = (
        [row["occupancy_duration_minutes"] for row in usages]
        if schema_version == 2
        else [
            row["table_occupancy_duration_minutes"]
            for row in visits
            if row["table_occupancy_duration_minutes"] is not None
        ]
    )
    group_size_distribution = (
        [{"group_size": size, "probability": probability}
         for size, probability in config.group_size_probabilities]
        if config.group_size_probabilities is not None
        else None
    )
    expected_attendance_by_day_type = {
        "weekday": 1 - config.weekday_booking_proportion * config.no_show_probability,
        "weekend": 1.0,
    }
    expected_groups_by_day_type = {
        "weekday": (
            weekday_visitors * demand_multiplier
            / (expected_group_size * expected_attendance_by_day_type["weekday"])
        ),
        "weekend": (
            weekend_visitors * demand_multiplier
            / (expected_group_size * expected_attendance_by_day_type["weekend"])
        ),
    }
    configured_no_show = parameter_records["no_show_probability"]
    if configured_no_show["source"] == "application_default":
        booking_no_show_source = (
            "Default 5% is the temporary PIC estimate for bookings; not a historical rate"
            if configured_no_show["provenance"] == "PIC_estimate"
            else "Default no-show parameter; applies only to bookings."
        )
    elif configured_no_show["source"] == "configuration_file":
        booking_no_show_source = (
            "Configured parameter; provenance "
            f"{configured_no_show['provenance']}; see run_configuration"
        )
    else:
        booking_no_show_source = (
            f"{configured_no_show['source']} scenario parameter; "
            f"provenance {configured_no_show['provenance']}; not a PIC statistical rate"
        )
    visitor_targets_match_pic_defaults = (
        weekday_visitors == 300 and weekend_visitors == 700
    )
    configured_target_records = [
        parameter_records[name]
        for name in ("weekday_visitors", "weekend_visitors")
    ]
    if all(
        entry["provenance"] == "PIC_estimate" for entry in configured_target_records
    ) and all(entry["source"] == "application_default" for entry in configured_target_records):
        visitor_target_source = (
            "PIC default estimates (300 weekday, 700 weekend); not historical measurements"
        )
    elif visitor_targets_match_pic_defaults and any(
        entry["provenance"] != "PIC_estimate" for entry in configured_target_records
    ):
        visitor_target_source = (
            "Targets numerically match PIC estimates, but run provenance is not inferred from value; "
            "see run_configuration"
        )
    elif any(entry["source"] == "configuration_file" for entry in configured_target_records):
        visitor_target_source = (
            "Configured run targets; per-parameter provenance is recorded in run_configuration"
        )
    else:
        visitor_target_source = (
            "PIC default estimates (300 weekday, 700 weekend); not historical measurements"
            if visitor_targets_match_pic_defaults
            else "Caller-supplied scenario targets; not PIC estimates"
        )
    weekday_daily_visitors = (
        attended[attended.day_type == "weekday"].groupby("visit_date").group_size.sum()
    )
    weekend_daily_visitors = (
        attended[attended.day_type == "weekend"].groupby("visit_date").group_size.sum()
    )
    stats = {
        "synthetic_data": True,
        "simulation_schema_version": schema_version,
        "run_configuration": _run_configuration_metadata(
            parameter_records,
            unknown_parameter_records,
            service_events_active=schema_version == 4,
        ),
        "pic_operational_reference": {
            "provenance_note": (
                "Descriptive PIC/interview information only; estimates are not historical "
                "measurements and these values do not configure simulation behavior"
            ),
            "operating_hours": {
                "open": "09:00",
                "close": "18:00",
                "arrival_interval": "[09:00, 18:00)",
                "pre_close_arrivals_served_after_close": True,
            },
            "visitor_estimates": {
                "weekday": 300,
                "weekend": 700,
                "source": "PIC estimates; not historical measurements",
            },
            "busy_periods": {
                "weekday": PIC_BUSY_WINDOW_DESCRIPTIONS["weekday"],
                "weekend": PIC_BUSY_WINDOW_DESCRIPTIONS["weekend"],
                "pic_arrival_weights_available": False,
            },
            "group_size_estimate": {
                "people_range": [15, 30],
                "distribution": "unknown",
            },
            "service_time_estimates": {
                "meal_minutes": [20, 30],
                "table_cleaning_minutes": [2, 10],
                "order_preparation_minutes": {
                    "quiet": [5, 7],
                    "busy": [10, 15],
                    "measurement_definition": "unknown",
                },
                "source": "PIC estimates; not calibrated simulator parameters",
            },
            "table_inventory": {
                "table_count": 27,
                "seat_count": 120,
                "source": "previous interview; aggregate information",
                "joining_configuration": "unknown",
            },
            "reservation_policy": {
                "availability": "weekdays only",
                "source": "PIC information",
            },
            "no_show_estimate": {
                "probability": 0.05,
                "source": "PIC estimate; not statistically measured",
                "applies_to": "booking only",
            },
            "national_holidays": {
                "open": True,
                "typically_busier": True,
                "uplift": "unknown",
                "applied_automatically": False,
            },
        },
        "seed": seed,
        "days": days,
        "simulation_start_date": start.strftime("%Y-%m-%d"),
        "simulation_timezone": "Asia/Jakarta",
        "weekday_visitors_target": weekday_visitors,
        "weekend_visitors_target": weekend_visitors,
        "visitor_target_source": visitor_target_source,
        "visitor_targets_match_pic_defaults": visitor_targets_match_pic_defaults,
        "visitor_target_semantics": "expected_attended_visitors",
        "expected_group_size": round(expected_group_size, 6),
        "expected_attendance_factor": expected_attendance_by_day_type,
        "expected_groups_per_day": {
            day: round(count, 6) for day, count in expected_groups_by_day_type.items()
        },
        "booking_configuration": {
            "weekday_booking_proportion": config.weekday_booking_proportion,
            "weekend_booking_proportion": 0.0,
            "booking_no_show_probability": config.no_show_probability,
            "weekday_booking_proportion_source": (
                "synthetic scenario parameter; not supplied by PIC"
            ),
            "booking_no_show_probability_source": booking_no_show_source,
        },
        "national_holiday_dates": sorted(holiday_date_set),
        "daily_visitors_dataset": {
            "file": "daily_visitors.csv",
            "target": "total_visitors",
            "target_semantics": "expected_attended_visitors; daily realized totals vary",
            "target_definition": (
                "Sum group_size for visits.csv rows with attendance_status == 'attended'"
            ),
            "aggregation_source": "visits.csv; not table_usage.csv or seated sessions",
            "includes_attended_unseated_groups": True,
            "excludes_no_shows": True,
            "date_source_timezone": "visit_date in Asia/Jakarta simulation time",
            "day_of_week_encoding": "Monday=0 through Sunday=6",
            "group_size_configuration": {
                "sampling": (
                    "explicit caller-supplied probabilities"
                    if group_size_distribution is not None
                    else "legacy clipped normal assumption"
                ),
                "probabilities": group_size_distribution,
                "legacy_parameters": (
                    None
                    if group_size_distribution is not None
                    else {
                        "mean": config.legacy_group_size_mean,
                        "standard_deviation": config.legacy_group_size_std,
                        "maximum": config.legacy_group_size_max,
                    }
                ),
                "calibrated_to_pic": False,
            },
            "holiday_uplift_applied": False,
            "synthetic_data": True,
            "seed": seed,
            "uncalibrated_assumptions": [
                "group-size probabilities are not measured PIC frequencies",
                "weekday booking proportion is a caller-selected scenario; PIC value is unknown",
                "large-group frequency is not supplied by PIC",
                "arrival weights are synthetic and are not calibrated to PIC busy windows",
            ],
        },
        "demand_multiplier": demand_multiplier,
        "arrival_peakiness": arrival_peakiness,
        "group_size_sampling": (
            "explicit probabilities" if group_size_distribution is not None
            else "legacy clipped normal assumption"
        ),
        "group_size_distribution": group_size_distribution,
        "group_size_max": (
            max(size for size, _ in config.group_size_probabilities)
            if config.group_size_probabilities is not None
            else config.legacy_group_size_max
        ),
        "table_occupancy_duration_config": {
            "main_minutes": list(config.main_occupancy_minutes),
            "outlier_minutes": list(config.outlier_occupancy_minutes),
            "outlier_probability": config.outlier_probability,
            "sensitivity_outlier_probabilities": list(config.sensitivity_outlier_probabilities),
            "within_range_sampling": "uniform discrete integer minutes",
            "used_in_simulation": schema_version != 4,
        },
        "service_event_model": {
            "status": "active_scenario" if schema_version == 4 else "unresolved_not_applied",
            "active": schema_version == 4,
            "meal_start_definition": (
                "seating_start_time plus explicit scenario delay"
                if schema_version == 4
                else "unresolved"
            ),
            "meal_duration_minutes": config.meal_duration_minutes,
            "meal_duration_pic_estimate_minutes": [20, 30],
            "seating_to_meal_start_delay_minutes": (
                config.seating_to_meal_start_delay_minutes
            ),
            "cleaning_duration_minutes": config.cleaning_duration_minutes,
            "cleaning_duration_pic_estimate_minutes": [2, 10],
            "post_meal_cleaning_delay_minutes": config.post_meal_cleaning_delay_minutes,
            "cleaning_start_definition": (
                "meal_end_time plus explicit scenario delay; no PIC timing estimate is available"
                if schema_version == 4
                else "unresolved"
            ),
            "table_ready_definition": (
                "cleaning_end_time" if schema_version == 4 else "unresolved"
            ),
            "duration_provenance": (
                "scenario_assumption selected within PIC-estimated ranges; fixed per visit, "
                "not historical measurements or sampled distributions"
                if schema_version == 4
                else "PIC estimates are metadata only; not active"
            ),
            "food_preparation": {
                "status": "unresolved",
                "active": False,
                "pic_estimate_minutes": {
                    "quiet": [5, 7],
                    "busy": [10, 15],
                },
                "measurement_boundaries": "unknown",
                "timestamps_generated": False,
            },
        },
        "dataset_size": len(visit_df),
        "queue_entries": len(queues),
        "queue_groups_completed": sum(row["queue_status"] == "duduk" for row in queues),
        "queue_groups_incomplete": sum(row["waiting_time_minutes"] is None for row in queues),
        "daily_visitors_rows": len(daily_visitors),
        "average_group_size": round(float(attended["group_size"].mean()), 3) if len(attended) else 0,
        "weekday_visitors_per_day": round(float(weekday_daily_visitors.mean()), 3) if len(weekday_daily_visitors) else 0,
        "weekend_visitors_per_day": round(float(weekend_daily_visitors.mean()), 3) if len(weekend_daily_visitors) else 0,
        "synthetic_no_show_rate": round(float((visit_df.attendance_status == "no_show").mean()), 4),
        "synthetic_booking_no_show_rate": (
            round(
                float(
                    (
                        visit_df.visit_type.eq("booking")
                        & visit_df.attendance_status.eq("no_show")
                    ).sum()
                    / visit_df.visit_type.eq("booking").sum()
                ),
                4,
            )
            if visit_df.visit_type.eq("booking").any()
            else None
        ),
        "no_show_probability_config": config.no_show_probability,
        "maximum_waiting_time_minutes": max_waiting_observed,
        "peak_queue_groups": peak_queue_groups,
        "peak_queue_guests": peak_queue_guests,
        "peak_queue_target_groups": 150,
        "peak_queue_daily_max_groups": max((row["groups"] for row in daily_peaks), default=0),
        "event_timestamp_regressions": event_regressions,
        "table_occupancy_duration_observed": {
            "min": int(min(occupied_durations)) if occupied_durations else 0,
            "max": int(max(occupied_durations)) if occupied_durations else 0,
            "average": round(float(np.mean(occupied_durations)), 3) if occupied_durations else 0,
        },
        "assumptions": {
            "operating_hours": "09:00-18:00; arrivals occur in [09:00, 18:00)",
            "pre_close_arrivals_served_after_close": True,
            "weekday_busy_window": (
                f"PIC-reported descriptive period {PIC_BUSY_WINDOW_DESCRIPTIONS['weekday']}; "
                "not arrival-frequency weights"
            ),
            "weekend_busy_window": (
                f"PIC-reported descriptive pattern: "
                f"{PIC_BUSY_WINDOW_DESCRIPTIONS['weekend']}; not arrival-frequency weights"
            ),
            "arrival_distribution_source": (
                "Numeric weights are synthetic profile inputs, not PIC-provided; the legacy profile "
                "is retained for comparison and scenario profiles require explicit weights"
            ),
            "arrival_profile_selection": {
                "weekday": _selected_arrival_profile(config, "weekday"),
                "weekend": _selected_arrival_profile(config, "weekend"),
            },
            "arrival_profile_weight_sources": {
                "weekday": _arrival_profile_source(
                    parameter_records["weekday_arrival_weights"]
                ),
                "weekend": _arrival_profile_source(
                    parameter_records["weekend_arrival_weights"]
                ),
            },
            "arrival_profile_weights": {
                "weekday": list(_arrival_profile_weights(config, "weekday")),
                "weekend": list(_arrival_profile_weights(config, "weekend")),
            },
            "holiday_dates_source": holiday_dates_source,
            "visitor_target_semantics": (
                "300/700 are expected attended visitors per day type; daily realized counts vary"
            ),
            "booking_proportion": (
                f"{config.weekday_booking_proportion} weekday scenario proportion; "
                "not supplied by PIC; weekends are walk-in only"
            ),
            "queue_policy": (
                "Oldest eligible group first; choose the smallest compatible allocation"
                if schema_version in {3, 4}
                else "Oldest eligible group first; choose the smallest table that fits"
            ),
            "single_table_group_limit": (
                config.legacy_group_size_max if group_size_distribution is None else 6
            ),
            "group_size_sampling_source": (
                "Explicit caller-supplied probabilities"
                if group_size_distribution is not None
                else "Legacy simulator assumption; not a measured PIC distribution"
            ),
            "table_occupancy_definition": (
                (
                    "Table occupancy starts at seating_start_time; meal_start_time = "
                    "seating_start_time + seating_to_meal_start_delay_minutes "
                    f"({config.seating_to_meal_start_delay_minutes} minutes); "
                    "occupancy ends after cleaning at table_ready_time=cleaning_end_time"
                )
                if schema_version == 4
                else (
                    "Simulator releases the table at table_available_time; meal completion, customer "
                    "departure and cleaning are not separately observed or modeled"
                )
            ),
            "occupancy_duration_source": (
                (
                    "Fixed scenario values for meal, post-meal cleaning delay, and cleaning; "
                    "selected meal/cleaning durations are not measured PIC distributions"
                )
                if schema_version == 4
                else _occupancy_duration_source(
                    config.main_occupancy_minutes,
                    config.outlier_occupancy_minutes,
                    parameter_records,
                )
            ),
            "no_show_probability": config.no_show_probability,
            "no_show_source": booking_no_show_source,
            "table_joining": (
                "Multi-table arrangements use only explicit run configurations; no automatic combinations "
                "or operational defaults are provided"
                if schema_version in {3, 4}
                else "Disabled; prior interview mentions 9-10 tables seating 50-70 guests, but layout and "
                "combination rules are unknown"
            ),
            "wait_cap": None,
        },
    }
    if schema_version in {3, 4}:
        allocation_provenance = (configuration_provenance or {}).get(
            "allocation_configurations"
        )
        stats["allocation_configuration_catalog"] = _json_parameter_value(
            "allocation_configurations",
            config.allocation_configurations,
        )
        stats["allocation_configuration_provenance"] = allocation_provenance or {
            "source": "python_api" if config.allocation_configurations else "application_default",
            "provenance": (
                "scenario_assumption"
                if config.allocation_configurations
                else "legacy_assumption"
            ),
            "note": (
                "Explicit configuration supplied by the caller."
                if config.allocation_configurations
                else "No multi-table configuration is enabled."
            ),
        }
    _publish_outputs_atomically(
        output,
        {
            "visits.csv": visit_df,
            "queue.csv": queue_df,
            "table_usage.csv": usage_df,
            "hourly_summary.csv": hourly_df,
            "daily_visitors.csv": daily_visitors,
        },
        {
            "calibration.json": stats,
            "daily_peaks.json": daily_peaks,
        },
    )
    return stats


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--days", type=int, default=120)
    parser.add_argument("--schema-version", type=int, choices=(2, 3, 4), default=2)
    parser.add_argument("--seed", type=int)
    parser.add_argument("--config-file", type=Path, help="JSON konfigurasi run dengan provenance")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "data" / "sintetis")
    parser.add_argument("--weekday-visitors", type=int)
    parser.add_argument("--weekend-visitors", type=int)
    parser.add_argument("--demand-multiplier", type=float)
    parser.add_argument("--arrival-peakiness", type=float,
                        help="Positive power applied to hourly weights; >1 concentrates arrivals")
    parser.add_argument("--group-size-max", type=int)
    parser.add_argument(
        "--group-size-probability",
        action="append",
        type=_parse_group_size_probability,
        metavar="SIZE:PROBABILITY",
        help=(
            "Explicit group-size scenario probability; repeat for each size. "
            "Values must sum to 1; probabilities are scenario assumptions, not PIC frequencies"
        ),
    )
    parser.add_argument(
        "--weekday-booking-proportion",
        type=float,
        help="Synthetic weekday booking share; PIC proportion is unknown",
    )
    parser.add_argument(
        "--main-occupancy-minutes",
        type=int,
        nargs=2,
        metavar=("MIN", "MAX"),
    )
    parser.add_argument(
        "--outlier-occupancy-minutes",
        type=int,
        nargs=2,
        metavar=("MIN", "MAX"),
    )
    parser.add_argument(
        "--outlier-proportion",
        type=float,
        help="Proporsi durasi okupansi outlier; konfigurasi skenario, bukan estimasi PIC",
    )
    parser.add_argument(
        "--no-show-proportion",
        type=float,
        help=(
            "Booking no-show proportion; default 5%% is a temporary PIC estimate, "
            "not a verified historical rate; applies to bookings only"
        ),
    )
    args = parser.parse_args()
    cli_values = {
        "seed": args.seed,
        "weekday_visitors": args.weekday_visitors,
        "weekend_visitors": args.weekend_visitors,
        "demand_multiplier": args.demand_multiplier,
        "arrival_peakiness": args.arrival_peakiness,
        "legacy_group_size_max": args.group_size_max,
        "group_size_probabilities": args.group_size_probability,
        "weekday_booking_proportion": args.weekday_booking_proportion,
        "main_occupancy_minutes": args.main_occupancy_minutes,
        "outlier_occupancy_minutes": args.outlier_occupancy_minutes,
        "outlier_probability": args.outlier_proportion,
        "no_show_probability": args.no_show_proportion,
    }
    explicitly_supplied_cli_values = {
        name: value for name, value in cli_values.items() if value is not None
    }
    if args.config_file is not None and explicitly_supplied_cli_values:
        parser.error(
            "--config-file tidak dapat digabung dengan flag parameter simulasi "
            f"({', '.join(explicitly_supplied_cli_values)}); masukkan nilai hanya ke JSON "
            "atau gunakan flag CLI tanpa --config-file. --days dan --output tetap dapat digabung."
        )

    configuration_provenance = {}
    unknown_parameter_records = {}
    if args.config_file is not None:
        configured_values, config, file_records = load_run_configuration(args.config_file)
        seed = configured_values.get("seed", 2026)
        weekday_visitors = configured_values.get("weekday_visitors", 300)
        weekend_visitors = configured_values.get("weekend_visitors", 700)
        demand_multiplier = configured_values.get("demand_multiplier", 1.0)
        arrival_peakiness = configured_values.get("arrival_peakiness", 1.0)
        unknown_parameter_records = {
            name: record
            for name, record in file_records.items()
            if record["provenance"] == "unknown"
        }
        configured_records = {
            name: record
            for name, record in file_records.items()
            if record["provenance"] != "unknown"
        }
        defaulted_parameters = set(_CONFIG_PARAMETER_NAMES).difference(file_records)
        defaulted_parameters.update(unknown_parameter_records)
    else:
        seed = args.seed if args.seed is not None else 2026
        weekday_visitors = args.weekday_visitors if args.weekday_visitors is not None else 300
        weekend_visitors = args.weekend_visitors if args.weekend_visitors is not None else 700
        demand_multiplier = args.demand_multiplier if args.demand_multiplier is not None else 1.0
        arrival_peakiness = args.arrival_peakiness if args.arrival_peakiness is not None else 1.0
        if args.group_size_max is not None and args.group_size_probability is not None:
            parser.error("--group-size-max tidak dapat digabung dengan --group-size-probability")
        config = replace(
            DEFAULT_SIMULATION_CONFIG,
            legacy_group_size_max=(
                args.group_size_max
                if args.group_size_max is not None
                else DEFAULT_SIMULATION_CONFIG.legacy_group_size_max
            ),
            group_size_probabilities=(
                tuple(args.group_size_probability) if args.group_size_probability else None
            ),
            weekday_booking_proportion=(
                args.weekday_booking_proportion
                if args.weekday_booking_proportion is not None
                else DEFAULT_SIMULATION_CONFIG.weekday_booking_proportion
            ),
            main_occupancy_minutes=(
                tuple(args.main_occupancy_minutes)
                if args.main_occupancy_minutes is not None
                else DEFAULT_SIMULATION_CONFIG.main_occupancy_minutes
            ),
            outlier_occupancy_minutes=(
                tuple(args.outlier_occupancy_minutes)
                if args.outlier_occupancy_minutes is not None
                else DEFAULT_SIMULATION_CONFIG.outlier_occupancy_minutes
            ),
            outlier_probability=(
                args.outlier_proportion
                if args.outlier_proportion is not None
                else DEFAULT_SIMULATION_CONFIG.outlier_probability
            ),
            no_show_probability=(
                args.no_show_proportion
                if args.no_show_proportion is not None
                else DEFAULT_SIMULATION_CONFIG.no_show_probability
            ),
        )
        configured_records = {}
        defaulted_parameters = set(_CONFIG_PARAMETER_NAMES).difference(
            explicitly_supplied_cli_values
        )

    effective_values = _effective_parameter_values(
        seed,
        weekday_visitors,
        weekend_visitors,
        demand_multiplier,
        arrival_peakiness,
        config,
        include_service_events=(
            args.schema_version == 4
            and all(value is not None for value in (
                config.meal_duration_minutes,
                config.seating_to_meal_start_delay_minutes,
                config.cleaning_duration_minutes,
                config.post_meal_cleaning_delay_minutes,
            ))
        ),
    )
    cli_records = {
        name: _parameter_record(
            name,
            (
                config.group_size_probabilities
                if name == "group_size_probabilities"
                else effective_values[name]
            ),
            "cli",
            "scenario_assumption",
            "Explicit CLI input; not evidence of PIC data.",
            configured=True,
            used_in_simulation=not (
                config.group_size_probabilities is not None
                and name in {
                    "legacy_group_size_max",
                    "legacy_group_size_mean",
                    "legacy_group_size_std",
                }
            ) and not (
                args.schema_version == 4
                and name in {
                    "main_occupancy_minutes",
                    "outlier_occupancy_minutes",
                    "outlier_probability",
                }
            ),
        )
        for name in explicitly_supplied_cli_values
    } if args.config_file is None else {}
    explicit_records = {**configured_records, **cli_records}
    parameter_records, detected_unknown_records = _build_parameter_records(
        effective_values,
        defaulted_parameters,
        explicit_records,
        config.group_size_probabilities,
        unknown_parameter_records,
        unused_parameters=(
            {
                "main_occupancy_minutes",
                "outlier_occupancy_minutes",
                "outlier_probability",
            }
            if args.schema_version == 4
            else set()
        ),
    )
    unknown_parameter_records.update(detected_unknown_records)
    configuration_provenance = parameter_records
    if (
        args.config_file is not None
        and "allocation_configurations" in file_records
        and file_records["allocation_configurations"]["provenance"] != "unknown"
    ):
        configuration_provenance["allocation_configurations"] = file_records[
            "allocation_configurations"
        ]
    stats = generate(
        days=args.days,
        seed=seed,
        output=args.output,
        weekday_visitors=weekday_visitors,
        weekend_visitors=weekend_visitors,
        demand_multiplier=demand_multiplier,
        arrival_peakiness=arrival_peakiness,
        config=config,
        configuration_provenance=configuration_provenance,
        unknown_parameter_records=unknown_parameter_records,
        schema_version=args.schema_version,
    )
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    main()
