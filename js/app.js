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
  const Rules = window.LineDiagRules;
  if (!Calc || !Rules) {
    throw new Error('LineDiagCalc or LineDiagRules failed to load before js/app.js');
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
      bnAvailableSec: 27000,
      shiftDemand: 320,
      stations: [
        {
          name: 'S1 Stamping Press',
          cycleMin: 1.15,
          cycleSec: 69,
          breakdownMin: 18,
          changeoverMin: 15,
          defects: 3,
          downtimeReason: 'Die Jam & Tooling Setup'
        },
        {
          name: 'S2 CNC Drilling',
          cycleMin: 1.55,
          cycleSec: 93,
          breakdownMin: 22,
          changeoverMin: 10,
          defects: 5,
          downtimeReason: 'Spindle Tool Breakage & Fixture Change'
        },
        {
          name: 'S3 Robotic Weld',
          cycleMin: 1.20,
          cycleSec: 72,
          breakdownMin: 5,
          changeoverMin: 0,
          defects: 2,
          downtimeReason: 'Weld Tip Fouling Fault'
        },
        {
          name: 'S4 Deburr & Wash',
          cycleMin: 0.95,
          cycleSec: 57,
          breakdownMin: 0,
          changeoverMin: 0,
          defects: 1,
          downtimeReason: 'None'
        },
        {
          name: 'S5 Final QC & Pack',
          cycleMin: 1.10,
          cycleSec: 66,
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
      },
      kanban: {
        shiftDemand: 480,
        shiftHours: 8,
        leadTimeHours: 4,
        binSize: 30,
        safetyFactorPct: 15
      },
      littlesLaw: {
        throughput: 60,
        wipBefore: 600,
        wipAfter: 240
      },
      smed: {
        changeoversPerDay: 4,
        workingDaysPerYear: 250,
        tasks: [
          { name: 'Fetch die and tools', minutes: 12, tag: 'External' },
          { name: 'Pre-heat die', minutes: 24, tag: 'External' },
          { name: 'Stage bolts/clamps/material', minutes: 12, tag: 'External' },
          { name: 'Preset die height gauge', minutes: 8, tag: 'External' },
          { name: 'Remove old die', minutes: 3, tag: 'Internal' },
          { name: 'Clean bolster', minutes: 2, tag: 'Internal' },
          { name: 'Position new die', minutes: 2, tag: 'Internal' },
          { name: 'Clamp with bolts', minutes: 6, tag: 'Internal' },
          { name: 'Trial runs and adjustments', minutes: 5, tag: 'Internal' },
          { name: 'First-piece inspection', minutes: 1, tag: 'Internal' }
        ],
        improvements: [
          { taskIndex: 7, taskName: 'Clamp with bolts', newMinutes: 1, note: 'Quarter-turn cam locks' },
          { taskIndex: 8, taskName: 'Trial runs and adjustments', newMinutes: 0, note: 'Positive stop pins' }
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
      const next = Object.assign({}, s);
      if (next.downtimeReason === undefined) {
        const matchedReason = defaultReasonByName.get(next.name);
        next.downtimeReason = matchedReason !== undefined ? matchedReason : 'None';
      }
      if (typeof next.cycleSec !== 'number' && typeof next.cycleMin === 'number') {
        next.cycleSec = Math.round(next.cycleMin * 60 * 1e6) / 1e6;
      }
      if (typeof next.cycleMin !== 'number' && typeof next.cycleSec === 'number') {
        next.cycleMin = next.cycleSec / 60;
      }
      return next;
    });

    if (typeof parsed.bnAvailableSec !== 'number' || parsed.bnAvailableSec <= 0) {
      parsed.bnAvailableSec = def.bnAvailableSec;
    }
    if (typeof parsed.shiftDemand !== 'number') {
      parsed.shiftDemand = def.shiftDemand;
    }
    if (typeof parsed.rpwTaktSec !== 'number') {
      parsed.rpwTaktSec = def.rpwTaktSec;
    }
    if (!parsed.kanban || typeof parsed.kanban !== 'object') {
      parsed.kanban = def.kanban;
    } else {
      parsed.kanban = Object.assign({}, def.kanban, parsed.kanban);
    }
    if (!parsed.littlesLaw || typeof parsed.littlesLaw !== 'object') {
      parsed.littlesLaw = def.littlesLaw;
    } else {
      parsed.littlesLaw = Object.assign({}, def.littlesLaw, parsed.littlesLaw);
    }
    if (!parsed.smed || typeof parsed.smed !== 'object' || !Array.isArray(parsed.smed.tasks)) {
      parsed.smed = def.smed;
    } else {
      parsed.smed = Object.assign({}, def.smed, parsed.smed);
      if (!Array.isArray(parsed.smed.improvements)) {
        parsed.smed.improvements = def.smed.improvements;
      }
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
  // SYMPTOM TRIAGE RENDERING (POWERED BY js/rules.js)
  // ===========================================================================

  let activeTriageId = null;
  let triageAnswers = {};

  function applyTriagePrefills(prefills) {
    if (!prefills || typeof prefills !== 'object') return;
    if (typeof prefills.bnAvailableSec === 'number' && prefills.bnAvailableSec > 0) {
      state.bnAvailableSec = prefills.bnAvailableSec;
    }
    if (typeof prefills.shiftDemand === 'number' && prefills.shiftDemand > 0) {
      state.shiftDemand = prefills.shiftDemand;
    }
    if (typeof prefills.rpwTaktSec === 'number' && prefills.rpwTaktSec > 0) {
      state.rpwTaktSec = prefills.rpwTaktSec;
    }
    if (prefills.kanban && typeof prefills.kanban === 'object') {
      state.kanban = Object.assign({}, state.kanban, prefills.kanban);
    }
    if (prefills.littlesLaw && typeof prefills.littlesLaw === 'object') {
      state.littlesLaw = Object.assign({}, state.littlesLaw, prefills.littlesLaw);
    }
  }

  function getTriageContext() {
    const oeeRes = Calc.computeOEE(state.oee);
    const bnRes = Calc.computeBottleneck({
      availableTimeSec: state.bnAvailableSec,
      demand: state.shiftDemand,
      stations: state.stations
    });
    return { oeeRes: oeeRes, bnRes: bnRes, state: state };
  }

  function renderTriage() {
    const container = document.getElementById('triage-symptoms');
    container.innerHTML = Rules.TRIAGE_BRANCHES.map(function (b) {
      const isSel = activeTriageId === b.id;
      return `
        <button type="button" data-triage="${escapeHtml(b.id)}" class="triage-choice ${isSel ? 'selected' : ''}">
          <div>
            <div class="text-xs font-semibold">${escapeHtml(b.title)}</div>
            <div class="text-10 ${isSel ? 'text-slate-300' : 'text-slate-500'}">${escapeHtml(b.shortHint || '')}</div>
          </div>
          <span class="font-mono text-10 ${isSel ? 'text-slate-300' : 'text-slate-400'}">→</span>
        </button>
      `;
    }).join('');

    container.querySelectorAll('.triage-choice').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeTriageId = btn.dataset.triage;
        triageAnswers = {};
        renderTriage();
        renderTriageQuestions();
      });
    });
  }

  function updateTriageRecommendation(branch) {
    const routeCard = document.getElementById('triage-route-card');
    const answeredCount = Object.keys(triageAnswers).length;
    if (answeredCount < 1) {
      routeCard.classList.add('hidden');
      return;
    }
    const route = Rules.resolveTriageRoute(branch.id, triageAnswers, getTriageContext());
    if (!route) {
      routeCard.classList.add('hidden');
      return;
    }
    document.getElementById('triage-method-path').textContent = route.pathLabel;
    document.getElementById('triage-method-name').textContent = route.methodName;
    document.getElementById('triage-route-text').textContent = route.why;
    document.getElementById('triage-prefill-note').textContent = route.prefillSummary || '';
    routeCard.classList.remove('hidden');

    document.getElementById('triage-go-btn').onclick = function () {
      applyTriagePrefills(route.prefills);
      renderAll();
      switchTab(route.targetTab);
      showToast('Opened ' + route.methodName + '.');
    };
  }

  function renderTriageQuestions() {
    const box = document.getElementById('triage-questions-box');
    const branch = Rules.TRIAGE_BRANCHES.find(function (b) { return b.id === activeTriageId; });
    if (!branch) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    document.getElementById('triage-selected-title').textContent = branch.title;
    document.getElementById('triage-method-path').textContent = 'Answer 2–3 quick checks';

    const qList = document.getElementById('triage-questions-list');
    qList.innerHTML = branch.questions.map(function (q, idx) {
      const prev = triageAnswers[idx];
      return `
        <div class="triage-question-row">
          <span class="text-xs text-slate-700">${idx + 1}. ${escapeHtml(q)}</span>
          <div class="flex shrink-0 gap-2">
            <button type="button" data-q="${idx}" data-ans="yes" class="triage-ans ${prev === 'yes' ? 'selected' : ''}">Yes</button>
            <button type="button" data-q="${idx}" data-ans="no" class="triage-ans ${prev === 'no' ? 'selected' : ''}">No</button>
          </div>
        </div>
      `;
    }).join('');

    updateTriageRecommendation(branch);

    qList.querySelectorAll('.triage-ans').forEach(function (btn) {
      btn.addEventListener('click', function () {
        const qIdx = btn.dataset.q;
        triageAnswers[qIdx] = btn.dataset.ans;
        qList.querySelectorAll('.triage-ans[data-q="' + qIdx + '"]').forEach(function (b) {
          b.classList.remove('selected');
        });
        btn.classList.add('selected');
        updateTriageRecommendation(branch);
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
  let chartKb = null;
  let chartLl = null;
  let chartSmed = null;

  function destroyChart(ch) {
    if (ch) ch.destroy();
  }

  function createHorizontalRulePlugin(pluginId, targetValue, strokeColor) {
    return {
      id: pluginId,
      afterDatasetsDraw: function (chart) {
        if (!(targetValue > 0)) return;
        const yScale = chart.scales && chart.scales.y;
        const area = chart.chartArea;
        if (!yScale || !area) return;
        const yPx = yScale.getPixelForValue(targetValue);
        if (yPx < area.top - 2 || yPx > area.bottom + 2) return;
        const ctx = chart.ctx;
        ctx.save();
        ctx.beginPath();
        ctx.setLineDash([6, 4]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = strokeColor || '#2563eb';
        ctx.moveTo(area.left, yPx);
        ctx.lineTo(area.right, yPx);
        ctx.stroke();
        ctx.restore();
      }
    };
  }

  function buildParetoChartConfig(pareto) {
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

    return {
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
    };
  }

  function isBottleneckRowResult(bnRes, idx, r) {
    return idx === bnRes.bottleneckIndex ||
      (bnRes.bottleneck.cycleSec > 0 && Math.abs(r.cycleSec - bnRes.bottleneck.cycleSec) < 1e-9);
  }

  function buildBottleneckChartConfig(bnRes) {
    const bnTaktRulePlugin = createHorizontalRulePlugin('bnTaktRule', bnRes.taktSec, '#2563eb');
    const yMax = Math.max(bnRes.taktSec, bnRes.bottleneck.cycleSec, 1);

    return {
      type: 'bar',
      data: {
        labels: bnRes.rows.map(function (r) { return r.name; }),
        datasets: [
          {
            label: 'Station Cycle Time (s)',
            data: bnRes.rows.map(function (r) { return Number(r.cycleSec.toFixed(2)); }),
            backgroundColor: bnRes.rows.map(function (r, idx) {
              return isBottleneckRowResult(bnRes, idx, r) ? '#e11d48'
                : r.overTakt ? '#f59e0b' : '#0f172a';
            }),
            borderColor: bnRes.rows.map(function (r, idx) {
              return isBottleneckRowResult(bnRes, idx, r) ? '#9f1239'
                : r.overTakt ? '#b45309' : '#0f172a';
            }),
            borderWidth: bnRes.rows.map(function (r, idx) {
              return isBottleneckRowResult(bnRes, idx, r) ? 2 : 0;
            }),
            borderRadius: 6
          },
          {
            type: 'line',
            label: `Takt Line (${bnRes.taktSec.toFixed(1)} s)`,
            data: bnRes.rows.map(function () { return Number(bnRes.taktSec.toFixed(2)); }),
            borderColor: '#2563eb',
            backgroundColor: '#2563eb',
            borderWidth: 0,
            borderDash: [6, 4],
            pointRadius: 0,
            pointHoverRadius: 4
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          tooltip: {
            callbacks: {
              afterLabel: function (ctx) {
                if (ctx.datasetIndex !== 0) return '';
                const row = bnRes.rows[ctx.dataIndex];
                if (!row) return '';
                const tag = isBottleneckRowResult(bnRes, ctx.dataIndex, row) ? ' · BOTTLENECK' : '';
                return `Util: ${row.utilPct.toFixed(1)}% · Cap: ${row.capPerShift} u${tag}`;
              }
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            suggestedMax: Math.ceil(yMax * 1.15),
            title: { display: true, text: 'Seconds / Unit' }
          }
        }
      },
      plugins: [bnTaktRulePlugin]
    };
  }

  function buildRPWChartConfig(rpwRes) {
    const maxLoad = rpwRes.stations.reduce(function (m, s) { return Math.max(m, s.load); }, 0);
    const rpwTaktRulePlugin = createHorizontalRulePlugin('rpwTaktRule', state.rpwTaktSec, '#2563eb');
    const rpwYMax = Math.max(state.rpwTaktSec, maxLoad, 1);

    return {
      type: 'bar',
      data: {
        labels: rpwRes.stations.map(function (s) { return 'St ' + s.index; }),
        datasets: [
          {
            label: 'Station Load (s)',
            data: rpwRes.stations.map(function (s) { return s.load; }),
            backgroundColor: rpwRes.stations.map(function (s) { return s.overTakt ? '#e11d48' : '#0f172a'; }),
            borderRadius: 6
          },
          {
            type: 'line',
            label: `Takt (${state.rpwTaktSec}s)`,
            data: rpwRes.stations.map(function () { return state.rpwTaktSec; }),
            borderColor: '#2563eb',
            backgroundColor: '#2563eb',
            borderWidth: 0,
            borderDash: [6, 4],
            pointRadius: 0,
            pointHoverRadius: 4
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          tooltip: {
            callbacks: {
              afterLabel: function (ctx) {
                if (ctx.datasetIndex !== 0) return '';
                const st = rpwRes.stations[ctx.dataIndex];
                if (!st) return '';
                const taskList = st.tasks.map(function (t) { return t.id; }).join(', ');
                return `Tasks: ${taskList} · Idle: ${st.idle}s`;
              }
            }
          }
        },
        scales: {
          y: {
            beginAtZero: true,
            suggestedMax: Math.ceil(rpwYMax * 1.15),
            title: { display: true, text: 'Seconds' }
          }
        }
      },
      plugins: [rpwTaktRulePlugin]
    };
  }

  function renderOffscreenChartDataUrl(chartConfig) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 420;
      canvas.height = 190;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      const cfg = {
        type: chartConfig.type,
        data: chartConfig.data,
        options: Object.assign({}, chartConfig.options || {}, {
          responsive: false,
          maintainAspectRatio: false,
          animation: false,
          devicePixelRatio: 2
        }),
        plugins: chartConfig.plugins || []
      };
      const ch = new Chart(ctx, cfg);
      const dataUrl = ch.toBase64Image('image/png', 1);
      ch.destroy();
      return dataUrl;
    } catch (e) {
      return '';
    }
  }

  // ===========================================================================
  // MASTER RENDER PIPELINE
  // ===========================================================================

  function renderAll() {
    const oeeRes = Calc.computeOEE(state.oee);
    const bnRes = Calc.computeBottleneck({
      availableTimeSec: state.bnAvailableSec,
      demand: state.shiftDemand,
      stations: state.stations
    });
    const rpwRes = Calc.computeRPW(state.rpwTasks, state.rpwTaktSec);
    const tocRes = Calc.computeTOC(state.toc);
    const kbRes = Calc.computeKanban(state.kanban);
    const llBefore = Calc.computeLittlesLaw({ throughput: state.littlesLaw.throughput, wip: state.littlesLaw.wipBefore });
    const llAfter = Calc.computeLittlesLaw({ throughput: state.littlesLaw.throughput, wip: state.littlesLaw.wipAfter });
    const smedRes = Calc.computeSMED(state.smed);

    // 1. Top KPI Strip
    document.getElementById('kpi-oee').textContent = (oeeRes.OEE * 100).toFixed(1) + '%';
    document.getElementById('kpi-oee-sub').textContent =
      `A ${(oeeRes.A * 100).toFixed(1)}% · P ${(oeeRes.P * 100).toFixed(1)}% · Q ${(oeeRes.Q * 100).toFixed(1)}%`;

    document.getElementById('kpi-bn').textContent = bnRes.bottleneck.name;
    document.getElementById('kpi-bn-sub').textContent =
      `${bnRes.bottleneck.cycleSec.toFixed(1)}s vs ${bnRes.taktSec.toFixed(1)}s Takt (${bnRes.bottleneck.utilPct.toFixed(1)}%)`;

    document.getElementById('kpi-eff').textContent = (rpwRes.efficiency * 100).toFixed(1) + '%';
    document.getElementById('kpi-eff-sub').textContent =
      `${rpwRes.nActual} stations · Delay ${(rpwRes.balanceDelay * 100).toFixed(1)}%`;

    document.getElementById('kpi-toc').textContent = '+$' + Number(tocRes.trapDiff.toFixed(2)).toLocaleString() + '/wk';
    document.getElementById('kpi-toc-sub').textContent =
      `Optimal T = $${Number(tocRes.optimal.totalT.toFixed(2)).toLocaleString()}/wk`;

    // 2. Tabs & Print
    renderDiagnosis(oeeRes, bnRes, rpwRes, tocRes);
    renderOEE(oeeRes);
    renderBottleneck(bnRes);
    renderRPW(rpwRes);
    renderTOC(tocRes);
    renderKanban(kbRes);
    renderLittlesLaw(llBefore, llAfter);
    renderSMED(smedRes);
    renderDataTab();
    runValidationSuite();
    renderPrintSummary(oeeRes, bnRes, rpwRes, tocRes, kbRes, llBefore, llAfter, smedRes);

    saveState();
  }

  function renderDiagnosis(oeeRes, bnRes, rpwRes, tocRes) {
    const findings = Rules.generateDiagnosisFindings({
      oeeInput: state.oee,
      oeeRes: oeeRes,
      bnRes: bnRes,
      rpwRes: rpwRes,
      tocRes: tocRes,
      shiftDemand: state.shiftDemand,
      rpwTaktSec: state.rpwTaktSec
    });

    const listEl = document.getElementById('diagnosis-list');
    listEl.innerHTML = findings.map(function (f, i) {
      return `
        <article class="finding-card" data-finding-id="${escapeHtml(f.id)}">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-xs font-bold text-slate-900">${i + 1}. ${escapeHtml(f.title)}</h3>
            <div class="flex items-center gap-2">
              <span class="badge ${f.badgeClass}">${escapeHtml(f.severity)}</span>
              <button type="button" data-diag-tab="${escapeHtml(f.targetTab)}" class="link-blue no-print">Open Module →</button>
            </div>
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
              <div class="text-10 font-bold uppercase text-emerald-900">Estimated Gain (units/shift)</div>
              <p class="mt-0-5 font-semibold text-emerald-950">${escapeHtml(f.gain)}</p>
            </div>
          </div>
        </article>
      `;
    }).join('');

    listEl.querySelectorAll('[data-diag-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchTab(btn.dataset.diagTab);
      });
    });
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

    destroyChart(chartOeePareto);
    chartOeePareto = new Chart(document.getElementById('chart-oee-pareto'), buildParetoChartConfig(pareto));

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

  function buildBottleneckStatusBadge(isBn, overTakt) {
    if (isBn) return '<span class="badge badge-bn">BOTTLENECK</span>';
    if (overTakt) return '<span class="badge badge-over-takt">OVER TAKT</span>';
    return '<span class="badge badge-ok">OK</span>';
  }

  function renderBottleneck(bnRes) {
    setInputValueSafe('bn-available-sec', state.bnAvailableSec);
    setInputValueSafe('bn-demand', state.shiftDemand);

    // 1. Bottleneck KPI Cards
    document.getElementById('bn-val-takt').textContent = bnRes.taktSec.toFixed(1) + ' s';
    document.getElementById('bn-val-takt-sub').textContent =
      `${bnRes.taktMin.toFixed(3)} min/unit`;

    document.getElementById('bn-val-station').textContent = bnRes.bottleneck.name;
    const tieLabel = bnRes.tiedBottlenecks && bnRes.tiedBottlenecks.length > 1
      ? ` (tie ×${bnRes.tiedBottlenecks.length})`
      : '';
    document.getElementById('bn-val-station-ct').textContent =
      `${bnRes.bottleneck.cycleSec.toFixed(1)} s (${bnRes.bottleneck.cycleMin.toFixed(2)} m)${tieLabel}`;

    const utilEl = document.getElementById('bn-val-util');
    utilEl.textContent = bnRes.bottleneck.utilPct.toFixed(1) + '%';
    utilEl.className = 'kpi-value-sm tabular-nums ' +
      (bnRes.bottleneck.utilPct > 100 ? 'text-rose-700' : 'text-emerald-700');
    document.getElementById('bn-val-util-sub').textContent =
      bnRes.bottleneck.utilPct > 100 ? 'Exceeds Takt (>100%)' : 'Within Takt';

    document.getElementById('bn-val-cap').textContent = `${bnRes.shiftCapacity} units`;
    const gapEl = document.getElementById('bn-val-gap');
    if (bnRes.capacityGap > 0) {
      gapEl.textContent = `Gap: ${bnRes.capacityGap} units short`;
      gapEl.className = 'kpi-sub font-mono tabular-nums text-rose-300';
    } else if (bnRes.capacityGap < 0) {
      gapEl.textContent = `Surplus: ${Math.abs(bnRes.capacityGap)} units`;
      gapEl.className = 'kpi-sub font-mono tabular-nums text-emerald-300';
    } else {
      gapEl.textContent = 'Gap: 0 units (Balanced)';
      gapEl.className = 'kpi-sub font-mono tabular-nums text-slate-300';
    }

    // 2. Station Table (patch in place if user is actively typing in a row to keep focus)
    const tbody = document.getElementById('bn-station-tbody');
    const editingInTable = document.activeElement && tbody.contains(document.activeElement);
    const existingRows = tbody.querySelectorAll('tr[data-bn-row]');
    const isBnRow = function (idx, r) {
      return idx === bnRes.bottleneckIndex ||
        (bnRes.bottleneck.cycleSec > 0 && Math.abs(r.cycleSec - bnRes.bottleneck.cycleSec) < 1e-9);
    };

    if (editingInTable && existingRows.length === bnRes.rows.length) {
      bnRes.rows.forEach(function (r, idx) {
        const tr = existingRows[idx];
        const isBn = isBnRow(idx, r);
        tr.className = isBn ? 'row-bottleneck' : '';
        const utilCell = tr.querySelector('.bn-row-util');
        utilCell.textContent = r.utilPct.toFixed(1) + '%';
        utilCell.className = 'bn-row-util font-mono tabular-nums ' +
          (r.overTakt ? 'font-bold text-rose-700' : 'text-slate-700');
        tr.querySelector('.bn-row-cap').textContent = String(r.capPerShift);
        tr.querySelector('.bn-row-status').innerHTML = buildBottleneckStatusBadge(isBn, r.overTakt);
      });
    } else {
      tbody.innerHTML = bnRes.rows.map(function (r, idx) {
        const isBn = isBnRow(idx, r);
        return `
          <tr data-bn-row="${idx}" class="${isBn ? 'row-bottleneck' : ''}">
            <td>
              <input type="text" value="${escapeHtml(r.name)}" data-st-idx="${idx}" aria-label="Station ${idx + 1} name" class="bn-name-input input-sm w-32 font-sans" />
            </td>
            <td>
              <input type="number" min="0.1" step="1" value="${r.cycleSec}" data-st-idx="${idx}" aria-label="Station ${idx + 1} cycle time seconds" class="bn-ct-input input-sm w-16" />
            </td>
            <td class="bn-row-util font-mono tabular-nums ${r.overTakt ? 'font-bold text-rose-700' : 'text-slate-700'}">${r.utilPct.toFixed(1)}%</td>
            <td class="bn-row-cap font-mono tabular-nums text-slate-700">${r.capPerShift}</td>
            <td class="bn-row-status">${buildBottleneckStatusBadge(isBn, r.overTakt)}</td>
            <td style="text-align:right;">
              <button type="button" data-bn-del="${idx}" class="rpw-del-btn" title="Remove station">×</button>
            </td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('.bn-name-input').forEach(function (inp) {
        inp.addEventListener('input', function () {
          const i = Number(inp.dataset.stIdx);
          const trimmed = inp.value.trim();
          state.stations[i].name = trimmed || ('Station ' + (i + 1));
          renderAll();
        });
      });

      tbody.querySelectorAll('.bn-ct-input').forEach(function (inp) {
        inp.addEventListener('input', function () {
          const i = Number(inp.dataset.stIdx);
          const val = Calc.parseFiniteNum(inp.value);
          if (val !== null && val > 0) {
            state.stations[i].cycleSec = val;
            state.stations[i].cycleMin = val / 60;
            renderAll();
          }
        });
      });

      tbody.querySelectorAll('[data-bn-del]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (state.stations.length <= 1) {
            showToast('Keep at least 1 station.');
            return;
          }
          const i = Number(btn.dataset.bnDel);
          state.stations.splice(i, 1);
          renderAll();
        });
      });
    }

    // 3. "Show the math" Panel with Substituted Numbers
    const bnPctExact = bnRes.taktSec > 0 ? (bnRes.bottleneck.cycleSec / bnRes.taktSec) * 100 : 0;
    const mathLines = [
      `Takt Time       = Available Time / Demand = ${bnRes.availableTimeSec.toLocaleString()} s / ${bnRes.demand} units = ${bnRes.taktSec.toFixed(2)} s/unit (${bnRes.taktMin.toFixed(3)} min/unit)`,
      `Bottleneck      = max(Cycle Time) = ${bnRes.bottleneck.name} (Station #${bnRes.bottleneckStationNumber}) at ${bnRes.bottleneck.cycleSec.toFixed(1)} s/unit`,
      `Utilization     = Cycle Time / Takt = ${bnRes.bottleneck.cycleSec.toFixed(1)} / ${bnRes.taktSec.toFixed(2)} = ${bnPctExact.toFixed(1)}%`,
      `Shift Capacity  = floor(Available Time / Bottleneck CT) = floor(${bnRes.availableTimeSec.toLocaleString()} / ${bnRes.bottleneck.cycleSec.toFixed(1)}) = ${bnRes.shiftCapacity} units (raw: ${bnRes.rawShiftCapacity.toFixed(2)})`,
      `Capacity Gap    = Demand - Shift Capacity = ${bnRes.demand} - ${bnRes.shiftCapacity} = ${bnRes.capacityGap} units${bnRes.capacityGap < 0 ? ' (' + Math.abs(bnRes.capacityGap) + ' units surplus)' : ''}`,
      '',
      'Per-Station Utilization & Shift Capacity:'
    ];
    bnRes.rows.forEach(function (r, idx) {
      const marker = isBnRow(idx, r) ? ' [BOTTLENECK]' : r.overTakt ? ' [OVER TAKT]' : '';
      mathLines.push(
        `  ${idx + 1}. ${r.name}: ${r.cycleSec.toFixed(1)} s / ${bnRes.taktSec.toFixed(2)} s = ${r.utilPct.toFixed(1)}% | Cap = ${r.capPerShift} units${marker}`
      );
    });
    document.getElementById('bn-math-panel').textContent = mathLines.join('\n');

    // 4. Bar Chart with Bottleneck Highlight & Horizontal Takt Line
    destroyChart(chartBn);
    chartBn = new Chart(document.getElementById('chart-bn'), buildBottleneckChartConfig(bnRes));
  }

  // ===========================================================================
  // TAB 4: LINE BALANCING (RPW - SKILL 06)
  // ===========================================================================

  function renderRPW(rpwRes) {
    setInputValueSafe('rpw-takt', state.rpwTaktSec);
    document.getElementById('rpw-val-n').textContent = `${rpwRes.nActual} / ${rpwRes.nMin}`;
    document.getElementById('rpw-val-eff').textContent = (rpwRes.efficiency * 100).toFixed(1) + '%';
    document.getElementById('rpw-val-delay').textContent = (rpwRes.balanceDelay * 100).toFixed(1) + '%';
    document.getElementById('rpw-val-si').textContent = rpwRes.smoothnessIndex.toFixed(2);

    // Clear warning if any single task exceeds Takt or precedence has a cycle
    const warnEl = document.getElementById('rpw-warning-banner');
    const warnMsgs = [];
    if (rpwRes.hasOverTaktTasks) {
      const list = rpwRes.overTaktTasks.map(function (t) {
        return `${t.id} (${t.time}s)`;
      }).join(', ');
      warnMsgs.push(
        `<strong>Warning — Task Exceeds Takt (${state.rpwTaktSec}s):</strong> ${escapeHtml(list)} ` +
        `is longer than Takt time. Split work elements or run parallel stations to meet customer demand.`
      );
    }
    if (rpwRes.hasCycleError) {
      const cycList = rpwRes.unassignedTasks.map(function (t) { return t.id; }).join(', ');
      warnMsgs.push(
        `<strong>Precedence Cycle Warning:</strong> Could not assign ${escapeHtml(cycList)} due to circular predecessors.`
      );
    }
    if (warnMsgs.length > 0) {
      warnEl.innerHTML = warnMsgs.join('<br />');
      warnEl.classList.remove('hidden');
    } else {
      warnEl.innerHTML = '';
      warnEl.classList.add('hidden');
    }

    const rpwMap = new Map(rpwRes.rpwList.map(function (t) { return [t.id, t.rpw]; }));
    const tbody = document.getElementById('rpw-tasks-tbody');
    const editingInTable = document.activeElement && tbody.contains(document.activeElement);
    const existingRows = tbody.querySelectorAll('tr[data-rpw-row]');

    if (editingInTable && existingRows.length === state.rpwTasks.length) {
      state.rpwTasks.forEach(function (t, idx) {
        const tr = existingRows[idx];
        const isOver = state.rpwTaktSec > 0 && t.time > state.rpwTaktSec;
        tr.className = isOver ? 'row-bottleneck' : '';
        tr.querySelector('.rpw-row-weight').textContent = String(rpwMap.get(t.id) || t.time);
      });
    } else {
      tbody.innerHTML = state.rpwTasks.map(function (t, idx) {
        const isOver = state.rpwTaktSec > 0 && t.time > state.rpwTaktSec;
        return `
          <tr data-rpw-row="${idx}" class="${isOver ? 'row-bottleneck' : ''}">
            <td>
              <input type="text" value="${escapeHtml(t.id)}" data-rpw-idx="${idx}" aria-label="Task ${idx + 1} name" class="rpw-id-inp input-sm w-16 font-mono font-bold" />
            </td>
            <td>
              <input type="number" min="0.1" step="1" value="${t.time}" data-rpw-idx="${idx}" aria-label="Task ${idx + 1} time seconds" class="rpw-time-inp input-sm w-14" />
            </td>
            <td>
              <input type="text" value="${escapeHtml((t.preds || []).join(','))}" data-rpw-idx="${idx}" placeholder="none" aria-label="Task ${idx + 1} predecessors" class="rpw-pred-inp input-sm w-24" />
            </td>
            <td class="rpw-row-weight font-mono text-slate-600 tabular-nums">${rpwMap.get(t.id) || t.time}</td>
            <td style="text-align:right;">
              <button type="button" data-rpw-del="${idx}" class="rpw-del-btn" title="Remove task">×</button>
            </td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('.rpw-id-inp').forEach(function (inp) {
        inp.addEventListener('change', function () {
          const i = Number(inp.dataset.rpwIdx);
          const oldId = state.rpwTasks[i].id;
          const newId = inp.value.trim();
          const duplicate = state.rpwTasks.some(function (task, idx) {
            return idx !== i && task.id === newId;
          });
          if (!newId || duplicate) {
            inp.value = oldId;
            showToast('Task name must be non-empty and unique.');
            return;
          }
          if (newId !== oldId) {
            state.rpwTasks[i].id = newId;
            state.rpwTasks.forEach(function (task) {
              task.preds = (task.preds || []).map(function (p) { return p === oldId ? newId : p; });
            });
            renderAll();
          }
        });
      });

      tbody.querySelectorAll('.rpw-time-inp').forEach(function (inp) {
        inp.addEventListener('input', function () {
          const i = Number(inp.dataset.rpwIdx);
          const v = Calc.parseFiniteNum(inp.value);
          if (v !== null && v > 0) {
            state.rpwTasks[i].time = v;
            renderAll();
          }
        });
      });

      tbody.querySelectorAll('.rpw-pred-inp').forEach(function (inp) {
        inp.addEventListener('input', function () {
          const i = Number(inp.dataset.rpwIdx);
          state.rpwTasks[i].preds = inp.value.split(/[,;\s]+/).map(function (s) { return s.trim(); }).filter(Boolean);
          renderAll();
        });
      });

      tbody.querySelectorAll('.rpw-del-btn').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (state.rpwTasks.length <= 1) {
            showToast('Keep at least 1 task.');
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
    }

    document.getElementById('rpw-stations-list').innerHTML = rpwRes.stations.map(function (s) {
      const overBadge = s.overTakt ? '<span class="badge badge-bn ml-1">OVER TAKT</span>' : '';
      return `
        <div class="rpw-station-row ${s.overTakt ? 'over-takt' : ''}">
          <div>
            <span class="font-bold text-slate-900">Station ${s.index}:</span>
            <span class="ml-1 font-mono text-slate-700">${s.tasks.map(function (t) { return escapeHtml(t.id) + '(' + t.time + 's)'; }).join(' + ')}</span>
            ${overBadge}
          </div>
          <div class="font-mono tabular-nums ${s.overTakt ? 'font-bold text-rose-700' : 'text-slate-700'}">
            Load: ${s.load}s / ${state.rpwTaktSec}s (Idle: ${s.idle}s)
          </div>
        </div>
      `;
    }).join('');

    const maxLoad = rpwRes.stations.reduce(function (m, s) { return Math.max(m, s.load); }, 0);
    const siTerms = rpwRes.stations.map(function (s) {
      return `(${maxLoad} - ${s.load})²`;
    }).join(' + ') || '0';
    const rpwRankLine = rpwRes.sortedTasks.map(function (t) {
      return `${t.id}=${t.rpw}`;
    }).join(', ');
    const stationSummaryLine = rpwRes.stations.map(function (s) {
      return `S${s.index}=${s.tasks.map(function (t) { return t.id; }).join(',')} (${s.load}s)`;
    }).join(' | ');

    document.getElementById('rpw-math-panel').textContent = [
      `RPW Ranking (desc)        = ${rpwRankLine}`,
      `Total Work Time (∑t_i)    = ${rpwRes.totalWork} s | Takt Time = ${state.rpwTaktSec} s`,
      `Theoretical Min Stations  = ceil(${rpwRes.totalWork} / ${state.rpwTaktSec}) = ${rpwRes.nMin}`,
      `Assigned Stations (n)     = ${rpwRes.nActual} → ${stationSummaryLine}`,
      `Line Efficiency (η)       = ∑t_i / (n × Takt) = ${rpwRes.totalWork} / (${rpwRes.nActual} × ${state.rpwTaktSec}) = ${(rpwRes.efficiency * 100).toFixed(1)}%`,
      `Balance Delay (1 − η)     = 1 − ${rpwRes.efficiency.toFixed(4)} = ${(rpwRes.balanceDelay * 100).toFixed(1)}%`,
      `Smoothness Index (SI)     = √(${siTerms}) = ${rpwRes.smoothnessIndex.toFixed(2)}`
    ].join('\n');

    destroyChart(chartRpw);
    chartRpw = new Chart(document.getElementById('chart-rpw'), buildRPWChartConfig(rpwRes));
  }

  // ===========================================================================
  // TAB 5: TOC PRODUCT MIX (SKILL 21)
  // ===========================================================================

  function formatQty(val) {
    return String(Number(Number(val || 0).toFixed(2)));
  }

  function formatMoney(val) {
    const rounded = Number(Number(val || 0).toFixed(2));
    return rounded.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }

  function renderTOC(tocRes) {
    setInputValueSafe('toc-cap', state.toc.bottleneckCapMin);
    setInputValueSafe('toc-oe', state.toc.operatingExpense);

    const tbody = document.getElementById('toc-products-tbody');
    const editingInTable = document.activeElement && tbody.contains(document.activeElement);
    const existingRows = tbody.querySelectorAll('tr[data-toc-row]');

    if (editingInTable && existingRows.length === state.toc.products.length) {
      tocRes.enriched.forEach(function (p, idx) {
        existingRows[idx].querySelector('.toc-row-tpm').textContent = '$' + p.tPerMin.toFixed(2);
      });
    } else {
      tbody.innerHTML = tocRes.enriched.map(function (p, idx) {
        return `
          <tr data-toc-row="${idx}">
            <td><input type="text" value="${escapeHtml(p.name)}" data-toc-i="${idx}" aria-label="Product ${idx + 1} name" class="toc-name-inp input-sm w-24 font-sans font-semibold" /></td>
            <td><input type="number" min="0" step="1" value="${p.price}" data-toc-i="${idx}" data-toc-f="price" aria-label="Product ${idx + 1} price" class="toc-inp input-sm w-14" /></td>
            <td><input type="number" min="0" step="1" value="${p.tvc}" data-toc-i="${idx}" data-toc-f="tvc" aria-label="Product ${idx + 1} material cost" class="toc-inp input-sm w-14" /></td>
            <td><input type="number" min="0.1" step="0.5" value="${p.bnMin}" data-toc-i="${idx}" data-toc-f="bnMin" aria-label="Product ${idx + 1} bottleneck minutes" class="toc-inp input-sm w-14" /></td>
            <td><input type="number" min="0" step="1" value="${p.demand}" data-toc-i="${idx}" data-toc-f="demand" aria-label="Product ${idx + 1} demand cap" class="toc-inp input-sm w-14" /></td>
            <td class="toc-row-tpm font-mono text-emerald-700 tabular-nums font-semibold">$${p.tPerMin.toFixed(2)}</td>
            <td style="text-align:right;"><button type="button" data-toc-del="${idx}" class="rpw-del-btn" title="Remove product">×</button></td>
          </tr>
        `;
      }).join('');

      tbody.querySelectorAll('.toc-name-inp').forEach(function (inp) {
        inp.addEventListener('change', function () {
          const i = Number(inp.dataset.tocI);
          const nextName = inp.value.trim();
          state.toc.products[i].name = nextName || ('Product ' + (i + 1));
          renderAll();
        });
      });

      tbody.querySelectorAll('.toc-inp').forEach(function (inp) {
        inp.addEventListener('input', function () {
          const i = Number(inp.dataset.tocI);
          const f = inp.dataset.tocF;
          const v = Calc.parseFiniteNum(inp.value);
          if (v !== null && (f === 'bnMin' ? v > 0 : v >= 0)) {
            state.toc.products[i][f] = v;
            renderAll();
          }
        });
      });

      tbody.querySelectorAll('[data-toc-del]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (state.toc.products.length <= 1) {
            showToast('Keep at least 1 product.');
            return;
          }
          const i = Number(btn.dataset.tocDel);
          state.toc.products.splice(i, 1);
          renderAll();
        });
      });
    }

    document.getElementById('toc-opt-t').textContent = '$' + formatMoney(tocRes.optimal.totalT) + '/wk';
    document.getElementById('toc-opt-profit').textContent =
      `Net Profit (T − OE): ${tocRes.optimal.netProfit >= 0 ? '+' : '-'}$${formatMoney(Math.abs(tocRes.optimal.netProfit))}/wk`;
    document.getElementById('toc-opt-plan').textContent =
      'Build: ' + tocRes.optimal.plan.map(function (p) { return p.name + ' = ' + formatQty(p.qty); }).join(' · ');

    document.getElementById('toc-trap-t').textContent = '$' + formatMoney(tocRes.marginTrap.totalT) + '/wk';
    document.getElementById('toc-trap-profit').textContent =
      `Net Profit (T − OE): ${tocRes.marginTrap.netProfit >= 0 ? '+' : '-'}$${formatMoney(Math.abs(tocRes.marginTrap.netProfit))}/wk`;
    document.getElementById('toc-trap-plan').textContent =
      'Build: ' + tocRes.marginTrap.plan.map(function (p) { return p.name + ' = ' + formatQty(p.qty); }).join(' · ');

    const alertEl = document.getElementById('toc-trap-alert');
    if (tocRes.plansDiffer) {
      const topM = tocRes.topMarginProduct;
      const rankNote = topM && topM.tRank > 1
        ? ` Highest-margin product ${escapeHtml(topM.name)} ($${formatMoney(topM.throughput)}/u) ranks #${topM.tRank}${topM.tRank === tocRes.enriched.length ? ' (last)' : ''} in throughput per bottleneck minute ($${topM.tPerMin.toFixed(2)}/min).`
        : '';
      const flipNote = (tocRes.marginTrap.netProfit < 0 && tocRes.optimal.netProfit > 0)
        ? ' — flipping the plant from profitable to a net loss!'
        : '.';
      alertEl.className = 'mt-4 subbox-rose text-xs text-rose-950';
      alertEl.innerHTML = `<strong>Margin Trap Detected:</strong> Ranking by unit margin leaves <strong>$${formatMoney(tocRes.trapDiff)}/wk</strong> on the table compared to TOC ranking${flipNote}${rankNote}`;
    } else {
      alertEl.className = 'mt-4 subbox-emerald text-xs text-emerald-950';
      alertEl.innerHTML = '<strong>No Margin Trap:</strong> Under current numbers, unit-margin ranking matches TOC ranking.';
    }

    document.getElementById('toc-math-panel').textContent = [].concat(
      tocRes.enriched.map(function (p) {
        return `${p.name.padEnd(10)} | T = $${formatMoney(p.price)} − $${formatMoney(p.tvc)} = $${formatMoney(p.throughput)}/u | T/BN-Min = $${formatMoney(p.throughput)} / ${p.bnMin}m = $${p.tPerMin.toFixed(2)}/min (TOC Rank #${p.tRank})`;
      }),
      [
        '',
        `TOC Optimal Plan (${state.toc.bottleneckCapMin} min cap):`
      ],
      tocRes.optimal.plan.map(function (p) {
        return `  • ${p.name}: ${formatQty(p.qty)} units × ${p.bnMin}m = ${formatQty(p.usedMin)}m → T = $${formatMoney(p.tContribution)}`;
      }),
      [
        `  Total TOC Throughput = $${formatMoney(tocRes.optimal.totalT)} | Net Profit = $${formatMoney(tocRes.optimal.totalT)} − $${formatMoney(state.toc.operatingExpense)} = $${formatMoney(tocRes.optimal.netProfit)}`,
        '',
        'Unit-Margin Plan (Margin-Trap Order):'
      ],
      tocRes.marginTrap.plan.map(function (p) {
        return `  • ${p.name}: ${formatQty(p.qty)} units × ${p.bnMin}m = ${formatQty(p.usedMin)}m → T = $${formatMoney(p.tContribution)}`;
      }),
      [
        `  Total Margin-Plan Throughput = $${formatMoney(tocRes.marginTrap.totalT)} | Net Profit = $${formatMoney(tocRes.marginTrap.netProfit)}`,
        `  Margin Trap Penalty          = $${formatMoney(tocRes.trapDiff)}/wk`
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
  // TAB 6: KANBAN SIZING
  // ===========================================================================

  function renderKanban(kbRes) {
    setInputValueSafe('kb-shift-demand', state.kanban.shiftDemand);
    setInputValueSafe('kb-shift-hours', state.kanban.shiftHours);
    setInputValueSafe('kb-lead-time', state.kanban.leadTimeHours);
    setInputValueSafe('kb-bin-size', state.kanban.binSize);
    setInputValueSafe('kb-safety-pct', state.kanban.safetyFactorPct);

    const dph = kbRes.demandPerHour || 0;
    const baseDemand = dph * state.kanban.leadTimeHours;
    const safetyUnits = baseDemand * (state.kanban.safetyFactorPct / 100);
    const maxWip = kbRes.cards * state.kanban.binSize;

    document.getElementById('kb-derived-rate').textContent =
      `${state.kanban.shiftDemand} units / ${state.kanban.shiftHours} h = ${dph.toFixed(2)} units/h`;

    document.getElementById('kb-val-cards').textContent = `${kbRes.cards} cards`;
    document.getElementById('kb-val-dph').textContent = `${dph.toFixed(1)} u/h`;
    document.getElementById('kb-val-raw').textContent = kbRes.rawCards.toFixed(2);
    document.getElementById('kb-val-max-wip').textContent = `${maxWip} units`;

    document.getElementById('kb-math-panel').textContent = [
      `Hourly Demand (D)  = Shift Demand / Shift Length = ${state.kanban.shiftDemand} / ${state.kanban.shiftHours} = ${dph.toFixed(2)} units/h`,
      `Safety Factor (a)  = ${state.kanban.safetyFactorPct}% = ${(state.kanban.safetyFactorPct / 100).toFixed(2)}`,
      `Lead-Time Demand   = D × L = ${dph.toFixed(2)} × ${state.kanban.leadTimeHours} = ${baseDemand.toFixed(2)} units`,
      `With Safety Buffer = D × L × (1 + a) = ${baseDemand.toFixed(2)} × ${(1 + state.kanban.safetyFactorPct / 100).toFixed(2)} = ${(baseDemand + safetyUnits).toFixed(2)} units`,
      `Raw Kanban Cards   = (D × L × (1 + a)) / C = ${(baseDemand + safetyUnits).toFixed(2)} / ${state.kanban.binSize} = ${kbRes.rawCards.toFixed(2)}`,
      `Kanban Cards (N)   = ceil(${kbRes.rawCards.toFixed(2)}) = ${kbRes.cards} cards`,
      `Max Loop WIP       = N × C = ${kbRes.cards} × ${state.kanban.binSize} = ${maxWip} units`
    ].join('\n');

    destroyChart(chartKb);
    chartKb = new Chart(document.getElementById('chart-kb'), {
      type: 'bar',
      data: {
        labels: ['Lead-Time Demand (D×L)', 'Safety Buffer (D×L×a)', 'Authorized WIP (N×C)'],
        datasets: [{
          label: 'Units',
          data: [Number(baseDemand.toFixed(2)), Number(safetyUnits.toFixed(2)), maxWip],
          backgroundColor: ['#0f172a', '#f59e0b', '#10b981'],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, title: { display: true, text: 'Units' } } }
      }
    });
  }

  // ===========================================================================
  // TAB 7: LITTLE'S LAW (BEFORE / AFTER WIP COMPARISON)
  // ===========================================================================

  function renderLittlesLaw(beforeRes, afterRes) {
    setInputValueSafe('ll-throughput', state.littlesLaw.throughput);
    setInputValueSafe('ll-wip-before', state.littlesLaw.wipBefore);
    setInputValueSafe('ll-wip-after', state.littlesLaw.wipAfter);

    const bLt = beforeRes.valid ? beforeRes.leadTime : 0;
    const aLt = afterRes.valid ? afterRes.leadTime : 0;
    const deltaWip = state.littlesLaw.wipAfter - state.littlesLaw.wipBefore;
    const deltaLt = aLt - bLt;
    const pctChange = bLt > 0 ? (deltaLt / bLt) * 100 : 0;

    document.getElementById('ll-val-before-lt').textContent = `${bLt.toFixed(2)} h`;
    document.getElementById('ll-val-before-wip').textContent = `WIP: ${state.littlesLaw.wipBefore} units`;
    document.getElementById('ll-val-after-lt').textContent = `${aLt.toFixed(2)} h`;
    document.getElementById('ll-val-after-wip').textContent = `WIP: ${state.littlesLaw.wipAfter} units`;

    const deltaLtEl = document.getElementById('ll-val-delta-lt');
    deltaLtEl.textContent = `${deltaLt > 0 ? '+' : ''}${deltaLt.toFixed(2)} h`;
    deltaLtEl.className = 'kpi-value-sm tabular-nums ' + (deltaLt <= 0 ? 'text-emerald-700' : 'text-rose-700');
    document.getElementById('ll-val-delta-pct').textContent =
      `${pctChange <= 0 ? Math.abs(pctChange).toFixed(1) + '% faster' : '+' + pctChange.toFixed(1) + '% slower'}`;
    document.getElementById('ll-val-delta-wip').textContent =
      `${deltaWip > 0 ? '+' : ''}${deltaWip} units`;

    const noteEl = document.getElementById('ll-summary-note');
    if (deltaWip < 0) {
      noteEl.className = 'mt-4 subbox-emerald text-xs text-emerald-950';
      noteEl.innerHTML = `<strong>WIP Reduction Impact:</strong> Cutting WIP by <strong>${Math.abs(deltaWip)} units</strong> at ${state.littlesLaw.throughput} units/h shortens lead time from <strong>${bLt.toFixed(2)} h</strong> to <strong>${aLt.toFixed(2)} h</strong> (${Math.abs(pctChange).toFixed(1)}% reduction).`;
    } else if (deltaWip > 0) {
      noteEl.className = 'mt-4 subbox-rose text-xs text-rose-950';
      noteEl.innerHTML = `<strong>WIP Increase Impact:</strong> Adding <strong>+${deltaWip} units</strong> of WIP lengthens lead time from ${bLt.toFixed(2)} h to ${aLt.toFixed(2)} h.`;
    } else {
      noteEl.className = 'mt-4 subbox-slate text-xs text-slate-700';
      noteEl.innerHTML = `<strong>No WIP Change:</strong> Before and After WIP are both ${state.littlesLaw.wipBefore} units (${bLt.toFixed(2)} h lead time).`;
    }

    document.getElementById('ll-math-panel').textContent = [
      `Formula        : Lead Time (L) = WIP / Throughput (TH)`,
      `Throughput (TH): ${state.littlesLaw.throughput} units/h`,
      `Before         : L_before = ${state.littlesLaw.wipBefore} / ${state.littlesLaw.throughput} = ${bLt.toFixed(2)} h`,
      `After          : L_after  = ${state.littlesLaw.wipAfter} / ${state.littlesLaw.throughput} = ${aLt.toFixed(2)} h`,
      `Comparison     : ΔWIP = ${state.littlesLaw.wipAfter} − ${state.littlesLaw.wipBefore} = ${deltaWip} units | ΔL = ${aLt.toFixed(2)} − ${bLt.toFixed(2)} = ${deltaLt.toFixed(2)} h (${pctChange.toFixed(1)}%)`
    ].join('\n');

    destroyChart(chartLl);
    chartLl = new Chart(document.getElementById('chart-ll'), {
      type: 'bar',
      data: {
        labels: ['Before WIP', 'After WIP'],
        datasets: [
          {
            label: 'Lead Time (h)',
            data: [Number(bLt.toFixed(2)), Number(aLt.toFixed(2))],
            backgroundColor: '#2563eb',
            borderRadius: 6,
            yAxisID: 'y'
          },
          {
            label: 'WIP (units)',
            data: [state.littlesLaw.wipBefore, state.littlesLaw.wipAfter],
            backgroundColor: '#0f172a',
            borderRadius: 6,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { type: 'linear', position: 'left', beginAtZero: true, title: { display: true, text: 'Lead Time (hours)' } },
          y1: { type: 'linear', position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, title: { display: true, text: 'WIP (units)' } }
        }
      }
    });
  }

  // ===========================================================================
  // TAB 8: SMED CHANGEOVER REDUCTION
  // ===========================================================================

  function renderSMED(smedRes) {
    setInputValueSafe('smed-per-day', state.smed.changeoversPerDay);
    setInputValueSafe('smed-days-yr', state.smed.workingDaysPerYear);

    const tasksTbody = document.getElementById('smed-tasks-tbody');
    const editingTasks = document.activeElement && tasksTbody.contains(document.activeElement);
    const existingTaskRows = tasksTbody.querySelectorAll('tr[data-smed-task]');

    if (editingTasks && existingTaskRows.length === smedRes.tasks.length) {
      smedRes.tasks.forEach(function (t, idx) {
        const netCell = existingTaskRows[idx].querySelector('.smed-net-int');
        if (netCell) {
          netCell.textContent = t.tag === 'External' ? '0.0 (Ext)' : t.afterMin.toFixed(1) + (t.improved ? '*' : '');
          netCell.className = 'smed-net-int font-mono tabular-nums ' +
            (t.tag === 'External' ? 'text-blue-700' : (t.improved ? 'font-bold text-emerald-700' : 'text-slate-700'));
        }
      });
    } else {
      tasksTbody.innerHTML = smedRes.tasks.map(function (t, idx) {
        const netLabel = t.tag === 'External' ? '0.0 (Ext)' : t.afterMin.toFixed(1) + (t.improved ? '*' : '');
        const netClass = t.tag === 'External'
          ? 'text-blue-700'
          : (t.improved ? 'font-bold text-emerald-700' : 'text-slate-700');
        return `
          <tr data-smed-task="${idx}">
            <td class="font-mono text-slate-500">${idx + 1}</td>
            <td><input type="text" value="${escapeHtml(t.name)}" data-smed-t="${idx}" aria-label="Changeover task ${idx + 1} name" class="smed-task-name input-sm w-44 font-sans" /></td>
            <td><input type="number" min="0" step="0.5" value="${t.beforeMin}" data-smed-t="${idx}" aria-label="Changeover task ${idx + 1} minutes" class="smed-task-min input-sm w-16" /></td>
            <td>
              <select data-smed-t="${idx}" aria-label="Changeover task ${idx + 1} tag" class="smed-task-tag input-sm font-sans">
                <option value="Internal" ${t.tag === 'Internal' ? 'selected' : ''}>Internal</option>
                <option value="External" ${t.tag === 'External' ? 'selected' : ''}>External</option>
              </select>
            </td>
            <td class="smed-net-int font-mono tabular-nums ${netClass}">${netLabel}</td>
            <td style="text-align:right;"><button type="button" data-smed-del="${idx}" class="rpw-del-btn" title="Remove task">×</button></td>
          </tr>
        `;
      }).join('');

      tasksTbody.querySelectorAll('.smed-task-name').forEach(function (inp) {
        inp.addEventListener('change', function () {
          const i = Number(inp.dataset.smedT);
          const nextName = inp.value.trim();
          state.smed.tasks[i].name = nextName || ('Task ' + (i + 1));
          state.smed.improvements.forEach(function (imp) {
            if (imp.taskIndex === i) imp.taskName = state.smed.tasks[i].name;
          });
          renderAll();
        });
      });

      tasksTbody.querySelectorAll('.smed-task-min').forEach(function (inp) {
        inp.addEventListener('input', function () {
          const i = Number(inp.dataset.smedT);
          const v = Calc.parseFiniteNum(inp.value);
          if (v !== null && v >= 0) {
            state.smed.tasks[i].minutes = v;
            renderAll();
          }
        });
      });

      tasksTbody.querySelectorAll('.smed-task-tag').forEach(function (sel) {
        sel.addEventListener('change', function () {
          const i = Number(sel.dataset.smedT);
          state.smed.tasks[i].tag = sel.value === 'External' ? 'External' : 'Internal';
          renderAll();
        });
      });

      tasksTbody.querySelectorAll('[data-smed-del]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          const delIdx = Number(btn.dataset.smedDel);
          if (state.smed.tasks.length <= 1) {
            showToast('At least one changeover task is required.');
            return;
          }
          state.smed.tasks.splice(delIdx, 1);
          state.smed.improvements = state.smed.improvements
            .filter(function (imp) { return imp.taskIndex !== delIdx; })
            .map(function (imp) {
              const next = Object.assign({}, imp);
              if (typeof next.taskIndex === 'number' && next.taskIndex > delIdx) {
                next.taskIndex -= 1;
              }
              return next;
            });
          renderAll();
        });
      });
    }

    const impsTbody = document.getElementById('smed-improvements-tbody');
    const editingImps = document.activeElement && impsTbody.contains(document.activeElement);
    const existingImpRows = impsTbody.querySelectorAll('tr[data-smed-imp]');

    if (!(editingImps && existingImpRows.length === state.smed.improvements.length)) {
      if (state.smed.improvements.length === 0) {
        impsTbody.innerHTML = '<tr><td colspan="4" class="font-sans text-xs text-slate-500">No improvement overrides yet. Click "+ Add Improvement" to set a reduced task time.</td></tr>';
      } else {
        impsTbody.innerHTML = state.smed.improvements.map(function (imp, impIdx) {
          const matchedTaskIdx = Number.isInteger(imp.taskIndex) && imp.taskIndex >= 0 && imp.taskIndex < state.smed.tasks.length
            ? imp.taskIndex
            : Math.max(0, state.smed.tasks.findIndex(function (t) {
                return imp.taskName && t.name.toLowerCase() === String(imp.taskName).trim().toLowerCase();
              }));
          const optionsHtml = state.smed.tasks.map(function (t, tIdx) {
            const label = `${tIdx + 1}. ${t.name} (${t.minutes}m, ${t.tag})`;
            return `<option value="${tIdx}" ${tIdx === matchedTaskIdx ? 'selected' : ''}>${escapeHtml(label)}</option>`;
          }).join('');
          return `
            <tr data-smed-imp="${impIdx}">
              <td>
                <select data-imp-i="${impIdx}" aria-label="Improvement ${impIdx + 1} target task" class="smed-imp-task input-sm w-44 font-sans">${optionsHtml}</select>
              </td>
              <td><input type="number" min="0" step="0.5" value="${imp.newMinutes}" data-imp-i="${impIdx}" aria-label="Improvement ${impIdx + 1} new minutes" class="smed-imp-min input-sm w-16" /></td>
              <td><input type="text" value="${escapeHtml(imp.note || '')}" data-imp-i="${impIdx}" aria-label="Improvement ${impIdx + 1} note" placeholder="Tooling / fix" class="smed-imp-note input-sm w-32 font-sans" /></td>
              <td style="text-align:right;"><button type="button" data-imp-del="${impIdx}" class="rpw-del-btn" title="Remove improvement">×</button></td>
            </tr>
          `;
        }).join('');

        impsTbody.querySelectorAll('.smed-imp-task').forEach(function (sel) {
          sel.addEventListener('change', function () {
            const idx = Number(sel.dataset.impI);
            const tIdx = Number(sel.value);
            state.smed.improvements[idx].taskIndex = tIdx;
            if (state.smed.tasks[tIdx]) {
              state.smed.improvements[idx].taskName = state.smed.tasks[tIdx].name;
            }
            renderAll();
          });
        });

        impsTbody.querySelectorAll('.smed-imp-min').forEach(function (inp) {
          inp.addEventListener('input', function () {
            const idx = Number(inp.dataset.impI);
            const v = Calc.parseFiniteNum(inp.value);
            if (v !== null && v >= 0) {
              state.smed.improvements[idx].newMinutes = v;
              renderAll();
            }
          });
        });

        impsTbody.querySelectorAll('.smed-imp-note').forEach(function (inp) {
          inp.addEventListener('change', function () {
            const idx = Number(inp.dataset.impI);
            state.smed.improvements[idx].note = inp.value.trim();
            renderAll();
          });
        });

        impsTbody.querySelectorAll('[data-imp-del]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            const idx = Number(btn.dataset.impDel);
            state.smed.improvements.splice(idx, 1);
            renderAll();
          });
        });
      }
    }

    document.getElementById('smed-val-before').textContent = `${smedRes.totalBeforeMin.toFixed(1)} min`;
    document.getElementById('smed-sub-before').textContent = `${smedRes.totalTasks} tasks (baseline)`;
    document.getElementById('smed-val-ext').textContent = `${smedRes.externalCount} / ${smedRes.totalTasks}`;
    document.getElementById('smed-sub-ext').textContent = `${smedRes.externalPct.toFixed(1)}% · ${smedRes.externalBeforeMin.toFixed(1)}m offline`;
    document.getElementById('smed-val-conv').textContent = `${smedRes.afterConversionMin.toFixed(1)} min`;
    document.getElementById('smed-val-after').textContent = `${smedRes.afterImprovementsMin.toFixed(1)} min`;
    document.getElementById('smed-val-saved-min').textContent = `${smedRes.minutesSaved.toFixed(1)} min`;
    document.getElementById('smed-val-saved-pct').textContent = `${smedRes.percentSaved.toFixed(1)}%`;
    document.getElementById('smed-val-hours').textContent = `${Number(smedRes.hoursRecoveredPerYear.toFixed(1)).toLocaleString()} h`;
    document.getElementById('smed-sub-hours').textContent = `${smedRes.changeoversPerDay}/day × ${smedRes.workingDaysPerYear} days`;
    document.getElementById('smed-val-epq').textContent = `${smedRes.epqReductionPct.toFixed(1)}%`;

    const extNames = smedRes.tasks
      .filter(function (t) { return t.tag === 'External'; })
      .map(function (t) { return `${t.name} (${t.beforeMin}m)`; })
      .join(' + ') || 'None';
    const convTerms = smedRes.tasks
      .filter(function (t) { return t.tag === 'Internal'; })
      .map(function (t) { return `${t.beforeMin}m`; })
      .join(' + ') || '0m';
    const impTerms = smedRes.tasks
      .filter(function (t) { return t.tag === 'Internal'; })
      .map(function (t) { return t.improved ? `${t.afterMin}m*` : `${t.afterMin}m`; })
      .join(' + ') || '0m';
    const impList = smedRes.appliedImprovements.length > 0
      ? smedRes.appliedImprovements.map(function (im) {
          return `${im.taskName}: ${im.fromMin}m → ${im.newMinutes}m (${im.tag})`;
        }).join('; ')
      : 'None';
    const epqRatio = smedRes.totalBeforeMin > 0 ? smedRes.afterImprovementsMin / smedRes.totalBeforeMin : 0;

    document.getElementById('smed-math-panel').textContent = [
      `Total Stoppage Before  = ∑(all tasks) = ${smedRes.totalBeforeMin.toFixed(1)} min (${smedRes.totalTasks} tasks)`,
      `Moved to External      = ${smedRes.externalCount} / ${smedRes.totalTasks} = ${smedRes.externalPct.toFixed(1)}% → ${extNames} (${smedRes.externalBeforeMin.toFixed(1)} min offline)`,
      `Internal After Conv.   = ${convTerms} = ${smedRes.afterConversionMin.toFixed(1)} min`,
      `Improvements Applied   = ${impList}`,
      `Internal After Imprv.  = ${impTerms} = ${smedRes.afterImprovementsMin.toFixed(1)} min`,
      `Time Saved             = ${smedRes.totalBeforeMin.toFixed(1)} − ${smedRes.afterImprovementsMin.toFixed(1)} = ${smedRes.minutesSaved.toFixed(1)} min (${smedRes.percentSaved.toFixed(1)}%)`,
      `Hours Recovered / Year = (${smedRes.minutesSaved.toFixed(1)} min × ${smedRes.changeoversPerDay}/day × ${smedRes.workingDaysPerYear} days) / 60 = ${smedRes.hoursRecoveredPerYear.toFixed(1)} h/yr`,
      `EPQ Lot-Size Reduction = 1 − √(${smedRes.afterImprovementsMin.toFixed(1)} / ${smedRes.totalBeforeMin.toFixed(1)}) = 1 − √${epqRatio.toFixed(4)} = ${smedRes.epqReductionPct.toFixed(1)}%`
    ].join('\n');

    destroyChart(chartSmed);
    chartSmed = new Chart(document.getElementById('chart-smed'), {
      type: 'bar',
      data: {
        labels: ['Before (Baseline)', 'After Conversion (Stage 1)', 'After Improvements (Stage 2)'],
        datasets: [{
          label: 'Machine Stoppage (min)',
          data: [
            Number(smedRes.totalBeforeMin.toFixed(2)),
            Number(smedRes.afterConversionMin.toFixed(2)),
            Number(smedRes.afterImprovementsMin.toFixed(2))
          ],
          backgroundColor: ['#475569', '#d97706', '#10b981'],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { beginAtZero: true, title: { display: true, text: 'Minutes Stopped' } }
        }
      }
    });
  }

  // ===========================================================================
  // TAB 7: DATA & CSV (WITH DOWNTIME_REASON SUPPORT)
  // ===========================================================================

  function buildStationsCsvText() {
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
    return csvLines.join('\n');
  }

  function showCsvFeedback(isError, msg) {
    const el = document.getElementById('csv-feedback-banner');
    if (!el) return;
    if (!msg) {
      el.textContent = '';
      el.classList.add('hidden');
      return;
    }
    el.className = 'mt-3 text-xs ' + (isError ? 'subbox-rose text-rose-950' : 'subbox-emerald text-emerald-950');
    el.textContent = msg;
  }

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

    document.getElementById('csv-paste-area').value = buildStationsCsvText();
  }

  function applyParsedStations(stations, syncOeeTotals) {
    state.stations = stations;
    if (syncOeeTotals) {
      state.oee.breakdownMin = stations.reduce(function (a, s) { return a + s.breakdownMin; }, 0);
      state.oee.changeoverMin = stations.reduce(function (a, s) { return a + s.changeoverMin; }, 0);
      state.oee.defects = stations.reduce(function (a, s) { return a + s.defects; }, 0);
    }
    renderAll();
  }

  function applyCsvText(text) {
    const result = Calc.parseStationCsv(text);
    if (result.error) {
      showCsvFeedback(true, 'CSV Import Error: ' + result.error);
      showToast(result.error);
      return;
    }
    applyParsedStations(result.stations, true);
    const okMsg = `Imported ${result.stations.length} stations and updated OEE downtime, defects, Downtime Pareto, and Bottleneck Finder.`;
    showCsvFeedback(false, okMsg);
    showToast(okMsg);
  }

  function fetchSampleCsvAndApply(isReset, syncOeeTotals, onDone) {
    if (typeof fetch !== 'function') {
      if (onDone) onDone(false);
      return;
    }
    fetch(SAMPLE_CSV_URL)
      .then(function (resp) {
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        return resp.text();
      })
      .then(function (csvText) {
        const parsed = Calc.parseStationCsv(csvText);
        if (parsed.error || !parsed.stations.length) {
          if (onDone) onDone(false);
          return;
        }
        // Only apply on startup if state is still unmodified default, or always on explicit load/reset
        if (isReset || isUnmodifiedDefaultState(state)) {
          applyParsedStations(parsed.stations, syncOeeTotals);
          if (onDone) onDone(true, parsed.stations.length);
        }
      })
      .catch(function () {
        /* Offline or file:// fallback: pre-populated getDefaultState() remains active */
        if (onDone) onDone(false);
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
  // 1-PAGE PRINT SUMMARY (WITH DIAGNOSTIC CHARTS)
  // ===========================================================================

  let lastPrintSnapshot = null;

  function refreshPrintCharts() {
    if (!lastPrintSnapshot) return;
    const snap = lastPrintSnapshot;
    const pareto = Calc.computeDowntimePareto(state.stations, state.oee);
    const charts = [
      { title: 'Downtime Pareto (min)', url: renderOffscreenChartDataUrl(buildParetoChartConfig(pareto)) },
      { title: 'Bottleneck CT vs. Takt (s)', url: renderOffscreenChartDataUrl(buildBottleneckChartConfig(snap.bnRes)) },
      { title: 'RPW Station Load (s)', url: renderOffscreenChartDataUrl(buildRPWChartConfig(snap.rpwRes)) }
    ];
    const grid = document.getElementById('print-charts-grid');
    if (!grid) return;
    grid.innerHTML = charts.map(function (c) {
      if (!c.url) return '';
      return `
        <div class="print-chart-card">
          <div class="print-chart-title">${escapeHtml(c.title)}</div>
          <img src="${c.url}" alt="${escapeHtml(c.title)}" class="print-chart-img" />
        </div>
      `;
    }).join('');
  }

  function renderPrintSummary(oeeRes, bnRes, rpwRes, tocRes, kbRes, llBefore, llAfter, smedRes) {
    lastPrintSnapshot = {
      oeeRes: oeeRes,
      bnRes: bnRes,
      rpwRes: rpwRes,
      tocRes: tocRes,
      kbRes: kbRes,
      llBefore: llBefore,
      llAfter: llAfter,
      smedRes: smedRes
    };

    document.getElementById('print-date').textContent = 'Date: ' + new Date().toISOString().slice(0, 10);
    document.getElementById('print-kpi-grid').innerHTML = `
      <div class="print-kpi-box"><div class="text-10 uppercase text-slate-500">Line OEE</div><div class="font-mono text-sm font-bold">${(oeeRes.OEE * 100).toFixed(1)}%</div></div>
      <div class="print-kpi-box"><div class="text-10 uppercase text-slate-500">Constraint</div><div class="text-xs font-bold">${escapeHtml(bnRes.bottleneck.name)} (${bnRes.bottleneck.utilPct.toFixed(1)}%)</div></div>
      <div class="print-kpi-box"><div class="text-10 uppercase text-slate-500">RPW Efficiency</div><div class="font-mono text-sm font-bold">${(rpwRes.efficiency * 100).toFixed(1)}% (${rpwRes.nActual} st)</div></div>
      <div class="print-kpi-box"><div class="text-10 uppercase text-slate-500">TOC Margin Gain</div><div class="font-mono text-sm font-bold">+$${formatMoney(tocRes.trapDiff)}/wk</div></div>
    `;

    const findings = Rules.generateDiagnosisFindings({
      oeeInput: state.oee,
      oeeRes: oeeRes,
      bnRes: bnRes,
      rpwRes: rpwRes,
      tocRes: tocRes,
      shiftDemand: state.shiftDemand,
      rpwTaktSec: state.rpwTaktSec
    });
    document.getElementById('print-findings').innerHTML = findings.slice(0, 4).map(function (f, i) {
      return `
        <div class="print-finding-item">
          <div class="flex items-center justify-between gap-2">
            <strong class="text-11">${i + 1}. ${escapeHtml(f.title)}</strong>
            <span class="badge ${f.badgeClass}">${escapeHtml(f.severity)}</span>
          </div>
          <div class="font-mono text-10 text-slate-700 mt-0-5">${escapeHtml(f.evidence)}</div>
          <div class="text-10 mt-0-5"><strong>Do:</strong> ${escapeHtml(f.doNext)} | <strong>Avoid:</strong> ${escapeHtml(f.doNot)} | <strong>Est. Gain:</strong> ${escapeHtml(f.gain)}</div>
        </div>
      `;
    }).join('');

    const bLt = llBefore && llBefore.valid ? llBefore.leadTime.toFixed(2) : '0.00';
    const aLt = llAfter && llAfter.valid ? llAfter.leadTime.toFixed(2) : '0.00';
    const smedLine = smedRes
      ? `\nSMED/EPQ: ${smedRes.totalBeforeMin.toFixed(0)}m->${smedRes.afterImprovementsMin.toFixed(0)}m (${smedRes.percentSaved.toFixed(1)}% cut) | ${smedRes.hoursRecoveredPerYear.toFixed(0)} h/yr | EPQ -${smedRes.epqReductionPct.toFixed(1)}%`
      : '';
    document.getElementById('print-oee-summary').textContent =
      `OEE     : A=${(oeeRes.A * 100).toFixed(1)}% P=${(oeeRes.P * 100).toFixed(1)}% Q=${(oeeRes.Q * 100).toFixed(1)}% | Planned=${oeeRes.plannedTime}m Run=${oeeRes.runTime}m\n` +
      `Takt/BN : Takt=${bnRes.taktSec.toFixed(1)}s | BN=${bnRes.bottleneck.cycleSec.toFixed(1)}s | Cap=${bnRes.shiftCapacity}u | Gap=${bnRes.capacityGap}u\n` +
      `RPW/TOC : RPW Min=${rpwRes.nMin}, Actual=${rpwRes.nActual}, SI=${rpwRes.smoothnessIndex.toFixed(2)} | TOC Optimal=$${formatMoney(tocRes.optimal.totalT)}/wk\n` +
      `Pull/WIP: Kanban=${kbRes.cards} cards (max ${kbRes.cards * state.kanban.binSize}u) | Little's Law=${bLt}h -> ${aLt}h` +
      smedLine;

    refreshPrintCharts();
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

    const tabCharts = {
      oee: [chartOeeTree, chartOeePareto],
      bottleneck: [chartBn],
      balancing: [chartRpw],
      toc: [chartToc],
      kanban: [chartKb],
      'littles-law': [chartLl],
      smed: [chartSmed]
    }[tabId];
    if (tabCharts) {
      tabCharts.forEach(function (ch) {
        if (ch && typeof ch.resize === 'function') ch.resize();
      });
    }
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

  // Bottleneck available time, demand, add station, & sample CSV load
  document.getElementById('bn-available-sec').addEventListener('input', function (e) {
    const v = Calc.parseFiniteNum(e.target.value);
    if (v !== null && v > 0) {
      state.bnAvailableSec = v;
      renderAll();
    }
  });

  document.getElementById('bn-demand').addEventListener('input', function (e) {
    const v = Calc.parseFiniteNum(e.target.value);
    if (v !== null && v > 0) {
      state.shiftDemand = Math.trunc(v);
      renderAll();
    }
  });

  document.getElementById('btn-bn-add').addEventListener('click', function () {
    const nextNum = state.stations.length + 1;
    state.stations.push({
      name: 'Station ' + nextNum,
      cycleSec: 45,
      cycleMin: 0.75,
      breakdownMin: 0,
      changeoverMin: 0,
      defects: 0,
      downtimeReason: 'None'
    });
    renderAll();
    showToast('Added Station ' + nextNum + ' (45 s).');
  });

  document.getElementById('btn-bn-load-csv').addEventListener('click', function () {
    fetchSampleCsvAndApply(true, false, function (ok, count) {
      if (ok) {
        showToast(`Loaded ${count} station cycle times from sample CSV.`);
      } else {
        applyParsedStations(getDefaultState().stations, false);
        showToast('Loaded default 5-station sample cycle times.');
      }
    });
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
    const existingIds = new Set(state.rpwTasks.map(function (t) { return t.id; }));
    let idx = state.rpwTasks.length + 1;
    let newId = 'T' + idx;
    while (existingIds.has(newId)) {
      idx++;
      newId = 'T' + idx;
    }
    const lastId = state.rpwTasks.length ? state.rpwTasks[state.rpwTasks.length - 1].id : null;
    state.rpwTasks.push({ id: newId, time: 10, preds: lastId ? [lastId] : [] });
    renderAll();
    showToast('Added task ' + newId + '.');
  });

  // TOC cap, OE, & add product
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

  document.getElementById('btn-toc-add').addEventListener('click', function () {
    const nextNum = state.toc.products.length + 1;
    state.toc.products.push({
      name: 'Product ' + String.fromCharCode(64 + Math.min(26, nextNum)),
      price: 80,
      tvc: 30,
      demand: 100,
      bnMin: 10
    });
    renderAll();
    showToast('Added product to TOC mix.');
  });

  // Kanban sizing inputs
  const kanbanFieldMap = {
    'kb-shift-demand': { key: 'shiftDemand', min: 0, strictPositive: false },
    'kb-shift-hours': { key: 'shiftHours', min: 0, strictPositive: true },
    'kb-lead-time': { key: 'leadTimeHours', min: 0, strictPositive: false },
    'kb-bin-size': { key: 'binSize', min: 0, strictPositive: true },
    'kb-safety-pct': { key: 'safetyFactorPct', min: 0, strictPositive: false }
  };
  Object.entries(kanbanFieldMap).forEach(function (entry) {
    const id = entry[0];
    const cfg = entry[1];
    document.getElementById(id).addEventListener('input', function (e) {
      const v = Calc.parseFiniteNum(e.target.value);
      if (v !== null && (cfg.strictPositive ? v > cfg.min : v >= cfg.min)) {
        state.kanban[cfg.key] = v;
        renderAll();
      }
    });
  });

  // Little's Law before/after inputs
  const littlesFieldMap = {
    'll-throughput': { key: 'throughput', strictPositive: true },
    'll-wip-before': { key: 'wipBefore', strictPositive: false },
    'll-wip-after': { key: 'wipAfter', strictPositive: false }
  };
  Object.entries(littlesFieldMap).forEach(function (entry) {
    const id = entry[0];
    const cfg = entry[1];
    document.getElementById(id).addEventListener('input', function (e) {
      const v = Calc.parseFiniteNum(e.target.value);
      if (v !== null && (cfg.strictPositive ? v > 0 : v >= 0)) {
        state.littlesLaw[cfg.key] = v;
        renderAll();
      }
    });
  });

  // SMED inputs and add buttons
  document.getElementById('smed-per-day').addEventListener('input', function (e) {
    const v = Calc.parseFiniteNum(e.target.value);
    if (v !== null && v >= 0) {
      state.smed.changeoversPerDay = v;
      renderAll();
    }
  });

  document.getElementById('smed-days-yr').addEventListener('input', function (e) {
    const v = Calc.parseFiniteNum(e.target.value);
    if (v !== null && v >= 0) {
      state.smed.workingDaysPerYear = v;
      renderAll();
    }
  });

  document.getElementById('btn-smed-add-task').addEventListener('click', function () {
    state.smed.tasks.push({
      name: 'Task ' + (state.smed.tasks.length + 1),
      minutes: 4,
      tag: 'Internal'
    });
    renderAll();
    showToast('Added changeover task.');
  });

  document.getElementById('btn-smed-add-imp').addEventListener('click', function () {
    if (state.smed.tasks.length === 0) {
      showToast('Add a changeover task first.');
      return;
    }
    const intIdx = state.smed.tasks.findIndex(function (t) { return t.tag === 'Internal'; });
    const targetIdx = intIdx >= 0 ? intIdx : 0;
    const t = state.smed.tasks[targetIdx];
    state.smed.improvements.push({
      taskIndex: targetIdx,
      taskName: t.name,
      newMinutes: Math.max(0, Math.round(t.minutes / 2)),
      note: ''
    });
    renderAll();
    showToast('Added SMED improvement row.');
  });

  // CSV & Buttons
  document.getElementById('csv-file-input').addEventListener('change', function (e) {
    const file = e.target.files[0];
    if (!file) return;
    if (file.name && !/\.(csv|txt)$/i.test(file.name)) {
      const extErr = `Unsupported file "${file.name}". Please choose a .csv (or .txt) station file.`;
      showCsvFeedback(true, extErr);
      showToast(extErr);
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = function () {
      applyCsvText(String(reader.result || ''));
      e.target.value = '';
    };
    reader.onerror = function () {
      const readErr = 'Could not read the selected file.';
      showCsvFeedback(true, readErr);
      showToast(readErr);
      e.target.value = '';
    };
    reader.readAsText(file);
  });

  document.getElementById('btn-apply-csv').addEventListener('click', function () {
    applyCsvText(document.getElementById('csv-paste-area').value);
  });

  document.getElementById('btn-download-csv').addEventListener('click', function () {
    const text = buildStationsCsvText();
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'line_diagnostic_stations.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showCsvFeedback(false, `Exported ${state.stations.length} stations (with downtime reasons & defects) to line_diagnostic_stations.csv.`);
    showToast('Exported station & downtime CSV.');
  });

  document.getElementById('btn-reset-sample').addEventListener('click', function () {
    state = getDefaultState();
    renderAll();
    fetchSampleCsvAndApply(true, true);
    showCsvFeedback(false, '');
    showToast('Reset to 5-station automotive sample dataset.');
  });

  window.addEventListener('beforeprint', refreshPrintCharts);
  document.getElementById('btn-print-report').addEventListener('click', function () {
    refreshPrintCharts();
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
      fetchSampleCsvAndApply(false, true);
    }
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }
})();
