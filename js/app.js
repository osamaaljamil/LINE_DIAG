/**
 * Line Diagnostic PWA — Application UI & Charting Controller
 *
 * Pure engineering math lives in `window.LineDiagCalc` (js/calculations.js).
 * This file handles state persistence, CSV I/O, DOM rendering, "Show the math"
 * traces, and Chart.js visualizations.
 */
(function () {
  'use strict';

  const Calc = window.LineDiagCalc;
  if (!Calc) {
    throw new Error('LineDiagCalc module failed to load before js/app.js');
  }

  const STORAGE_KEY = 'line_diagnostic_v1_state';
  const SAMPLE_CSV_URL = './sample_data/automotive_5station_sample.csv';

  // ===========================================================================
  // DEFAULT STATE & SAFE LEGACY MIGRATION
  // ===========================================================================

  function getDefaultState() {
    return {
      oee: {
        shiftMin: 480,
        plannedStopMin: 30,
        breakdownMin: 45,
        changeoverMin: 25,
        idealCycleMin: 1.2,
        totalUnits: 260,
        defects: 14,
        minorStopsMin: null,
        reducedSpeedMin: null,
        startupRejects: null,
        productionRejects: null
      },
      shiftDemand: 320,
      stations: [
        {
          name: 'S1 Stamping Press',
          cycleMin: 1.15,
          breakdownMin: 18,
          changeoverMin: 15,
          defects: 3,
          downtimeReason: 'Die Jam & Tooling Setup'
        },
        {
          name: 'S2 CNC Drilling',
          cycleMin: 1.55,
          breakdownMin: 22,
          changeoverMin: 10,
          defects: 5,
          downtimeReason: 'Spindle Tool Breakage & Fixture Change'
        },
        {
          name: 'S3 Robotic Weld',
          cycleMin: 1.20,
          breakdownMin: 5,
          changeoverMin: 0,
          defects: 2,
          downtimeReason: 'Weld Tip Fouling Fault'
        },
        {
          name: 'S4 Deburr & Wash',
          cycleMin: 0.95,
          breakdownMin: 0,
          changeoverMin: 0,
          defects: 1,
          downtimeReason: 'None'
        },
        {
          name: 'S5 Final QC & Pack',
          cycleMin: 1.10,
          breakdownMin: 0,
          changeoverMin: 0,
          defects: 3,
          downtimeReason: 'None'
        }
      ],
      rpwTaktSec: 42,
      rpwTasks: [
        { id: 'T1', time: 14, preds: [] },
        { id: 'T2', time: 18, preds: ['T1'] },
        { id: 'T3', time: 12, preds: ['T1'] },
        { id: 'T4', time: 16, preds: ['T2'] },
        { id: 'T5', time: 10, preds: ['T2', 'T3'] },
        { id: 'T6', time: 15, preds: ['T3'] },
        { id: 'T7', time: 20, preds: ['T4'] },
        { id: 'T8', time: 14, preds: ['T5'] },
        { id: 'T9', time: 11, preds: ['T6'] },
        { id: 'T10', time: 18, preds: ['T7', 'T8'] },
        { id: 'T11', time: 16, preds: ['T8', 'T9'] },
        { id: 'T12', time: 15, preds: ['T10'] },
        { id: 'T13', time: 19, preds: ['T11'] },
        { id: 'T14', time: 12, preds: ['T12', 'T13'] }
      ],
      toc: {
        bottleneckCapMin: 2400,
        operatingExpense: 9000,
        products: [
          { name: 'Product A', price: 120, tvc: 45, demand: 100, bnMin: 25 },
          { name: 'Product B', price: 90, tvc: 40, demand: 120, bnMin: 10 },
          { name: 'Product C', price: 105, tvc: 45, demand: 100, bnMin: 15 }
        ]
      }
    };
  }

  /**
   * Non-destructively migrate saved v1 state:
   * - Defaults missing optional OEE split keys to null.
   * - Backfills `downtimeReason` by station name ONLY when undefined.
   */
  function migrateSavedState(parsed) {
    const def = getDefaultState();
    const defaultReasonByName = new Map(
      def.stations.map(function (s) { return [s.name, s.downtimeReason]; })
    );

    const optKeys = ['minorStopsMin', 'reducedSpeedMin', 'startupRejects', 'productionRejects'];
    for (let i = 0; i < optKeys.length; i++) {
      const k = optKeys[i];
      if (parsed.oee[k] === undefined) {
        parsed.oee[k] = null;
      }
    }

    parsed.stations = parsed.stations.map(function (s) {
      if (s && s.downtimeReason === undefined) {
        const matchedReason = defaultReasonByName.get(s.name);
        return Object.assign({}, s, {
          downtimeReason: matchedReason !== undefined ? matchedReason : 'None'
        });
      }
      return s;
    });

    if (typeof parsed.shiftDemand !== 'number') {
      parsed.shiftDemand = def.shiftDemand;
    }
    if (typeof parsed.rpwTaktSec !== 'number') {
      parsed.rpwTaktSec = def.rpwTaktSec;
    }

    return parsed;
  }

  function isUnmodifiedDefaultState(current) {
    return JSON.stringify(current) === JSON.stringify(getDefaultState());
  }

  let state = getDefaultState();
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && parsed.oee && Array.isArray(parsed.stations) && Array.isArray(parsed.rpwTasks) && parsed.toc) {
        state = migrateSavedState(parsed);
      }
    }
  } catch (e) {
    /* sandbox storage fallback */
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      /* ignore storage quota/sandbox errors */
    }
  }

  // ===========================================================================
  // UTILITIES
  // ===========================================================================

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function escapeCsvCell(val) {
    const s = String(val == null ? '' : val);
    if (/[",\r\n]/.test(s)) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function setInputValueSafe(id, val) {
    const el = document.getElementById(id);
    if (!el) return;
    if (document.activeElement === el) return;
    el.value = val === null || val === undefined ? '' : String(val);
  }

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(window._toastTimer);
    window._toastTimer = setTimeout(function () {
      el.classList.add('hidden');
    }, 2600);
  }

  // ===========================================================================
  // SYMPTOM TRIAGE DATA & RENDERING
  // ===========================================================================

  const TRIAGE_BRANCHES = [
    {
      id: 'output',
      title: 'Output below shift target',
      path: 'Output below target → OEE → Bottleneck',
      questions: [
        'Is the line stopping unexpectedly or running slower than ideal cycle time?',
        'Does one station consistently have WIP piling up right in front of it?'
      ],
      targetTab: 'oee',
      routeNote: 'Start in OEE Loss Tree to isolate whether Availability, Performance, or Quality is driving the gap, then verify the constraint in Bottleneck Finder.'
    },
    {
      id: 'wip',
      title: 'Long lead time or high WIP piles',
      path: 'High WIP → Bottleneck → RPW Balancing',
      questions: [
        'Are upstream stations running faster than the constraint station?',
        'Are task times uneven across workstations relative to Takt Time?'
      ],
      targetTab: 'bottleneck',
      routeNote: 'Inspect station utilization vs. Takt in Bottleneck Finder, then rebalance workload in Line Balancing (RPW). (Kanban pull sizing & VSM are scheduled for v2.)'
    },
    {
      id: 'stops',
      title: 'Frequent machine stops / breakdowns',
      path: 'Frequent stops → OEE Availability → Downtime Pareto',
      questions: [
        'Are unplanned breakdowns concentrated on one or two bottleneck stations?',
        'Is Availability below 85% while Performance and Quality are relatively healthy?'
      ],
      targetTab: 'oee',
      routeNote: 'Open OEE Loss Tree and check the Downtime Pareto chart to quantify recoverable good units per shift.'
    },
    {
      id: 'scrap',
      title: 'High scrap or rework rate',
      path: 'Scrap/rework → OEE Quality → Station Defects',
      questions: [
        'Are defects occurring downstream of the bottleneck (wasting scarce bottleneck minutes)?',
        'Is Quality below 95% or concentrated at a single operation?'
      ],
      targetTab: 'oee',
      routeNote: 'Review Quality loss in OEE Loss Tree and station defect counts in Data & CSV. For root-cause isolation, pair with Quality Toolkit (SPC / Gage R&R).'
    },
    {
      id: 'changeover',
      title: 'Long setup / changeover times',
      path: 'Long changeovers → OEE Availability → TOC Mix',
      questions: [
        'Are changeovers consuming more than 10% of Planned Production Time?',
        'Are you switching frequently to produce high-margin, slow-bottleneck SKUs?'
      ],
      targetTab: 'toc',
      routeNote: 'Check changeover loss in OEE Loss Tree and verify SKU priority in TOC Mix so you are not wasting bottleneck setups on low T/min products. (Full SMED audit is in v2.)'
    }
  ];

  let activeTriageId = null;

  function renderTriage() {
    const container = document.getElementById('triage-symptoms');
    container.innerHTML = TRIAGE_BRANCHES.map(function (b) {
      const isSel = activeTriageId === b.id;
      return `
        <button type="button" data-triage="${escapeHtml(b.id)}" class="triage-choice ${isSel ? 'selected' : ''}">
          <span class="text-xs font-semibold">${escapeHtml(b.title)}</span>
          <span class="font-mono text-10 ${isSel ? 'text-slate-300' : 'text-slate-400'}">→</span>
        </button>
      `;
    }).join('');

    container.querySelectorAll('.triage-choice').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeTriageId = btn.dataset.triage;
        renderTriage();
        renderTriageQuestions();
      });
    });
  }

  function renderTriageQuestions() {
    const box = document.getElementById('triage-questions-box');
    const branch = TRIAGE_BRANCHES.find(function (b) { return b.id === activeTriageId; });
    if (!branch) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    document.getElementById('triage-selected-title').textContent = branch.title;
    document.getElementById('triage-method-path').textContent = branch.path;

    const qList = document.getElementById('triage-questions-list');
    qList.innerHTML = branch.questions.map(function (q, idx) {
      return `
        <div class="triage-question-row">
          <span class="text-xs text-slate-700">${idx + 1}. ${escapeHtml(q)}</span>
          <div class="flex shrink-0 gap-2">
            <button type="button" data-q="${idx}" data-ans="yes" class="triage-ans">Yes</button>
            <button type="button" data-q="${idx}" data-ans="no" class="triage-ans">No</button>
          </div>
        </div>
      `;
    }).join('');

    const routeCard = document.getElementById('triage-route-card');
    routeCard.classList.add('hidden');
    const answered = new Set();

    qList.querySelectorAll('.triage-ans').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const qIdx = btn.dataset.q;
        qList.querySelectorAll('.triage-ans[data-q="' + qIdx + '"]').forEach(function (b) {
          b.classList.remove('selected');
        });
        btn.classList.add('selected');
        answered.add(qIdx);
        if (answered.size >= 1) {
          document.getElementById('triage-route-text').textContent = branch.routeNote;
          routeCard.classList.remove('hidden');
          document.getElementById('triage-go-btn').onclick = function () {
            switchTab(branch.targetTab);
          };
        }
      });
    });
  }

  // ===========================================================================
  // CHART INSTANCES
  // ===========================================================================

  let chartOeeTree = null;
  let chartOeePareto = null;
  let chartBn = null;
  let chartRpw = null;
  let chartToc = null;

  function destroyChart(ch) {
    if (ch) ch.destroy();
  }

  // ===========================================================================
  // MASTER RENDER PIPELINE
  // ===========================================================================

  function renderAll() {
    const oeeRes = Calc.computeOEE(state.oee);
    const bnRes = Calc.computeBottleneck(state.stations, oeeRes.plannedTime, state.shiftDemand);
    const rpwRes = Calc.computeRPW(state.rpwTasks, state.rpwTaktSec);
    const tocRes = Calc.computeTOC(state.toc);

    // 1. Top KPI Strip
    document.getElementById('kpi-oee').textContent = (oeeRes.OEE * 100).toFixed(1) + '%';
    document.getElementById('kpi-oee-sub').textContent =
      `A ${(oeeRes.A * 100).toFixed(1)}% · P ${(oeeRes.P * 100).toFixed(1)}% · Q ${(oeeRes.Q * 100).toFixed(1)}%`;

    document.getElementById('kpi-bn').textContent = bnRes.bottleneck.name;
    document.getElementById('kpi-bn-sub').textContent =
      `${bnRes.bottleneck.cycleMin.toFixed(2)}m vs ${bnRes.taktMin.toFixed(2)}m Takt (${bnRes.bottleneck.utilPct.toFixed(0)}%)`;

    document.getElementById('kpi-eff').textContent = (rpwRes.efficiency * 100).toFixed(1) + '%';
    document.getElementById('kpi-eff-sub').textContent =
      `${rpwRes.nActual} stations · Delay ${(rpwRes.balanceDelay * 100).toFixed(1)}%`;

    document.getElementById('kpi-toc').textContent = '+$' + tocRes.trapDiff.toLocaleString() + '/wk';
    document.getElementById('kpi-toc-sub').textContent =
      `Optimal T = $${tocRes.optimal.totalT.toLocaleString()}/wk`;

    // 2. Tabs & Print
    renderDiagnosis(oeeRes, bnRes, rpwRes, tocRes);
    renderOEE(oeeRes);
    renderBottleneck(bnRes, oeeRes.plannedTime);
    renderRPW(rpwRes);
    renderTOC(tocRes);
    renderDataTab();
    runValidationSuite();
    renderPrintSummary(oeeRes, bnRes, rpwRes, tocRes);

    saveState();
  }

  function renderDiagnosis(oeeRes, bnRes, rpwRes, tocRes) {
    const findings = [];

    if (bnRes.bottleneck.cycleMin > bnRes.taktMin) {
      findings.push({
        severity: 'CRITICAL',
        badgeClass: 'badge-critical',
        title: `Constraint Overload at ${bnRes.bottleneck.name}`,
        evidence: `Cycle time ${bnRes.bottleneck.cycleMin.toFixed(2)} min exceeds Takt ${bnRes.taktMin.toFixed(2)} min (${bnRes.bottleneck.utilPct.toFixed(1)}% load). Max shift output is ${Math.floor(bnRes.lineCap)} units vs. ${state.shiftDemand} demand.`,
        whatsHappening: 'This station paces the entire line. Every minute lost here permanently reduces shift throughput.',
        doNext: `Exploit ${bnRes.bottleneck.name} first: cut its ${bnRes.bottleneck.breakdownMin} min breakdowns and offload non-value elements to under-utilized stations.`,
        doNot: 'Do not speed up upstream non-bottleneck stations—that will only inflate WIP piles without adding a single finished unit.',
        gain: `Up to +${Math.ceil(bnRes.shortfall)} units/shift once cycle time matches Takt.`
      });
    }

    const biggestLoss = Math.max(
      state.oee.breakdownMin,
      state.oee.changeoverMin,
      oeeRes.speedLossMin,
      oeeRes.qualityLossMin
    );
    const lossLabel = biggestLoss === oeeRes.speedLossMin ? 'Performance / Speed Loss'
      : biggestLoss === state.oee.breakdownMin ? 'Unplanned Breakdowns'
      : biggestLoss === state.oee.changeoverMin ? 'Setup / Changeover Loss'
      : 'Quality / Defect Loss';

    findings.push({
      severity: oeeRes.OEE < 0.70 ? 'HIGH' : 'MODERATE',
      badgeClass: oeeRes.OEE < 0.70 ? 'badge-high-amber' : 'badge-moderate',
      title: `OEE at ${(oeeRes.OEE * 100).toFixed(1)}% — Dominant Drag: ${lossLabel}`,
      evidence: `A = ${(oeeRes.A * 100).toFixed(1)}%, P = ${(oeeRes.P * 100).toFixed(1)}%, Q = ${(oeeRes.Q * 100).toFixed(1)}%. Breakdowns: ${state.oee.breakdownMin}m, Changeovers: ${state.oee.changeoverMin}m, Speed loss: ${oeeRes.speedLossMin.toFixed(1)}m.`,
      whatsHappening: `Out of ${oeeRes.plannedTime} planned minutes, only ${oeeRes.fullyProdTime.toFixed(1)} minutes produced sellable parts at ideal speed.`,
      doNext: `Halve unplanned breakdowns (${state.oee.breakdownMin}m → ${(state.oee.breakdownMin / 2).toFixed(1)}m) via targeted PM on the top Pareto station.`,
      doNot: 'Do not chase world-class 85% OEE on non-constraint stations before stabilizing the constraint.',
      gain: `+${oeeRes.extraGoodUnits.toFixed(1)} sellable units/shift from halving breakdowns alone.`
    });

    if (tocRes.trapDiff > 0) {
      findings.push({
        severity: 'HIGH',
        badgeClass: 'badge-high-emerald',
        title: `TOC Margin Trap Detected (+$${tocRes.trapDiff.toLocaleString()}/wk Recoverable)`,
        evidence: `Ranking by Throughput/Bottleneck-Min yields $${tocRes.optimal.totalT.toLocaleString()}/wk (Net $${tocRes.optimal.netProfit.toLocaleString()}/wk) vs. Unit-Margin ranking at $${tocRes.marginTrap.totalT.toLocaleString()}/wk (Net $${tocRes.marginTrap.netProfit.toLocaleString()}/wk).`,
        whatsHappening: 'Prioritizing the highest unit-margin product consumes disproportionate bottleneck minutes per dollar earned.',
        doNext: `Schedule production in descending T/BN-Min order: ${tocRes.optimal.plan.filter(function (p) { return p.qty > 0; }).map(function (p) { return p.name + ' (' + p.qty + 'u)'; }).join(' → ')}.`,
        doNot: 'Do not allocate scarce bottleneck capacity by traditional gross margin per unit.',
        gain: `+$${tocRes.trapDiff.toLocaleString()}/week pure throughput gain with zero CapEx.`
      });
    }

    findings.push({
      severity: rpwRes.balanceDelay > 0.15 ? 'MODERATE' : 'HEALTHY',
      badgeClass: rpwRes.balanceDelay > 0.15 ? 'badge-high-amber' : 'badge-healthy',
      title: `Assembly Line Balance: ${(rpwRes.efficiency * 100).toFixed(1)}% Efficiency (${rpwRes.nActual} Stations)`,
      evidence: `Total work content ${rpwRes.totalWork}s at ${state.rpwTaktSec}s Takt (Theoretical Min = ${rpwRes.nMin}, Actual = ${rpwRes.nActual}, Balance Delay = ${(rpwRes.balanceDelay * 100).toFixed(1)}%).`,
      whatsHappening: rpwRes.nActual > rpwRes.nMin
        ? `Precedence constraints require ${rpwRes.nActual - rpwRes.nMin} extra station(s) above theoretical minimum.`
        : 'Line achieves theoretical minimum workstation count under Ranked Positional Weight.',
      doNext: 'Review high-idle stations for task splitting or utility-worker sharing if Takt tightens.',
      doNot: 'Do not ignore precedence constraints just to hit 100% paper efficiency.',
      gain: `Smoothness Index = ${rpwRes.smoothnessIndex.toFixed(1)}s.`
    });

    const listEl = document.getElementById('diagnosis-list');
    listEl.innerHTML = findings.map(function (f, i) {
      return `
        <article class="finding-card">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-xs font-bold text-slate-900">${i + 1}. ${escapeHtml(f.title)}</h3>
            <span class="badge ${f.badgeClass}">${escapeHtml(f.severity)}</span>
          </div>
          <p class="mt-1-5 font-mono text-11 text-slate-600">${escapeHtml(f.evidence)}</p>
          <div class="mt-2-5 grid grid-cols-1 sm-grid-cols-2 gap-2 text-xs">
            <div class="finding-cell">
              <div class="text-10 font-bold uppercase text-slate-500">What's Going On</div>
              <p class="mt-0-5 text-slate-700">${escapeHtml(f.whatsHappening)}</p>
            </div>
            <div class="finding-cell">
              <div class="text-10 font-bold uppercase text-emerald-700">What To Do Next</div>
              <p class="mt-0-5 text-slate-700">${escapeHtml(f.doNext)}</p>
            </div>
            <div class="finding-cell">
              <div class="text-10 font-bold uppercase text-rose-700">What NOT To Do</div>
              <p class="mt-0-5 text-slate-700">${escapeHtml(f.doNot)}</p>
            </div>
            <div class="finding-cell-gain">
              <div class="text-10 font-bold uppercase text-emerald-900">Estimated Gain</div>
              <p class="mt-0-5 font-semibold text-emerald-950">${escapeHtml(f.gain)}</p>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }

  // ===========================================================================
  // TAB 2: OEE LOSS TREE, SIX BIG LOSSES, PARETO, & PER-RESULT MATH
  // ===========================================================================

  function renderOEE(res) {
    // Sync inputs
    setInputValueSafe('oee-shift', state.oee.shiftMin);
    setInputValueSafe('oee-planned-stop', state.oee.plannedStopMin);
    setInputValueSafe('oee-breakdown', state.oee.breakdownMin);
    setInputValueSafe('oee-changeover', state.oee.changeoverMin);
    setInputValueSafe('oee-ideal-ct', state.oee.idealCycleMin);
    setInputValueSafe('oee-total-units', state.oee.totalUnits);
    setInputValueSafe('oee-defects', state.oee.defects);

    setInputValueSafe('oee-minor-stops', state.oee.minorStopsMin);
    setInputValueSafe('oee-reduced-speed', state.oee.reducedSpeedMin);
    setInputValueSafe('oee-startup-rejects', state.oee.startupRejects);
    setInputValueSafe('oee-production-rejects', state.oee.productionRejects);

    // Pillar values
    document.getElementById('oee-val-a').textContent = (res.A * 100).toFixed(1) + '%';
    document.getElementById('oee-val-p').textContent = (res.P * 100).toFixed(1) + '%';
    document.getElementById('oee-val-q').textContent = (res.Q * 100).toFixed(1) + '%';
    document.getElementById('oee-val-total').textContent = (res.OEE * 100).toFixed(1) + '%';

    document.getElementById('oee-recovery-note').textContent =
      `Halving breakdowns (${state.oee.breakdownMin}m → ${(state.oee.breakdownMin / 2).toFixed(1)}m) recovers ${res.savedMin.toFixed(1)} run minutes, yielding +${res.extraGoodUnits.toFixed(1)} extra sellable units/shift at current run rate.`;

    // Per-result "Show the math" panels
    const aLines = [
      `Planned = ${state.oee.shiftMin} - ${state.oee.plannedStopMin} = ${res.plannedTime.toFixed(1)} min`,
      `Run     = ${res.plannedTime.toFixed(1)} - (${state.oee.breakdownMin} + ${state.oee.changeoverMin}) = ${res.runTime.toFixed(1)} min`,
      `A       = ${res.runTime.toFixed(1)} / ${res.plannedTime.toFixed(1)} = ${(res.A * 100).toFixed(2)}%`
    ];
    if (res.runTimeClamped) {
      aLines.push(`Note: Unplanned downtime (${res.unplannedDown.toFixed(1)}m) > Planned Time (${res.plannedTime.toFixed(1)}m); Run Time clamped to 0.0 min.`);
    }
    document.getElementById('oee-math-a').textContent = aLines.join('\n');

    const pLines = [
      `Net Run = ${state.oee.idealCycleMin} * ${state.oee.totalUnits} = ${res.netRunTime.toFixed(1)} min`,
      `P       = ${res.netRunTime.toFixed(1)} / ${res.runTime.toFixed(1)} = ${(res.P * 100).toFixed(2)}%`
    ];
    if (res.runTime <= 0) {
      pLines.push('Note: Run Time is 0.0 min, so P defaults to 0.00%.');
    } else if (res.performanceOver100) {
      pLines.push(`Note: P > 100% (Net Run ${res.netRunTime.toFixed(1)}m > Run ${res.runTime.toFixed(1)}m); Speed Loss clamped to 0.0 min.`);
    }
    document.getElementById('oee-math-p').textContent = pLines.join('\n');

    document.getElementById('oee-math-q').textContent = [
      `Good = ${state.oee.totalUnits} - ${state.oee.defects} = ${res.goodUnits} units`,
      `Q    = ${res.goodUnits} / ${state.oee.totalUnits} = ${(res.Q * 100).toFixed(2)}%`
    ].join('\n');

    document.getElementById('oee-math-total').textContent = [
      `OEE   = ${res.A.toFixed(4)} * ${res.P.toFixed(4)} * ${res.Q.toFixed(4)} = ${(res.OEE * 100).toFixed(2)}%`,
      `Check = ${res.fullyProdTime.toFixed(1)} / ${res.plannedTime.toFixed(1)} = ${(res.plannedTime > 0 ? (res.fullyProdTime / res.plannedTime) * 100 : 0).toFixed(2)}%`
    ].join('\n');

    const goodRate = res.runTime > 0 ? res.goodUnits / res.runTime : 0;
    document.getElementById('oee-math-recovery').textContent = [
      `savedMin       = ${state.oee.breakdownMin} * 0.5 = ${res.savedMin.toFixed(1)} min`,
      `goodRatePerMin = ${res.goodUnits} / ${res.runTime.toFixed(1)} = ${goodRate.toFixed(4)} good units/min`,
      `extraGoodUnits = ${res.savedMin.toFixed(1)} * ${goodRate.toFixed(4)} = +${res.extraGoodUnits.toFixed(2)} units/shift`
    ].join('\n');

    // Six Big Losses breakdown grid + math
    const six = res.sixBigLosses;
    const pctPlan = function (m) {
      return res.plannedTime > 0 ? ((m / res.plannedTime) * 100).toFixed(1) + '%' : '0.0%';
    };

    const gridEl = document.getElementById('oee-six-losses-grid');
    gridEl.innerHTML = `
      <div class="loss-tile">
        <div class="loss-tile-label">1. Breakdowns</div>
        <div class="loss-tile-val">${six.breakdownsMin.toFixed(1)}m</div>
        <div class="loss-tile-sub">${pctPlan(six.breakdownsMin)} of planned</div>
      </div>
      <div class="loss-tile">
        <div class="loss-tile-label">2. Changeovers</div>
        <div class="loss-tile-val">${six.changeoversMin.toFixed(1)}m</div>
        <div class="loss-tile-sub">${pctPlan(six.changeoversMin)} of planned</div>
      </div>
      <div class="loss-tile">
        <div class="loss-tile-label">3. Minor Stops</div>
        <div class="loss-tile-val">${six.minorStopsMin.toFixed(1)}m</div>
        <div class="loss-tile-sub">${pctPlan(six.minorStopsMin)} · ${escapeHtml(six.performanceSplitMode)}</div>
      </div>
      <div class="loss-tile">
        <div class="loss-tile-label">4. Reduced Speed</div>
        <div class="loss-tile-val">${six.reducedSpeedMin.toFixed(1)}m</div>
        <div class="loss-tile-sub">${pctPlan(six.reducedSpeedMin)} · ${escapeHtml(six.performanceSplitMode)}</div>
      </div>
      <div class="loss-tile">
        <div class="loss-tile-label">5. Production Rejects</div>
        <div class="loss-tile-val">${six.productionRejectsMin.toFixed(1)}m</div>
        <div class="loss-tile-sub">${pctPlan(six.productionRejectsMin)} · ${six.productionRejectsUnits.toFixed(1)} u</div>
      </div>
      <div class="loss-tile">
        <div class="loss-tile-label">6. Startup Rejects</div>
        <div class="loss-tile-val">${six.startupRejectsMin.toFixed(1)}m</div>
        <div class="loss-tile-sub">${pctPlan(six.startupRejectsMin)} · ${six.startupRejectsUnits.toFixed(1)} u</div>
      </div>
      <div class="split-notes-box">
        <div><strong>Speed Split (${escapeHtml(six.performanceSplitMode)}):</strong> ${escapeHtml(six.performanceSplitNote)}</div>
        <div class="mt-0-5"><strong>Quality Split (${escapeHtml(six.qualitySplitMode)}):</strong> ${escapeHtml(six.qualitySplitNote)}</div>
      </div>
    `;

    const reconSum =
      six.breakdownsMin +
      six.changeoversMin +
      six.minorStopsMin +
      six.reducedSpeedMin +
      six.productionRejectsMin +
      six.startupRejectsMin +
      res.fullyProdTime;

    const sixLines = [
      `1. Breakdowns         = ${six.breakdownsMin.toFixed(1)} min (${pctPlan(six.breakdownsMin)})`,
      `2. Changeovers        = ${six.changeoversMin.toFixed(1)} min (${pctPlan(six.changeoversMin)})`,
      `3. Minor Stops        = ${six.minorStopsMin.toFixed(1)} min (${pctPlan(six.minorStopsMin)})`,
      `4. Reduced Speed      = ${six.reducedSpeedMin.toFixed(1)} min (${pctPlan(six.reducedSpeedMin)})`,
      `5. Production Rejects = ${six.productionRejectsMin.toFixed(1)} min (${pctPlan(six.productionRejectsMin)}, ${six.productionRejectsUnits.toFixed(1)} units)`,
      `6. Startup Rejects    = ${six.startupRejectsMin.toFixed(1)} min (${pctPlan(six.startupRejectsMin)}, ${six.startupRejectsUnits.toFixed(1)} units)`,
      ``,
      `Speed Note  : ${six.performanceSplitNote}`,
      `Quality Note: ${six.qualitySplitNote}`,
      ``,
      `Reconciliation: ${six.breakdownsMin.toFixed(1)} + ${six.changeoversMin.toFixed(1)} + ${six.minorStopsMin.toFixed(1)} + ${six.reducedSpeedMin.toFixed(1)} + ${six.productionRejectsMin.toFixed(1)} + ${six.startupRejectsMin.toFixed(1)} + ${res.fullyProdTime.toFixed(1)} (Fully Prod) = ${reconSum.toFixed(1)} min vs Planned ${res.plannedTime.toFixed(1)} min`
    ];
    if (res.runTimeClamped) {
      sixLines.push(`Note: Run Time clamped at 0.0 min because unplanned downtime (${res.unplannedDown.toFixed(1)}m) > Planned Time (${res.plannedTime.toFixed(1)}m).`);
    }
    if (res.performanceOver100) {
      sixLines.push(`Note: P > 100% overflow (${(res.netRunTime - res.runTime).toFixed(1)}m); Speed Loss clamped to 0.0 min.`);
    }
    document.getElementById('oee-math-six-losses').textContent = sixLines.join('\n');

    // Chart 1: OEE Time Tree
    destroyChart(chartOeeTree);
    chartOeeTree = new Chart(document.getElementById('chart-oee-tree'), {
      type: 'bar',
      data: {
        labels: ['Planned Time', 'Run Time', 'Net Run Time', 'Fully Productive'],
        datasets: [{
          label: 'Minutes',
          data: [res.plannedTime, res.runTime, res.netRunTime, res.fullyProdTime],
          backgroundColor: ['#94a3b8', '#3b82f6', '#0ea5e9', '#10b981'],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, title: { display: true, text: 'Minutes' } } }
      }
    });

    // Chart 2: CSV-backed Downtime Pareto reflecting manual OEE inputs
    const pareto = Calc.computeDowntimePareto(state.stations, state.oee);
    const hasParetoItems = pareto.items.length > 0;
    const pLabels = hasParetoItems
      ? pareto.items.map(function (item) { return item.reason; })
      : ['No Unplanned Downtime'];
    const pBars = hasParetoItems
      ? pareto.items.map(function (item) { return Number(item.minutes.toFixed(2)); })
      : [0];
    const pCum = hasParetoItems
      ? pareto.items.map(function (item) { return Number(item.cumulativePct.toFixed(1)); })
      : [0];

    destroyChart(chartOeePareto);
    chartOeePareto = new Chart(document.getElementById('chart-oee-pareto'), {
      type: 'bar',
      data: {
        labels: pLabels,
        datasets: [
          {
            type: 'bar',
            label: 'Downtime (min)',
            data: pBars,
            backgroundColor: '#ef4444',
            borderRadius: 6,
            yAxisID: 'y'
          },
          {
            type: 'line',
            label: 'Cumulative %',
            data: pCum,
            borderColor: '#0f172a',
            backgroundColor: '#0f172a',
            borderWidth: 2,
            tension: 0.2,
            pointRadius: 4,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: {
            type: 'linear',
            position: 'left',
            beginAtZero: true,
            title: { display: true, text: 'Minutes' }
          },
          y1: {
            type: 'linear',
            position: 'right',
            min: 0,
            max: 100,
            grid: { drawOnChartArea: false },
            title: { display: true, text: 'Cumulative %' }
          }
        }
      }
    });

    const brkScale = pareto.csvBreakdown > 0 ? (pareto.manualBreakdown / pareto.csvBreakdown) : 0;
    const chgScale = pareto.csvChangeover > 0 ? (pareto.manualChangeover / pareto.csvChangeover) : 0;
    const paretoLines = [
      `Manual Downtime = ${pareto.manualBreakdown.toFixed(1)} (Brk) + ${pareto.manualChangeover.toFixed(1)} (Chg) = ${pareto.totalDowntimeMin.toFixed(1)} min`,
      `CSV Totals      = ${pareto.csvBreakdown.toFixed(1)} (Brk) + ${pareto.csvChangeover.toFixed(1)} (Chg) | Scale: Brk ×${brkScale.toFixed(2)}, Chg ×${chgScale.toFixed(2)}`
    ];
    if (hasParetoItems) {
      pareto.items.forEach(function (item, idx) {
        paretoLines.push(
          `${idx + 1}. ${item.reason}: ${item.minutes.toFixed(1)} min (${item.pct.toFixed(1)}%, cum ${item.cumulativePct.toFixed(1)}%)`
        );
      });
    } else {
      paretoLines.push('No unplanned downtime minutes entered.');
    }
    document.getElementById('oee-math-pareto').textContent = paretoLines.join('\n');
  }

  // ===========================================================================
  // TAB 3: BOTTLENECK FINDER
  // ===========================================================================

  function renderBottleneck(bnRes, plannedTime) {
    setInputValueSafe('bn-demand', state.shiftDemand);
    document.getElementById('bn-takt-display').textContent =
      `${bnRes.taktMin.toFixed(3)} min (${(bnRes.taktMin * 60).toFixed(1)} s)`;

    const tbody = document.getElementById('bn-station-tbody');
    tbody.innerHTML = bnRes.rows.map(function (r, idx) {
      const isBn = r.name === bnRes.bottleneck.name;
      const overTakt = r.cycleMin > bnRes.taktMin;
      return `
        <tr class="${isBn ? 'row-bottleneck' : ''}">
          <td class="font-medium text-slate-900">${escapeHtml(r.name)}</td>
          <td>
            <input type="number" min="0.1" step="0.05" value="${r.cycleMin}" data-st-idx="${idx}" class="bn-ct-input input-sm w-20" />
          </td>
          <td class="font-mono tabular-nums ${overTakt ? 'font-bold text-rose-700' : 'text-slate-700'}">${r.utilPct.toFixed(1)}%</td>
          <td>
            ${isBn ? '<span class="badge badge-bn">BOTTLENECK</span>'
              : overTakt ? '<span class="badge badge-over-takt">OVER TAKT</span>'
              : '<span class="badge badge-ok">OK</span>'}
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.bn-ct-input').forEach(function (inp) {
      inp.addEventListener('change', function () {
        const i = Number(inp.dataset.stIdx);
        const val = Calc.parseFiniteNum(inp.value);
        if (val !== null && val > 0) {
          state.stations[i].cycleMin = val;
          renderAll();
        }
      });
    });

    document.getElementById('bn-math-panel').textContent = [
      `Takt Time               = Planned Time / Shift Demand = ${plannedTime.toFixed(1)} min / ${state.shiftDemand} units = ${bnRes.taktMin.toFixed(3)} min/unit (${(bnRes.taktMin * 60).toFixed(1)} sec)`,
      `Bottleneck Station      = argmax(Cycle Time) = ${bnRes.bottleneck.name} at ${bnRes.bottleneck.cycleMin.toFixed(2)} min/unit`,
      `Bottleneck Utilization  = (CT / Takt) × 100% = (${bnRes.bottleneck.cycleMin.toFixed(2)} / ${bnRes.taktMin.toFixed(3)}) × 100% = ${bnRes.bottleneck.utilPct.toFixed(1)}%`,
      `Max Line Capacity       = Planned Time / Bottleneck CT = ${plannedTime.toFixed(1)} / ${bnRes.bottleneck.cycleMin.toFixed(2)} = ${bnRes.lineCap.toFixed(1)} units/shift`,
      `Shift Capacity Gap      = max(0, Demand − Max Line Cap) = ${bnRes.shortfall.toFixed(1)} units/shift`
    ].join('\n');

    destroyChart(chartBn);
    chartBn = new Chart(document.getElementById('chart-bn'), {
      type: 'bar',
      data: {
        labels: bnRes.rows.map(function (r) { return r.name; }),
        datasets: [
          {
            label: 'Station Cycle Time (min)',
            data: bnRes.rows.map(function (r) { return r.cycleMin; }),
            backgroundColor: bnRes.rows.map(function (r) {
              return r.name === bnRes.bottleneck.name ? '#e11d48'
                : r.cycleMin > bnRes.taktMin ? '#f59e0b' : '#0f172a';
            }),
            borderRadius: 6
          },
          {
            type: 'line',
            label: `Takt Time (${bnRes.taktMin.toFixed(2)} min)`,
            data: bnRes.rows.map(function () { return Number(bnRes.taktMin.toFixed(3)); }),
            borderColor: '#2563eb',
            borderWidth: 2,
            borderDash: [6, 4],
            pointRadius: 0
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { beginAtZero: true, title: { display: true, text: 'Minutes / Unit' } } }
      }
    });
  }

  // ===========================================================================
  // TAB 4: LINE BALANCING (RPW - SKILL 06)
  // ===========================================================================

  function renderRPW(rpwRes) {
    setInputValueSafe('rpw-takt', state.rpwTaktSec);
    document.getElementById('rpw-val-n').textContent = `${rpwRes.nActual} / ${rpwRes.nMin}`;
    document.getElementById('rpw-val-eff').textContent = (rpwRes.efficiency * 100).toFixed(1) + '%';
    document.getElementById('rpw-val-delay').textContent = (rpwRes.balanceDelay * 100).toFixed(1) + '%';
    document.getElementById('rpw-val-si').textContent = rpwRes.smoothnessIndex.toFixed(1) + 's';

    const rpwMap = new Map(rpwRes.rpwList.map(function (t) { return [t.id, t.rpw]; }));
    const tbody = document.getElementById('rpw-tasks-tbody');
    tbody.innerHTML = state.rpwTasks.map(function (t, idx) {
      return `
        <tr>
          <td class="font-mono font-bold text-slate-900">${escapeHtml(t.id)}</td>
          <td>
            <input type="number" min="1" step="1" value="${t.time}" data-rpw-idx="${idx}" class="rpw-time-inp input-sm w-14" />
          </td>
          <td>
            <input type="text" value="${escapeHtml((t.preds || []).join(','))}" data-rpw-idx="${idx}" placeholder="none" class="rpw-pred-inp input-sm w-24" />
          </td>
          <td class="font-mono text-slate-600 tabular-nums">${rpwMap.get(t.id) || t.time}</td>
          <td style="text-align:right;">
            <button type="button" data-rpw-del="${idx}" class="rpw-del-btn" title="Remove task">×</button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.rpw-time-inp').forEach(function (inp) {
      inp.addEventListener('change', function () {
        const i = Number(inp.dataset.rpwIdx);
        const v = Calc.parseFiniteNum(inp.value);
        if (v !== null && v > 0) {
          state.rpwTasks[i].time = v;
          renderAll();
        }
      });
    });

    tbody.querySelectorAll('.rpw-pred-inp').forEach(function (inp) {
      inp.addEventListener('change', function () {
        const i = Number(inp.dataset.rpwIdx);
        state.rpwTasks[i].preds = inp.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
        renderAll();
      });
    });

    tbody.querySelectorAll('.rpw-del-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (state.rpwTasks.length <= 2) {
          showToast('Keep at least 2 tasks.');
          return;
        }
        const i = Number(btn.dataset.rpwDel);
        const remId = state.rpwTasks[i].id;
        state.rpwTasks.splice(i, 1);
        state.rpwTasks.forEach(function (t) {
          t.preds = (t.preds || []).filter(function (p) { return p !== remId; });
        });
        renderAll();
      });
    });

    document.getElementById('rpw-stations-list').innerHTML = rpwRes.stations.map(function (s) {
      return `
        <div class="rpw-station-row ${s.overTakt ? 'over-takt' : ''}">
          <div>
            <span class="font-bold text-slate-900">Station ${s.index}:</span>
            <span class="ml-1 font-mono text-slate-700">${s.tasks.map(function (t) { return escapeHtml(t.id) + '(' + t.time + 's)'; }).join(' + ')}</span>
          </div>
          <div class="font-mono tabular-nums ${s.overTakt ? 'font-bold text-rose-700' : 'text-slate-700'}">
            Load: ${s.load}s / ${state.rpwTaktSec}s (Idle: ${s.idle}s)
          </div>
        </div>
      `;
    }).join('');

    document.getElementById('rpw-math-panel').textContent = [
      `Total Work Content (∑t_i) = ${rpwRes.totalWork} sec | Takt Time (C) = ${state.rpwTaktSec} sec`,
      `Theoretical Min Stations  = ⌈∑t_i / Takt⌉ = ⌈${rpwRes.totalWork} / ${state.rpwTaktSec}⌉ = ${rpwRes.nMin}`,
      `Actual RPW Stations (n)   = ${rpwRes.nActual} (Controlling Cycle = ${rpwRes.cycleTime} sec)`,
      `Line Efficiency (η)       = ∑t_i / (n × C) = ${rpwRes.totalWork} / (${rpwRes.nActual} × ${rpwRes.cycleTime}) = ${(rpwRes.efficiency * 100).toFixed(2)}%`,
      `Balance Delay (1 − η)     = 1 − ${rpwRes.efficiency.toFixed(4)} = ${(rpwRes.balanceDelay * 100).toFixed(2)}%`,
      `Smoothness Index (SI)     = √(∑(ST_max − ST_j)²) = ${rpwRes.smoothnessIndex.toFixed(2)} sec`
    ].join('\n');

    destroyChart(chartRpw);
    chartRpw = new Chart(document.getElementById('chart-rpw'), {
      type: 'bar',
      data: {
        labels: rpwRes.stations.map(function (s) { return 'St ' + s.index; }),
        datasets: [
          {
            label: 'Station Load (sec)',
            data: rpwRes.stations.map(function (s) { return s.load; }),
            backgroundColor: rpwRes.stations.map(function (s) { return s.overTakt ? '#e11d48' : '#0f172a'; }),
            borderRadius: 6
          },
          {
            type: 'line',
            label: `Takt (${state.rpwTaktSec}s)`,
            data: rpwRes.stations.map(function () { return state.rpwTaktSec; }),
            borderColor: '#2563eb',
            borderWidth: 2,
            borderDash: [6, 4],
            pointRadius: 0
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: { y: { beginAtZero: true, title: { display: true, text: 'Seconds' } } }
      }
    });
  }

  // ===========================================================================
  // TAB 5: TOC PRODUCT MIX (SKILL 21)
  // ===========================================================================

  function renderTOC(tocRes) {
    setInputValueSafe('toc-cap', state.toc.bottleneckCapMin);
    setInputValueSafe('toc-oe', state.toc.operatingExpense);

    const tbody = document.getElementById('toc-products-tbody');
    tbody.innerHTML = state.toc.products.map(function (p, idx) {
      return `
        <tr>
          <td class="font-semibold text-slate-900">${escapeHtml(p.name)}</td>
          <td><input type="number" min="1" value="${p.price}" data-toc-i="${idx}" data-toc-f="price" class="toc-inp input-sm w-14" /></td>
          <td><input type="number" min="0" value="${p.tvc}" data-toc-i="${idx}" data-toc-f="tvc" class="toc-inp input-sm w-14" /></td>
          <td><input type="number" min="0" value="${p.demand}" data-toc-i="${idx}" data-toc-f="demand" class="toc-inp input-sm w-14" /></td>
          <td><input type="number" min="0.5" step="0.5" value="${p.bnMin}" data-toc-i="${idx}" data-toc-f="bnMin" class="toc-inp input-sm w-14" /></td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('.toc-inp').forEach(function (inp) {
      inp.addEventListener('change', function () {
        const i = Number(inp.dataset.tocI);
        const f = inp.dataset.tocF;
        const v = Calc.parseFiniteNum(inp.value);
        if (v !== null && v >= 0) {
          state.toc.products[i][f] = v;
          renderAll();
        }
      });
    });

    document.getElementById('toc-opt-t').textContent = '$' + tocRes.optimal.totalT.toLocaleString() + '/wk';
    document.getElementById('toc-opt-profit').textContent =
      `Net Profit (T − OE): ${tocRes.optimal.netProfit >= 0 ? '+' : '-'}$${Math.abs(tocRes.optimal.netProfit).toLocaleString()}/wk`;
    document.getElementById('toc-opt-plan').textContent =
      'Build: ' + tocRes.optimal.plan.map(function (p) { return p.name + ' = ' + p.qty; }).join(' · ');

    document.getElementById('toc-trap-t').textContent = '$' + tocRes.marginTrap.totalT.toLocaleString() + '/wk';
    document.getElementById('toc-trap-profit').textContent =
      `Net Profit (T − OE): ${tocRes.marginTrap.netProfit >= 0 ? '+' : '-'}$${Math.abs(tocRes.marginTrap.netProfit).toLocaleString()}/wk`;
    document.getElementById('toc-trap-plan').textContent =
      'Build: ' + tocRes.marginTrap.plan.map(function (p) { return p.name + ' = ' + p.qty; }).join(' · ');

    const alertEl = document.getElementById('toc-trap-alert');
    if (tocRes.trapDiff > 0) {
      const flipNote = (tocRes.marginTrap.netProfit < 0 && tocRes.optimal.netProfit > 0)
        ? ' — flipping the plant from profitable to a net loss!'
        : '.';
      alertEl.innerHTML = `<strong>Margin Trap Proven:</strong> Traditional unit-margin ranking loses <strong>$${tocRes.trapDiff.toLocaleString()}/wk</strong> compared to TOC ranking${flipNote}`;
    } else {
      alertEl.innerHTML = '<strong>No Margin Trap:</strong> Under current numbers, unit-margin ranking matches TOC ranking.';
    }

    document.getElementById('toc-math-panel').textContent = [].concat(
      tocRes.enriched.map(function (p) {
        return `${p.name.padEnd(10)} | T = $${p.price} − $${p.tvc} = $${p.throughput}/u | T/BN-Min = $${p.throughput} / ${p.bnMin}m = $${p.tPerMin.toFixed(2)}/min`;
      }),
      [
        '',
        `TOC Optimal Allocation (${state.toc.bottleneckCapMin} min cap):`
      ],
      tocRes.optimal.plan.map(function (p) {
        return `  • ${p.name}: ${p.qty} units × ${p.usedMin / (p.qty || 1) || 0}m = ${p.usedMin}m → T = $${p.tContribution.toLocaleString()}`;
      }),
      [
        `  Total TOC Throughput = $${tocRes.optimal.totalT.toLocaleString()} | Net Profit = $${tocRes.optimal.totalT.toLocaleString()} − $${state.toc.operatingExpense.toLocaleString()} = $${tocRes.optimal.netProfit.toLocaleString()}`,
        '',
        'Margin-Trap Allocation (Unit Margin order):'
      ],
      tocRes.marginTrap.plan.map(function (p) {
        return `  • ${p.name}: ${p.qty} units → ${p.usedMin}m → T = $${p.tContribution.toLocaleString()}`;
      }),
      [
        `  Total Trap Throughput = $${tocRes.marginTrap.totalT.toLocaleString()} | Net Profit = $${tocRes.marginTrap.netProfit.toLocaleString()}`,
        `  Margin Trap Penalty   = $${tocRes.trapDiff.toLocaleString()}/wk`
      ]
    ).join('\n');

    destroyChart(chartToc);
    chartToc = new Chart(document.getElementById('chart-toc'), {
      type: 'bar',
      data: {
        labels: tocRes.enriched.map(function (p) { return p.name; }),
        datasets: [
          {
            label: 'Unit Margin ($/unit)',
            data: tocRes.enriched.map(function (p) { return p.throughput; }),
            backgroundColor: '#94a3b8',
            borderRadius: 6,
            yAxisID: 'y'
          },
          {
            label: 'Throughput / BN Min ($/min)',
            data: tocRes.enriched.map(function (p) { return Number(p.tPerMin.toFixed(2)); }),
            backgroundColor: '#10b981',
            borderRadius: 6,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { type: 'linear', position: 'left', beginAtZero: true, title: { display: true, text: '$/Unit' } },
          y1: { type: 'linear', position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, title: { display: true, text: '$/BN Min' } }
        }
      }
    });
  }

  // ===========================================================================
  // TAB 7: DATA & CSV (WITH DOWNTIME_REASON SUPPORT)
  // ===========================================================================

  function renderDataTab() {
    const tbody = document.getElementById('data-preview-tbody');
    tbody.innerHTML = state.stations.map(function (s) {
      const reason = s.downtimeReason || 'None';
      return `
        <tr>
          <td class="font-sans font-medium text-slate-900">${escapeHtml(s.name)}</td>
          <td>${Number(s.cycleMin).toFixed(2)}</td>
          <td>${s.breakdownMin}</td>
          <td>${s.changeoverMin}</td>
          <td>${s.defects}</td>
          <td class="font-sans text-slate-700">${escapeHtml(reason)}</td>
        </tr>
      `;
    }).join('');

    const csvLines = ['station,cycle_time_min,breakdown_min,changeover_min,defects,downtime_reason'];
    state.stations.forEach(function (s) {
      csvLines.push([
        escapeCsvCell(s.name),
        escapeCsvCell(s.cycleMin),
        escapeCsvCell(s.breakdownMin),
        escapeCsvCell(s.changeoverMin),
        escapeCsvCell(s.defects),
        escapeCsvCell(s.downtimeReason || 'None')
      ].join(','));
    });
    document.getElementById('csv-paste-area').value = csvLines.join('\n');
  }

  function applyCsvText(text) {
    const result = Calc.parseStationCsv(text);
    if (result.error) {
      showToast(result.error);
      return;
    }
    state.stations = result.stations;
    state.oee.breakdownMin = result.stations.reduce(function (a, s) { return a + s.breakdownMin; }, 0);
    state.oee.changeoverMin = result.stations.reduce(function (a, s) { return a + s.changeoverMin; }, 0);
    state.oee.defects = result.stations.reduce(function (a, s) { return a + s.defects; }, 0);
    renderAll();
    showToast(`Imported ${result.stations.length} stations and updated OEE totals.`);
  }

  function fetchSampleCsvAndApply(isReset) {
    if (typeof fetch !== 'function') return;
    fetch(SAMPLE_CSV_URL)
      .then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.text();
      })
      .then(function (csvText) {
        const parsed = Calc.parseStationCsv(csvText);
        if (parsed.error || !parsed.stations.length) return;
        // Only apply on startup if state is still unmodified default, or always on explicit reset
        if (isReset || isUnmodifiedDefaultState(state)) {
          state.stations = parsed.stations;
          state.oee.breakdownMin = parsed.stations.reduce(function (a, s) { return a + s.breakdownMin; }, 0);
          state.oee.changeoverMin = parsed.stations.reduce(function (a, s) { return a + s.changeoverMin; }, 0);
          state.oee.defects = parsed.stations.reduce(function (a, s) { return a + s.defects; }, 0);
          renderAll();
        }
      })
      .catch(function () {
        /* Offline or file:// fallback: pre-populated getDefaultState() remains active */
      });
  }

  // ===========================================================================
  // TAB 6: IN-APP VALIDATION SUITE (TEXTBOOK BENCHMARKS)
  // ===========================================================================

  function runValidationSuite() {
    const def = getDefaultState();
    const tests = [];

    const oeeBench = Calc.computeOEE({
      shiftMin: 480,
      plannedStopMin: 30,
      breakdownMin: 45,
      changeoverMin: 25,
      idealCycleMin: 1.2,
      totalUnits: 260,
      defects: 14
    });
    const oeePass =
      Math.abs(oeeBench.A * 100 - 84.444) < 0.1 &&
      Math.abs(oeeBench.P * 100 - 82.105) < 0.1 &&
      Math.abs(oeeBench.Q * 100 - 94.615) < 0.1 &&
      Math.abs(oeeBench.OEE * 100 - 65.60) < 0.1;

    tests.push({
      id: 'TEST-01 · Skill 24 OEE Benchmark',
      pass: oeePass,
      expected: 'A = 84.4%, P = 82.1%, Q = 94.6%, OEE = 65.6% (480m shift, 30m lunch, 45m brkdn, 25m chgovr, 1.2m CT, 260u, 14 def)',
      actual: `A = ${(oeeBench.A * 100).toFixed(1)}%, P = ${(oeeBench.P * 100).toFixed(1)}%, Q = ${(oeeBench.Q * 100).toFixed(1)}%, OEE = ${(oeeBench.OEE * 100).toFixed(1)}% · Recovery = +${oeeBench.extraGoodUnits.toFixed(1)} good u/shift`,
      loadTab: 'oee'
    });

    const rpwBench = Calc.computeRPW(def.rpwTasks, 42);
    const rpwPass =
      rpwBench.totalWork === 210 &&
      rpwBench.nMin === 5 &&
      rpwBench.nActual === 6 &&
      Math.abs(rpwBench.efficiency * 100 - 83.33) < 0.1;

    tests.push({
      id: 'TEST-02 · Skill 06 RPW Line Balancing (14 Tasks, 42s Takt)',
      pass: rpwPass,
      expected: '∑t = 210s, N_min = 5, RPW Actual Stations = 6, Efficiency η = 83.3%, Balance Delay = 16.7%',
      actual: `∑t = ${rpwBench.totalWork}s, N_min = ${rpwBench.nMin}, Actual = ${rpwBench.nActual}, η = ${(rpwBench.efficiency * 100).toFixed(1)}%, Delay = ${(rpwBench.balanceDelay * 100).toFixed(1)}%`,
      loadTab: 'balancing'
    });

    const tocBench = Calc.computeTOC(def.toc);
    const tocPass =
      tocBench.optimal.totalT === 10800 &&
      tocBench.marginTrap.totalT === 7200 &&
      tocBench.optimal.netProfit === 1800 &&
      tocBench.marginTrap.netProfit === -1800;

    tests.push({
      id: 'TEST-03 · Skill 21 TOC Mix & Margin Trap (2,400 min/wk)',
      pass: tocPass,
      expected: 'TOC T = $10,800 (+$1,800 profit) vs. Margin-Trap T = $7,200 (-$1,800 loss) → $3,600/wk gap',
      actual: `TOC T = $${tocBench.optimal.totalT.toLocaleString()} ($${tocBench.optimal.netProfit.toLocaleString()}), Trap T = $${tocBench.marginTrap.totalT.toLocaleString()} ($${tocBench.marginTrap.netProfit.toLocaleString()}), Gap = $${tocBench.trapDiff.toLocaleString()}`,
      loadTab: 'toc'
    });

    const passCount = tests.filter(function (t) { return t.pass; }).length;
    const badge = document.getElementById('nav-val-badge');
    badge.textContent = `${passCount}/${tests.length}`;
    badge.className = 'nav-val-badge ' + (passCount === tests.length ? 'pass' : 'fail');

    document.getElementById('validation-results').innerHTML = tests.map(function (t) {
      return `
        <div class="test-case" data-status="${t.pass ? 'pass' : 'fail'}">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="${t.pass ? 'badge-pass' : 'badge-fail'}">${t.pass ? 'PASS' : 'FAIL'}</span>
              <span class="text-xs font-bold text-slate-900">${escapeHtml(t.id)}</span>
            </div>
            <button type="button" data-goto="${escapeHtml(t.loadTab)}" class="val-goto-btn link-blue">Inspect Module →</button>
          </div>
          <div class="test-trace">
            <div><span class="font-bold text-slate-500">Expected:</span> ${escapeHtml(t.expected)}</div>
            <div><span class="font-bold text-slate-500">Computed:</span> ${escapeHtml(t.actual)}</div>
          </div>
        </div>
      `;
    }).join('');

    document.querySelectorAll('.val-goto-btn').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.dataset.goto);
      });
    });
  }

  // ===========================================================================
  // PRINT SUMMARY
  // ===========================================================================

  function renderPrintSummary(oeeRes, bnRes, rpwRes, tocRes) {
    document.getElementById('print-date').textContent = new Date().toISOString().slice(0, 10);
    document.getElementById('print-kpi-grid').innerHTML = `
      <div class="print-kpi-box"><div class="text-10 uppercase text-slate-500">Line OEE</div><div class="font-mono text-sm font-bold">${(oeeRes.OEE * 100).toFixed(1)}%</div></div>
      <div class="print-kpi-box"><div class="text-10 uppercase text-slate-500">Constraint</div><div class="text-xs font-bold">${escapeHtml(bnRes.bottleneck.name)} (${bnRes.bottleneck.utilPct.toFixed(0)}%)</div></div>
      <div class="print-kpi-box"><div class="text-10 uppercase text-slate-500">RPW Efficiency</div><div class="font-mono text-sm font-bold">${(rpwRes.efficiency * 100).toFixed(1)}% (${rpwRes.nActual} st)</div></div>
      <div class="print-kpi-box"><div class="text-10 uppercase text-slate-500">TOC Gain</div><div class="font-mono text-sm font-bold">+$${tocRes.trapDiff.toLocaleString()}/wk</div></div>
    `;
    document.getElementById('print-findings').innerHTML = document.getElementById('diagnosis-list').innerHTML;
    document.getElementById('print-oee-summary').textContent =
      `Planned: ${oeeRes.plannedTime}m | Run: ${oeeRes.runTime}m | A=${(oeeRes.A * 100).toFixed(1)}% P=${(oeeRes.P * 100).toFixed(1)}% Q=${(oeeRes.Q * 100).toFixed(1)}%\n` +
      `Takt: ${bnRes.taktMin.toFixed(2)}m | Bottleneck CT: ${bnRes.bottleneck.cycleMin.toFixed(2)}m | Cap: ${Math.floor(bnRes.lineCap)} u/shift`;
  }

  // ===========================================================================
  // NAVIGATION & EVENT WIRING
  // ===========================================================================

  function switchTab(tabId) {
    document.querySelectorAll('.tab-panel').forEach(function (p) {
      p.classList.add('hidden');
    });
    document.querySelectorAll('.tab-btn').forEach(function (b) {
      b.classList.remove('active');
    });
    const panel = document.getElementById('tab-' + tabId);
    const btn = document.querySelector('.tab-btn[data-tab="' + tabId + '"]');
    if (panel) panel.classList.remove('hidden');
    if (btn) btn.classList.add('active');
  }

  document.querySelectorAll('.tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      switchTab(btn.dataset.tab);
    });
  });

  // Required OEE inputs (7)
  const oeeFieldMap = {
    'oee-shift': 'shiftMin',
    'oee-planned-stop': 'plannedStopMin',
    'oee-breakdown': 'breakdownMin',
    'oee-changeover': 'changeoverMin',
    'oee-ideal-ct': 'idealCycleMin',
    'oee-total-units': 'totalUnits',
    'oee-defects': 'defects'
  };
  Object.entries(oeeFieldMap).forEach(function (entry) {
    const id = entry[0];
    const key = entry[1];
    document.getElementById(id).addEventListener('input', function (e) {
      const v = Calc.parseFiniteNum(e.target.value);
      if (v !== null && v >= 0) {
        state.oee[key] = v;
        renderAll();
      }
    });
  });

  // Optional OEE Six Big Losses split inputs (4) — empty string clears back to null
  const oeeOptionalFieldMap = {
    'oee-minor-stops': 'minorStopsMin',
    'oee-reduced-speed': 'reducedSpeedMin',
    'oee-startup-rejects': 'startupRejects',
    'oee-production-rejects': 'productionRejects'
  };
  Object.entries(oeeOptionalFieldMap).forEach(function (entry) {
    const id = entry[0];
    const key = entry[1];
    document.getElementById(id).addEventListener('input', function (e) {
      const raw = e.target.value.trim();
      if (raw === '') {
        state.oee[key] = null;
        renderAll();
        return;
      }
      const v = Calc.parseFiniteNum(raw);
      if (v !== null && v >= 0) {
        state.oee[key] = v;
        renderAll();
      }
    });
  });

  // Bottleneck demand
  document.getElementById('bn-demand').addEventListener('input', function (e) {
    const v = Calc.parseFiniteNum(e.target.value);
    if (v !== null && v > 0) {
      state.shiftDemand = Math.trunc(v);
      renderAll();
    }
  });

  // RPW takt & add task
  document.getElementById('rpw-takt').addEventListener('input', function (e) {
    const v = Calc.parseFiniteNum(e.target.value);
    if (v !== null && v > 0) {
      state.rpwTaktSec = v;
      renderAll();
    }
  });

  document.getElementById('btn-rpw-add').addEventListener('click', function () {
    const nextNum = state.rpwTasks.length + 1;
    const lastId = state.rpwTasks.length ? state.rpwTasks[state.rpwTasks.length - 1].id : null;
    state.rpwTasks.push({ id: 'T' + nextNum, time: 10, preds: lastId ? [lastId] : [] });
    renderAll();
    showToast('Added task T' + nextNum + '.');
  });

  // TOC cap & OE
  document.getElementById('toc-cap').addEventListener('input', function (e) {
    const v = Calc.parseFiniteNum(e.target.value);
    if (v !== null && v > 0) {
      state.toc.bottleneckCapMin = v;
      renderAll();
    }
  });

  document.getElementById('toc-oe').addEventListener('input', function (e) {
    const v = Calc.parseFiniteNum(e.target.value);
    if (v !== null && v >= 0) {
      state.toc.operatingExpense = v;
      renderAll();
    }
  });

  // CSV & Buttons
  document.getElementById('csv-file-input').addEventListener('change', function (e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      applyCsvText(String(reader.result || ''));
    };
    reader.readAsText(file);
  });

  document.getElementById('btn-apply-csv').addEventListener('click', function () {
    applyCsvText(document.getElementById('csv-paste-area').value);
  });

  document.getElementById('btn-download-csv').addEventListener('click', function () {
    const text = document.getElementById('csv-paste-area').value;
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'automotive_5station_sample.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Downloaded sample CSV.');
  });

  document.getElementById('btn-reset-sample').addEventListener('click', function () {
    state = getDefaultState();
    renderAll();
    fetchSampleCsvAndApply(true);
    showToast('Reset to 5-station automotive sample dataset.');
  });

  document.getElementById('btn-print-report').addEventListener('click', function () {
    window.print();
  });

  document.getElementById('btn-rerun-tests').addEventListener('click', function () {
    runValidationSuite();
    showToast('Re-ran all 3 textbook benchmark tests.');
  });

  // Init
  window.addEventListener('DOMContentLoaded', function () {
    renderTriage();
    renderAll();
    if (isUnmodifiedDefaultState(state)) {
      fetchSampleCsvAndApply(false);
    }
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }
})();
