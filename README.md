# Line Diagnostic (Step 4 · Offline PWA)

Installable, 100% offline-capable Progressive Web App (plain HTML/CSS/JS with zero external CDNs or frameworks) for shop-floor industrial engineering diagnostics.

**Project Status:** Functionally implemented and tested against textbook/roadmap benchmark cases (not yet validated on live factory telemetry).

## Modules Included
1. **Symptom Triage & Ranked Diagnosis:** 5 shop-floor entry points routing to the right IE method, paired with ranked action cards and an explicit Tool Limits panel.
2. **OEE Loss Tree (Skill 24):** Availability, Performance, Quality, OEE, optional Six Big Losses splits (Minor Stops vs. Reduced Speed; Startup vs. Production Rejects), CSV-backed Downtime Pareto reflecting manual OEE inputs, breakdown-halving recovery math, and per-result **"Show the math"** panels.
3. **Bottleneck Finder (Step 2):** Available shift time (seconds), customer demand per shift, editable station cycle-time table (seconds) with one-click sample CSV loading, Takt line bar chart highlighting the bottleneck, capacity gap, and substituted **"Show the math"** panel.
4. **Line Balancing — Ranked Positional Weight (Step 3 / Skill 06):** Target Takt input, editable task table (name, time, predecessors), Helgeson-Birnie RPW workstation assignment, theoretical minimum stations, line efficiency, balance delay, smoothness index, over-Takt warning banner, station load bar chart with Takt line, and substituted **"Show the math"** panel.
5. **TOC Product Mix (Step 4 / Skill 21):** Bottleneck minutes/week and product table (price, material cost, BN min/unit, demand cap) with fractional allocation, side-by-side comparison of TOC Optimal Plan vs. Unit-Margin Plan, margin-trap alert, dual-axis chart, and **"Show the math"** panel.
6. **Kanban Pull Sizing (Step 4):** Interactive Kanban card sizing (`N = ceil(D × L × (1 + a) / C)`) powered by `computeKanban`, authorized WIP cap, chart, and **"Show the math"** panel.
7. **Little's Law (Step 4):** Interactive Before/After WIP comparison (`L = WIP / TH`) powered by `computeLittlesLaw`, lead-time delta metrics, chart, and **"Show the math"** panel.
8. **Pure Calculation Engine (`js/calculations.js`):** Separated from DOM/Chart.js UI code (`js/app.js`), including OEE, Downtime Pareto, Kanban (`computeKanban`), Little's Law (`computeLittlesLaw`), Bottleneck, RPW, TOC, and RFC-4180/header-aware CSV parsing.
9. **Automated Validation Suite (`tests.html` & Tab 8):** Standalone `tests.html` displaying green `PASS` / red `FAIL` badges for OEE, optional Six Big Losses, Bottleneck Finder, Kanban, Little's Law, CSV Downtime Pareto, RPW, and TOC benchmarks.
10. **Data & 1-Page PDF Export:** 6-column CSV import/export (including `downtime_reason`), Python sample generator (`generate_dataset.py`), and print-to-PDF executive summary.

## Local Launch Instructions
Because Service Workers (`sw.js`) and `fetch('./sample_data/...')` require an HTTP origin, serve the project folder locally:

```bash
# Option A: Python 3
python -m http.server 8080

# Option B: Node.js (if installed)
npx --yes http-server -p 8080
```

Then open in your browser:
- Main app: `http://127.0.0.1:8080/index.html`
- Standalone test suite: `http://127.0.0.1:8080/tests.html`

To regenerate the 5-station automotive sample dataset (`sample_data/automotive_5station_sample.csv`):
```bash
python generate_dataset.py
```

