# Line Diagnostic (v1)

Installable single-page Progressive Web App (PWA) for shop-floor industrial engineering diagnostics.

**Project Status:** Functionally implemented and tested against textbook/roadmap benchmark cases (not yet validated on live factory telemetry).

## Modules Included (v1)
1. **Symptom Triage & Ranked Diagnosis:** 5 shop-floor entry points routing to the right IE method, paired with ranked action cards and an explicit Tool Limits panel.
2. **OEE Loss Tree (Skill 24):** Availability, Performance, Quality, OEE, Six Big Losses breakdown, downtime Pareto, and breakdown-halving recovery math.
3. **Bottleneck Finder:** Station cycle time vs. Takt time, utilization percentages, and shift capacity gap.
4. **Line Balancing — Ranked Positional Weight (Skill 06):** Precedence editor, Helgeson-Birnie RPW workstation assignment, Line Efficiency, Balance Delay, and Smoothness Index.
5. **TOC Product Mix (Skill 21):** Throughput per Bottleneck Minute ranking vs. traditional unit-margin ranking to expose the Margin Trap.
6. **Automated Validation Suite:** Built-in pass/fail unit tests against known textbook benchmarks.
7. **Data & 1-Page PDF Export:** CSV import/export, Python sample generator (`generate_dataset.py`), and print-to-PDF executive summary.

## Deploy to GitHub Pages
```bash
git remote add origin https://github.com/<your-username>/line-diagnostic.git
git branch -M main
git push -u origin main
```
Then open **Settings → Pages → Build and deployment → Source: Deploy from a branch (`main` / `/ (root)`)**.
