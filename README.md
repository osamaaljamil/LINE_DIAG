# Line Diagnostic — Offline Industrial Engineering PWA

Installable, 100% offline-capable Progressive Web App (plain HTML/CSS/JS with locally vendored Chart.js and zero frameworks, login, or backend) for diagnosing production lines.

**Status:** Functionally implemented and tested against textbook cases. Not yet validated on live factory data.

---

## What It Does
1. **Symptom Triage & Rule-Based Ranked Diagnosis (`js/rules.js`):** Five shop-floor entry points (*Output below target*, *Long lead time or high WIP*, *Frequent stops*, *Scrap or rework*, *Long changeovers*), each asking 3 Yes/No questions to route to the right engineering module with prefilled inputs and explain why. Generates ranked findings with evidence, root dynamics, next action, anti-pattern, and estimated gain in units/shift.
2. **OEE Loss Tree & Downtime Pareto:** Computes Availability, Performance, Quality, OEE, Six Big Losses (with optional Minor Stops vs. Reduced Speed and Startup vs. Production Rejects splits), a CSV-backed Downtime Pareto chart reflecting manual OEE inputs, breakdown-halving recovery math, and per-result **"Show the math"** panels.
3. **Bottleneck Finder:** Computes Takt time, station cycle time utilization, bottleneck station, shift capacity, and capacity gap from available shift seconds, demand, and editable station cycle times (with one-click loading from the sample CSV), Takt-line bar chart, and **"Show the math"** panel.
4. **Line Balancing (Helgeson-Birnie RPW):** Editable task table (name, time, predecessors) and Takt input producing RPW rankings, station assignments, theoretical minimum stations, line efficiency, balance delay, smoothness index, over-Takt warning banner, station load bar chart, and **"Show the math"** panel.
5. **TOC Product Mix:** Ranks SKUs by Throughput per Bottleneck Minute (`(Price − Material) / BN Min`) with fractional allocation up to weekly demand caps, compares side-by-side against a Unit-Margin plan, flags the **Margin Trap**, and renders a dual-axis comparison chart.
6. **Kanban Sizing:** Computes required pull cards `N = ceil(D × L × (1 + a) / C)`, authorized loop WIP, breakdown chart, and **"Show the math"** panel.
7. **Little's Law:** Compares Before vs. After WIP (`Lead Time = WIP / Throughput`) at constant throughput, reporting lead-time savings, chart, and **"Show the math"** panel.
8. **1-Page Plant Diagnostic Summary (`1-Page PDF`):** Native print stylesheet (`@media print`) formatting key numbers, embedded Chart.js PNG snapshots, top ranked findings, and explicit Tool Limits onto a single letter-portrait page.
9. **Station & Downtime CSV Import/Export + Tool Limits:** RFC-4180 CSV parser (`js/calculations.js`) with clear validation error messages for malformed files, CSV export, and a prominent Tool Limits panel listing what the tool cannot diagnose (no live machine data, no stochastic variability/queue simulation, single product line, offline SPC/SMED studies).

---

## How to Run Locally
Because Service Workers (`sw.js`) and `fetch('./sample_data/...')` require HTTP(S), serve the project directory from a local HTTP server:

```bash
# Option A: Python 3
python -m http.server 8080

# Option B: Node.js
npx --yes http-server -p 8080

# Option C: Windows PowerShell (.NET HttpListener) or any static file server
```

Then open in your browser:
- **Main Application:** `http://127.0.0.1:8080/index.html`
- **Automated Test Suite:** `http://127.0.0.1:8080/tests.html`

To regenerate the 5-station automotive sample CSV (`sample_data/automotive_5station_sample.csv`):
```bash
python generate_dataset.py
```

---

## How to Install as a PWA
1. Serve the folder locally (e.g. `http://127.0.0.1:8080/index.html`) or open the deployed HTTPS URL in Chrome or Microsoft Edge.
2. Wait briefly for `sw.js` (`line-diagnostic-v7`) to cache all 11 local application assets.
3. Click the **Install** icon in the browser address bar (or open browser **Menu → Apps / Install Line Diagnostic**).
4. Launch the installed standalone app—it runs fully offline with zero network requests.

---

## How to Run `tests.html`
1. With the local server running, open `http://127.0.0.1:8080/tests.html` (or click **Test Suite** in the app header).
2. All validation cases run automatically on page load and display green **PASS** or red **FAIL** badges (click **Re-Run Tests** anytime).

---

## Benchmark Cases Used
- **OEE (Skill 24):** `480` min shift, `30` min lunch, `45` min breakdown, `25` min changeover, `1.2` min ideal cycle time, `260` units, `14` defects → **A = 84.4%**, **P = 82.1%**, **Q = 94.6%**, **OEE = 65.6%** (plus optional Six Big Losses split test reconciling to `450.0` min).
- **Downtime Pareto & CSV:** 5-station automotive sample CSV (`S1–S5`, `45m` breakdown + `25m` changeover) → 3 ranked downtime reasons (`33m`, `32m`, `5m`), scaling live with manual OEE inputs; RFC-4180 quoted CSV & 6 malformed-CSV error checks.
- **Bottleneck Finder:** `27,000` s available, `600` demand, station CTs `38, 42, 52, 40, 36` s → **Takt = 45 s**, **Bottleneck = Station 3 (52 s)**, **Utilization = 115.6%**, **Shift Capacity = 519 units**, **Gap = 81 units**.
- **RPW Line Balancing:**
  - Tasks `A10, B20, C15, D25, E10, F5` (`A->B, A->C, B->D, C->D, D->E, E->F`), Takt `40` s → **RPW = A85, B60, C55, D40, E15, F5**, **Stations: S1 = A,B (30), S2 = C,D (40), S3 = E,F (15)**, **Min = 3**, **Efficiency = 70.8%**, **Balance Delay = 29.2%**, **Smoothness Index = 26.93**.
  - 14-task Skill 06 benchmark at `42` s Takt → `210` s work, `N_min = 5`, `6` stations, `83.3%` efficiency; plus over-Takt task warning check.
- **TOC Product Mix:**
  - Fractional benchmark (`2,400` min/wk; `A`: 100/40/17m/80, `B`: 75/30/5m/150, `C`: 60/20/8m/100) → **T/min: A 3.53 (#3 last), B 9.0, C 5.0**; **TOC plan: B 150, C 100, A 50 ($13,750)** vs. **Unit-margin plan: A 80, B 150, C 36.25 ($13,000)**.
  - Skill 21 benchmark (`2,400` min/wk, OE `$9,000`) → Optimal `$10,800` (`+$1,800` profit) vs. Margin Trap `$7,200` (`-$1,800` loss).
- **Kanban Sizing:** Demand `480` per `8`-h shift (`60/h`), lead time `4` h, bin size `30`, safety factor `15%` → **`N = 10` cards** (raw `9.20`).
- **Little's Law:** Throughput `60` units/h → WIP `600` gives **`10` h**, WIP `240` gives **`4` h**.
- **Rule-Based Triage & Diagnosis:** Deterministic routing across all modules with prefills, plus top-ranked finding assertions across bottleneck overload, breakdown, and quality scenarios.
