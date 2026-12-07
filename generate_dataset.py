#!/usr/bin/env python3
"""Generate the 5-station automotive-parts sample CSV reconciled to the Skill 24 OEE benchmark."""
import csv
from pathlib import Path

STATIONS = [
    {"station": "S1 Stamping Press", "cycle_time_min": 1.15, "breakdown_min": 18, "changeover_min": 15, "defects": 3, "downtime_reason": "Die Jam & Tooling Setup"},
    {"station": "S2 CNC Drilling", "cycle_time_min": 1.55, "breakdown_min": 22, "changeover_min": 10, "defects": 5, "downtime_reason": "Spindle Tool Breakage & Fixture Change"},
    {"station": "S3 Robotic Weld", "cycle_time_min": 1.20, "breakdown_min": 5, "changeover_min": 0, "defects": 2, "downtime_reason": "Weld Tip Fouling Fault"},
    {"station": "S4 Deburr & Wash", "cycle_time_min": 0.95, "breakdown_min": 0, "changeover_min": 0, "defects": 1, "downtime_reason": "None"},
    {"station": "S5 Final QC & Pack", "cycle_time_min": 1.10, "breakdown_min": 0, "changeover_min": 0, "defects": 3, "downtime_reason": "None"},
]

def main():
    out_path = Path(__file__).parent / "sample_data" / "automotive_5station_sample.csv"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=["station", "cycle_time_min", "breakdown_min", "changeover_min", "defects", "downtime_reason"],
        )
        writer.writeheader()
        writer.writerows(STATIONS)
    print(f"Wrote {len(STATIONS)} stations to {out_path}")

if __name__ == "__main__":
    main()
