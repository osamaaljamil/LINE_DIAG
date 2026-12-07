/**
 * Line Diagnostic PWA — Pure Calculation Engine
 *
 * Offline-first industrial engineering calculation module with zero DOM or
 * Chart.js dependencies. Exposes all functions on `window.LineDiagCalc` (for
 * browser scripts without ES module CORS issues) and `module.exports` (for
 * optional Node/CLI verification).
 */
(function (globalScope) {
  'use strict';

  // ===========================================================================
  // STRICT NUMERIC VALIDATION HELPERS
  // ===========================================================================

  /**
   * Parse a strict finite number.
   * Rejects empty/whitespace-only strings, null, undefined, booleans,
   * objects, NaN, and +/-Infinity.
   *
   * @param {*} v
   * @returns {number|null}
   */
  function parseFiniteNum(v) {
    if (typeof v === 'number') {
      return Number.isFinite(v) ? v : null;
    }
    if (typeof v === 'string') {
      const trimmed = v.trim();
      if (trimmed === '') return null;
      const num = Number(trimmed);
      return Number.isFinite(num) ? num : null;
    }
    return null;
  }

  /**
   * Coerce a value to a finite non-negative number, defaulting invalid or
   * negative inputs to 0.
   *
   * @param {*} v
   * @returns {number}
   */
  function toNonNeg(v) {
    const n = parseFiniteNum(v);
    return n !== null && n >= 0 ? n : 0;
  }

  /**
   * Determine whether an optional numeric input was explicitly supplied
   * as a valid finite non-negative number.
   *
   * @param {*} v
   * @returns {boolean}
   */
  function hasOpt(v) {
    const n = parseFiniteNum(v);
    return n !== null && n >= 0;
  }

  // ===========================================================================
  // 1. OEE & SIX BIG LOSSES ENGINE
  // ===========================================================================

  /**
   * Compute Overall Equipment Effectiveness (OEE) and the Six Big Losses
   * breakdown. Optional split inputs (`minorStopsMin`, `reducedSpeedMin`,
   * `startupRejects`, `productionRejects`) only subdivide existing speed and
   * quality losses and NEVER alter A, P, Q, or OEE.
   *
   * @param {Object} input
   * @returns {Object}
   */
  function computeOEE(input) {
    const o = input && typeof input === 'object' ? input : {};

    // 7 required inputs sanitized to non-negative finite numbers
    const shiftMin = toNonNeg(o.shiftMin);
    const plannedStopMin = toNonNeg(o.plannedStopMin);
    const breakdownMin = toNonNeg(o.breakdownMin);
    const changeoverMin = toNonNeg(o.changeoverMin);
    const idealCycleMin = toNonNeg(o.idealCycleMin);
    const totalUnits = toNonNeg(o.totalUnits);
    const defects = toNonNeg(o.defects);

    // Core time & unit buckets
    const plannedTime = Math.max(0, shiftMin - plannedStopMin);
    const unplannedDown = Math.max(0, breakdownMin + changeoverMin);
    const runTimeClamped = unplannedDown > plannedTime;
    const runTime = Math.max(0, plannedTime - unplannedDown);
    const goodUnits = Math.max(0, totalUnits - defects);

    // OEE factors
    const A = plannedTime > 0 ? runTime / plannedTime : 0;
    const netRunTime = idealCycleMin * totalUnits;
    const performanceOver100 = runTime > 0 && netRunTime > runTime;
    const P = runTime > 0 ? netRunTime / runTime : 0;
    const Q = totalUnits > 0 ? goodUnits / totalUnits : 0;
    const OEE = A * P * Q;

    // Loss time buckets
    const fullyProdTime = idealCycleMin * goodUnits;
    const speedLossClamped = netRunTime > runTime;
    const speedLossMin = Math.max(0, runTime - netRunTime);
    const qualityLossMin = Math.max(0, netRunTime - fullyProdTime);

    // Six Big Losses: Performance split (Minor Stops vs. Reduced Speed)
    const hasMinor = hasOpt(o.minorStopsMin);
    const hasSpeed = hasOpt(o.reducedSpeedMin);
    let minorStopsLossMin = 0;
    let reducedSpeedLossMin = speedLossMin;
    let performanceSplitMode = 'unsplit';
    let performanceSplitNote = 'Unsplit (optional Minor Stops / Reduced Speed not entered)';

    if (hasMinor && !hasSpeed) {
      performanceSplitMode = 'partial-minor';
      const enteredMinor = parseFiniteNum(o.minorStopsMin);
      minorStopsLossMin = Math.min(speedLossMin, enteredMinor);
      reducedSpeedLossMin = Math.max(0, speedLossMin - minorStopsLossMin);
      if (enteredMinor > speedLossMin + 0.05) {
        performanceSplitNote =
          'Entered Minor Stops (' + enteredMinor.toFixed(1) + 'm) exceeded total speed loss (' +
          speedLossMin.toFixed(1) + 'm); capped to ' + minorStopsLossMin.toFixed(1) + 'm.';
      } else {
        performanceSplitNote = 'Partial split: Reduced Speed derived as remainder of speed loss.';
      }
    } else if (!hasMinor && hasSpeed) {
      performanceSplitMode = 'partial-speed';
      const enteredSpeed = parseFiniteNum(o.reducedSpeedMin);
      reducedSpeedLossMin = Math.min(speedLossMin, enteredSpeed);
      minorStopsLossMin = Math.max(0, speedLossMin - reducedSpeedLossMin);
      if (enteredSpeed > speedLossMin + 0.05) {
        performanceSplitNote =
          'Entered Reduced Speed (' + enteredSpeed.toFixed(1) + 'm) exceeded total speed loss (' +
          speedLossMin.toFixed(1) + 'm); capped to ' + reducedSpeedLossMin.toFixed(1) + 'm.';
      } else {
        performanceSplitNote = 'Partial split: Minor Stops derived as remainder of speed loss.';
      }
    } else if (hasMinor && hasSpeed) {
      performanceSplitMode = 'explicit';
      const m = parseFiniteNum(o.minorStopsMin);
      const r = parseFiniteNum(o.reducedSpeedMin);
      const sum = m + r;
      if (sum <= 0) {
        minorStopsLossMin = 0;
        reducedSpeedLossMin = speedLossMin;
        performanceSplitNote = speedLossMin > 0.05
          ? 'Both split fields entered as 0m; assigned ' + speedLossMin.toFixed(1) + 'm speed loss to Reduced Speed.'
          : 'Explicit split (0m speed loss).';
      } else {
        minorStopsLossMin = (m / sum) * speedLossMin;
        reducedSpeedLossMin = (r / sum) * speedLossMin;
        if (Math.abs(sum - speedLossMin) > 0.05) {
          performanceSplitNote =
            'Entered ' + sum.toFixed(1) + 'm (' + m.toFixed(1) + 'm + ' + r.toFixed(1) +
            'm) scaled proportionally to reconcile with ' + speedLossMin.toFixed(1) + 'm speed loss.';
        } else {
          performanceSplitNote = 'Explicit split reconciling to total speed loss.';
        }
      }
    }

    // Six Big Losses: Quality split (Startup Rejects vs. Production Rejects)
    const effectiveDefects = Math.min(totalUnits, defects);
    const hasStartup = hasOpt(o.startupRejects);
    const hasProd = hasOpt(o.productionRejects);
    let startupRejectsUnits = 0;
    let productionRejectsUnits = effectiveDefects;
    let startupRejectsMin = 0;
    let productionRejectsMin = qualityLossMin;
    let qualitySplitMode = 'unsplit';
    let qualitySplitNote = 'Unsplit (optional Startup / Production Rejects not entered)';

    if (hasStartup && !hasProd) {
      qualitySplitMode = 'partial-startup';
      const enteredStartup = parseFiniteNum(o.startupRejects);
      startupRejectsUnits = Math.min(effectiveDefects, enteredStartup);
      productionRejectsUnits = Math.max(0, effectiveDefects - startupRejectsUnits);
      startupRejectsMin = effectiveDefects > 0 ? qualityLossMin * (startupRejectsUnits / effectiveDefects) : 0;
      productionRejectsMin = Math.max(0, qualityLossMin - startupRejectsMin);
      if (enteredStartup > effectiveDefects + 0.01) {
        qualitySplitNote =
          'Entered Startup Rejects (' + enteredStartup.toFixed(1) + ') exceeded defects (' +
          effectiveDefects.toFixed(1) + '); capped to ' + startupRejectsUnits.toFixed(1) + ' units.';
      } else {
        qualitySplitNote = 'Partial split: Production Rejects derived from remaining defects.';
      }
    } else if (!hasStartup && hasProd) {
      qualitySplitMode = 'partial-production';
      const enteredProd = parseFiniteNum(o.productionRejects);
      productionRejectsUnits = Math.min(effectiveDefects, enteredProd);
      startupRejectsUnits = Math.max(0, effectiveDefects - productionRejectsUnits);
      productionRejectsMin = effectiveDefects > 0 ? qualityLossMin * (productionRejectsUnits / effectiveDefects) : 0;
      startupRejectsMin = Math.max(0, qualityLossMin - productionRejectsMin);
      if (enteredProd > effectiveDefects + 0.01) {
        qualitySplitNote =
          'Entered Production Rejects (' + enteredProd.toFixed(1) + ') exceeded defects (' +
          effectiveDefects.toFixed(1) + '); capped to ' + productionRejectsUnits.toFixed(1) + ' units.';
      } else {
        qualitySplitNote = 'Partial split: Startup Rejects derived from remaining defects.';
      }
    } else if (hasStartup && hasProd) {
      qualitySplitMode = 'explicit';
      const s = parseFiniteNum(o.startupRejects);
      const p = parseFiniteNum(o.productionRejects);
      const sum = s + p;
      if (sum <= 0) {
        startupRejectsUnits = 0;
        productionRejectsUnits = effectiveDefects;
        startupRejectsMin = 0;
        productionRejectsMin = qualityLossMin;
        qualitySplitNote = effectiveDefects > 0
          ? 'Both reject fields entered as 0; assigned ' + effectiveDefects + ' defects to Production Rejects.'
          : 'Explicit split (0 defects).';
      } else {
        startupRejectsUnits = effectiveDefects * (s / sum);
        productionRejectsUnits = effectiveDefects * (p / sum);
        startupRejectsMin = qualityLossMin * (s / sum);
        productionRejectsMin = qualityLossMin * (p / sum);
        if (Math.abs(sum - effectiveDefects) > 0.01) {
          qualitySplitNote =
            'Entered ' + sum.toFixed(1) + ' rejects (' + s.toFixed(1) + ' + ' + p.toFixed(1) +
            ') scaled proportionally to ' + effectiveDefects.toFixed(1) + ' effective defects.';
        } else {
          qualitySplitNote = 'Explicit split reconciling to total defects.';
        }
      }
    }

    const totalLossMin = breakdownMin + changeoverMin + speedLossMin + qualityLossMin;

    // Breakdown-halving what-if recovery at current good-unit run rate
    const savedMin = breakdownMin * 0.5;
    const goodRatePerMin = runTime > 0 ? goodUnits / runTime : 0;
    const extraGoodUnits = savedMin * goodRatePerMin;

    return {
      plannedTime: plannedTime,
      unplannedDown: unplannedDown,
      runTime: runTime,
      runTimeClamped: runTimeClamped,
      netRunTime: netRunTime,
      fullyProdTime: fullyProdTime,
      goodUnits: goodUnits,
      speedLossMin: speedLossMin,
      speedLossClamped: speedLossClamped,
      qualityLossMin: qualityLossMin,
      performanceOver100: performanceOver100,
      A: A,
      P: P,
      Q: Q,
      OEE: OEE,
      savedMin: savedMin,
      extraGoodUnits: extraGoodUnits,
      sixBigLosses: {
        breakdownsMin: breakdownMin,
        changeoversMin: changeoverMin,
        minorStopsMin: minorStopsLossMin,
        reducedSpeedMin: reducedSpeedLossMin,
        productionRejectsMin: productionRejectsMin,
        startupRejectsMin: startupRejectsMin,
        startupRejectsUnits: startupRejectsUnits,
        productionRejectsUnits: productionRejectsUnits,
        performanceSplitMode: performanceSplitMode,
        performanceSplitNote: performanceSplitNote,
        qualitySplitMode: qualitySplitMode,
        qualitySplitNote: qualitySplitNote,
        totalLossMin: totalLossMin
      }
    };
  }

  // ===========================================================================
  // 2. CSV-BACKED DOWNTIME PARETO (SCALED TO MANUAL OEE INPUTS)
  // ===========================================================================

  /**
   * Normalize a station's downtime reason, falling back to `<Station> Downtime`
   * when blank, None, or N/A.
   *
   * @param {Object} station
   * @returns {string}
   */
  function normalizeDowntimeReason(station) {
    const raw = station && typeof station.downtimeReason === 'string'
      ? station.downtimeReason.trim()
      : '';
    if (!raw || /^none$/i.test(raw) || /^n\/a$/i.test(raw)) {
      const name = station && station.name ? String(station.name).trim() : 'Station';
      return (name || 'Station') + ' Downtime';
    }
    return raw;
  }

  /**
   * Build a sorted Pareto distribution of downtime minutes by CSV reason while
   * scaling station breakdown and changeover minutes to match manual OEE inputs.
   *
   * @param {Array<Object>} stations
   * @param {Object} oeeInput
   * @returns {Object}
   */
  function computeDowntimePareto(stations, oeeInput) {
    const stationList = Array.isArray(stations) ? stations : [];
    const oee = oeeInput && typeof oeeInput === 'object' ? oeeInput : {};

    let csvBreakdown = 0;
    let csvChangeover = 0;
    for (let i = 0; i < stationList.length; i++) {
      csvBreakdown += toNonNeg(stationList[i] && stationList[i].breakdownMin);
      csvChangeover += toNonNeg(stationList[i] && stationList[i].changeoverMin);
    }

    const manualBreakdown = toNonNeg(oee.breakdownMin);
    const manualChangeover = toNonNeg(oee.changeoverMin);

    const groups = new Map();

    function addBucket(reason, breakdownPart, changeoverPart, stationName) {
      const minutes = breakdownPart + changeoverPart;
      if (minutes <= 0) return;
      let entry = groups.get(reason);
      if (!entry) {
        entry = {
          reason: reason,
          minutes: 0,
          breakdownPart: 0,
          changeoverPart: 0,
          stations: []
        };
        groups.set(reason, entry);
      }
      entry.minutes += minutes;
      entry.breakdownPart += breakdownPart;
      entry.changeoverPart += changeoverPart;
      if (stationName && entry.stations.indexOf(stationName) === -1) {
        entry.stations.push(stationName);
      }
    }

    for (let i = 0; i < stationList.length; i++) {
      const s = stationList[i] || {};
      const stBrk = toNonNeg(s.breakdownMin);
      const stChg = toNonNeg(s.changeoverMin);
      const scaledBreakdown = csvBreakdown > 0 ? stBrk * (manualBreakdown / csvBreakdown) : 0;
      const scaledChangeover = csvChangeover > 0 ? stChg * (manualChangeover / csvChangeover) : 0;
      const reason = normalizeDowntimeReason(s);
      addBucket(reason, scaledBreakdown, scaledChangeover, s.name ? String(s.name).trim() : '');
    }

    if (csvBreakdown === 0 && manualBreakdown > 0) {
      addBucket('Unplanned Breakdowns (Manual)', manualBreakdown, 0, 'Manual');
    }
    if (csvChangeover === 0 && manualChangeover > 0) {
      addBucket('Setup / Changeovers (Manual)', 0, manualChangeover, 'Manual');
    }

    const items = [];
    groups.forEach(function (entry) {
      if (entry.minutes > 0) {
        items.push(entry);
      }
    });

    items.sort(function (a, b) {
      return (b.minutes - a.minutes) || a.reason.localeCompare(b.reason);
    });

    const totalDowntimeMin = items.reduce(function (acc, item) {
      return acc + item.minutes;
    }, 0);

    let runningPct = 0;
    for (let i = 0; i < items.length; i++) {
      const pct = totalDowntimeMin > 0 ? (items[i].minutes / totalDowntimeMin) * 100 : 0;
      runningPct += pct;
      items[i].pct = pct;
      items[i].cumulativePct = i === items.length - 1 ? 100 : Math.min(100, runningPct);
    }

    return {
      items: items,
      totalDowntimeMin: totalDowntimeMin,
      csvBreakdown: csvBreakdown,
      csvChangeover: csvChangeover,
      manualBreakdown: manualBreakdown,
      manualChangeover: manualChangeover
    };
  }

  // ===========================================================================
  // 3. KANBAN SIZING ENGINE
  // ===========================================================================

  /**
   * Compute Kanban container/card count:
   *   N = ceil( D * L * (1 + a) / C )
   *
   * Supports either `demandPerHour` directly OR `shiftDemand` + `shiftHours > 0`,
   * and either `safetyFactor` (decimal, e.g. 0.15) OR `safetyFactorPct` (e.g. 15).
   *
   * @param {Object} input
   * @returns {Object}
   */
  function computeKanban(input) {
    const k = input && typeof input === 'object' ? input : {};

    const dph = parseFiniteNum(k.demandPerHour);
    const shiftDemand = parseFiniteNum(k.shiftDemand);
    const shiftHours = parseFiniteNum(k.shiftHours);

    let D = null;
    if (dph !== null) {
      D = dph;
    } else if (shiftDemand !== null && shiftHours !== null && shiftHours > 0) {
      D = shiftDemand / shiftHours;
    } else {
      return { valid: false, cards: 0, rawCards: 0, demandPerHour: 0 };
    }

    const L = parseFiniteNum(k.leadTimeHours);
    const C = parseFiniteNum(k.binSize);

    const sf = parseFiniteNum(k.safetyFactor);
    const sfPct = parseFiniteNum(k.safetyFactorPct);
    let a = null;
    if (sf !== null) {
      a = sf;
    } else if (sfPct !== null) {
      a = sfPct / 100;
    }

    if (D < 0 || L === null || L < 0 || C === null || C <= 0 || a === null || a < 0) {
      return {
        valid: false,
        cards: 0,
        rawCards: 0,
        demandPerHour: D >= 0 ? D : 0
      };
    }

    const rawCards = (D * L * (1 + a)) / C;
    // Guard against IEEE-754 float overshoot on exact integers while ensuring any
    // strictly positive ratio (< 1e-9) still rounds up to at least 1 card.
    const cards = rawCards <= 0 ? 0 : Math.max(1, Math.ceil(rawCards - 1e-9));

    return {
      valid: true,
      demandPerHour: D,
      leadTimeHours: L,
      binSize: C,
      safetyFactor: a,
      rawCards: rawCards,
      cards: cards
    };
  }

  // ===========================================================================
  // 4. LITTLE'S LAW ENGINE
  // ===========================================================================

  /**
   * Solve or verify Little's Law: WIP = Throughput * LeadTime.
   * Accepts any 2 finite non-negative inputs to solve for the 3rd, or all 3
   * inputs to verify consistency (`solvedFor: 'verify'`).
   *
   * @param {Object} input
   * @returns {Object}
   */
  function computeLittlesLaw(input) {
    const l = input && typeof input === 'object' ? input : {};
    const wip = parseFiniteNum(l.wip);
    const throughput = parseFiniteNum(l.throughput);
    const leadTime = parseFiniteNum(l.leadTime);

    const count = (wip !== null ? 1 : 0) + (throughput !== null ? 1 : 0) + (leadTime !== null ? 1 : 0);

    if (count < 2) {
      return {
        valid: false,
        wip: wip !== null ? wip : 0,
        throughput: throughput !== null ? throughput : 0,
        leadTime: leadTime !== null ? leadTime : 0,
        solvedFor: null
      };
    }

    if (count === 3) {
      const nonNeg = wip >= 0 && throughput >= 0 && leadTime >= 0;
      const consistent = nonNeg && Math.abs(wip - throughput * leadTime) <= 1e-6 * Math.max(1, Math.abs(wip));
      return {
        valid: consistent,
        wip: wip,
        throughput: throughput,
        leadTime: leadTime,
        solvedFor: 'verify'
      };
    }

    // Exactly 2 finite fields provided -> solve for the missing 1
    if (leadTime === null) {
      if (throughput <= 0 || wip < 0) {
        return { valid: false, wip: wip, throughput: throughput, leadTime: 0, solvedFor: 'leadTime' };
      }
      return {
        valid: true,
        wip: wip,
        throughput: throughput,
        leadTime: wip / throughput,
        solvedFor: 'leadTime'
      };
    }

    if (wip === null) {
      if (throughput < 0 || leadTime < 0) {
        return { valid: false, wip: 0, throughput: throughput, leadTime: leadTime, solvedFor: 'wip' };
      }
      return {
        valid: true,
        wip: throughput * leadTime,
        throughput: throughput,
        leadTime: leadTime,
        solvedFor: 'wip'
      };
    }

    // throughput === null
    if (leadTime <= 0 || wip < 0) {
      return { valid: false, wip: wip, throughput: 0, leadTime: leadTime, solvedFor: 'throughput' };
    }
    return {
      valid: true,
      wip: wip,
      throughput: wip / leadTime,
      leadTime: leadTime,
      solvedFor: 'throughput'
    };
  }

  // ===========================================================================
  // 5. BOTTLENECK, RPW LINE BALANCING, & TOC THROUGHPUT ACCOUNTING
  // ===========================================================================

  /**
   * Normalize a station entry into canonical seconds & minutes cycle-time fields
   * while preserving any existing station metadata (breakdowns, defects, reason).
   *
   * @param {Object|number} raw
   * @param {number} idx
   * @returns {Object}
   */
  function normalizeBottleneckStation(raw, idx) {
    const stationNumber = idx + 1;
    if (typeof raw === 'number') {
      const sec = Number.isFinite(raw) && raw > 0 ? raw : 0;
      return {
        stationNumber: stationNumber,
        name: 'Station ' + stationNumber,
        cycleSec: sec,
        cycleMin: sec / 60
      };
    }

    const s = raw && typeof raw === 'object' ? raw : {};
    const name = s.name !== undefined && String(s.name).trim() !== ''
      ? String(s.name).trim()
      : 'Station ' + stationNumber;

    let cycleSec = 0;
    const rawSec = parseFiniteNum(s.cycleSec !== undefined ? s.cycleSec : s.cycleTimeSec);
    const rawMin = parseFiniteNum(s.cycleMin !== undefined ? s.cycleMin : s.cycleTimeMin);
    if (rawSec !== null && rawSec > 0) {
      cycleSec = rawSec;
    } else if (rawMin !== null && rawMin > 0) {
      cycleSec = Math.round(rawMin * 60 * 1e6) / 1e6;
    }

    return Object.assign({}, s, {
      stationNumber: stationNumber,
      name: name,
      cycleSec: cycleSec,
      cycleMin: cycleSec / 60
    });
  }

  /**
   * Compute station capacities, Takt time, line bottleneck, utilization,
   * shift capacity, and capacity gap.
   *
   * Primary Step-2 object signature:
   *   computeBottleneck({ availableTimeSec, demand, stations })
   * Legacy positional signature (kept for backward compatibility):
   *   computeBottleneck(stations, plannedTimeMin, demand)
   *
   * Formulas:
   *   Takt Time       = Available Time / Demand
   *   Utilization     = Cycle Time / Takt Time
   *   Bottleneck      = station with longest Cycle Time
   *   Shift Capacity  = floor(Available Time / Bottleneck Cycle Time)
   *   Capacity Gap    = Demand - Shift Capacity
   *
   * @param {Object|Array<Object>} inputOrStations
   * @param {number} [legacyPlannedMin]
   * @param {number} [legacyDemand]
   * @returns {Object}
   */
  function computeBottleneck(inputOrStations, legacyPlannedMin, legacyDemand) {
    let availableTimeSec = 0;
    let demand = 0;
    let rawStations = [];

    if (Array.isArray(inputOrStations)) {
      rawStations = inputOrStations;
      const planMin = parseFiniteNum(legacyPlannedMin);
      availableTimeSec = planMin !== null && planMin > 0 ? Math.round(planMin * 60 * 1e6) / 1e6 : 0;
      const dem = parseFiniteNum(legacyDemand);
      demand = dem !== null && dem > 0 ? dem : 0;
    } else {
      const cfg = inputOrStations && typeof inputOrStations === 'object' ? inputOrStations : {};
      rawStations = Array.isArray(cfg.stations) ? cfg.stations : [];
      const secArg = parseFiniteNum(
        cfg.availableTimeSec !== undefined ? cfg.availableTimeSec : cfg.availableSec
      );
      const minArg = parseFiniteNum(cfg.availableTimeMin);
      if (secArg !== null && secArg > 0) {
        availableTimeSec = secArg;
      } else if (minArg !== null && minArg > 0) {
        availableTimeSec = Math.round(minArg * 60 * 1e6) / 1e6;
      }
      const dem = parseFiniteNum(cfg.demand);
      demand = dem !== null && dem > 0 ? dem : 0;
    }

    const normalized = rawStations.map(normalizeBottleneckStation);
    const taktSec = (availableTimeSec > 0 && demand > 0) ? availableTimeSec / demand : 0;
    const taktMin = taktSec / 60;

    const rows = normalized.map(function (s) {
      const rawCapPerShift = (s.cycleSec > 0 && availableTimeSec > 0) ? availableTimeSec / s.cycleSec : 0;
      const capPerShift = rawCapPerShift > 0 ? Math.floor(rawCapPerShift + 1e-9) : 0;
      const utilization = taktSec > 0 ? s.cycleSec / taktSec : 0;
      const utilPct = utilization * 100;
      const overTakt = taktSec > 0 && s.cycleSec > taktSec;
      return Object.assign({}, s, {
        rawCapPerShift: rawCapPerShift,
        capPerShift: capPerShift,
        utilization: utilization,
        utilPct: utilPct,
        overTakt: overTakt
      });
    });

    let bottleneck = rows[0] || {
      stationNumber: 0,
      name: 'None',
      cycleSec: 0,
      cycleMin: 0,
      rawCapPerShift: 0,
      capPerShift: 0,
      utilization: 0,
      utilPct: 0,
      overTakt: false
    };
    for (let i = 1; i < rows.length; i++) {
      if (rows[i].cycleSec > bottleneck.cycleSec) {
        bottleneck = rows[i];
      }
    }

    const tiedBottlenecks = bottleneck.cycleSec > 0
      ? rows.filter(function (r) { return Math.abs(r.cycleSec - bottleneck.cycleSec) < 1e-9; })
      : [];

    const rawShiftCapacity = (bottleneck.cycleSec > 0 && availableTimeSec > 0)
      ? availableTimeSec / bottleneck.cycleSec
      : 0;
    const shiftCapacity = rawShiftCapacity > 0 ? Math.floor(rawShiftCapacity + 1e-9) : 0;
    const capacityGap = demand - shiftCapacity;
    const rawCapacityGap = demand - rawShiftCapacity;
    const shortfall = Math.max(0, capacityGap);
    const valid = rows.length > 0 && availableTimeSec > 0 && demand > 0 && bottleneck.cycleSec > 0;

    return {
      valid: valid,
      availableTimeSec: availableTimeSec,
      availableTimeMin: availableTimeSec / 60,
      demand: demand,
      taktSec: taktSec,
      taktMin: taktMin,
      rows: rows,
      bottleneck: bottleneck,
      bottleneckIndex: bottleneck.stationNumber > 0 ? bottleneck.stationNumber - 1 : -1,
      bottleneckStationNumber: bottleneck.stationNumber,
      tiedBottlenecks: tiedBottlenecks,
      rawShiftCapacity: rawShiftCapacity,
      shiftCapacity: shiftCapacity,
      capacityGap: capacityGap,
      rawCapacityGap: rawCapacityGap,
      lineCap: rawShiftCapacity,
      shortfall: shortfall
    };
  }

  /**
   * Helgeson-Birnie Ranked Positional Weight (RPW) assembly line balancing.
   *
   * Supports both positional `computeRPW(tasks, taktSec)` and object
   * `computeRPW({ tasks, taktSec })` signatures.
   *
   * Formulas:
   *   RPW(i)           = t_i + sum(t_j for all downstream followers j of i)
   *   Theoretical Min  = ceil(sum(t_i) / Takt)
   *   Line Efficiency  = sum(t_i) / (Stations * Takt)
   *   Balance Delay    = 1 - Line Efficiency
   *   Smoothness Index = sqrt(sum((ST_max - ST_k)^2))
   *
   * @param {Array<Object>|Object} tasksOrConfig
   * @param {number} [legacyTaktSec]
   * @returns {Object}
   */
  function computeRPW(tasksOrConfig, legacyTaktSec) {
    let rawTasks = [];
    let taktInput = legacyTaktSec;
    if (Array.isArray(tasksOrConfig)) {
      rawTasks = tasksOrConfig;
    } else {
      const cfg = tasksOrConfig && typeof tasksOrConfig === 'object' ? tasksOrConfig : {};
      rawTasks = Array.isArray(cfg.tasks) ? cfg.tasks : [];
      taktInput = cfg.taktSec !== undefined ? cfg.taktSec : cfg.takt;
    }

    const parsedTakt = parseFiniteNum(taktInput);
    const taktSec = parsedTakt !== null && parsedTakt > 0 ? parsedTakt : 0;

    const taskList = rawTasks.map(function (raw, idx) {
      const t = raw && typeof raw === 'object' ? raw : {};
      const id = String(t.id !== undefined ? t.id : (t.name !== undefined ? t.name : 'T' + (idx + 1))).trim() || ('T' + (idx + 1));
      const name = String(t.name !== undefined ? t.name : id).trim() || id;
      const parsedTime = parseFiniteNum(t.time);
      const time = parsedTime !== null && parsedTime > 0 ? parsedTime : 0;
      const rawPreds = Array.isArray(t.preds)
        ? t.preds
        : (typeof t.preds === 'string' ? t.preds.split(/[,;\s]+/) : []);
      const preds = rawPreds
        .map(function (p) { return String(p == null ? '' : p).trim(); })
        .filter(function (p) { return p && p !== id; });
      return { id: id, name: name, time: time, preds: preds };
    });

    const taskMap = new Map();
    taskList.forEach(function (t) {
      taskMap.set(t.id, t);
    });

    const succMap = new Map();
    taskList.forEach(function (t) { succMap.set(t.id, []); });
    taskList.forEach(function (t) {
      t.preds.forEach(function (p) {
        if (succMap.has(p) && succMap.get(p).indexOf(t.id) === -1) {
          succMap.get(p).push(t.id);
        }
      });
    });

    function getDescendants(id, visited) {
      const seen = visited || new Set();
      const succs = succMap.get(id) || [];
      for (let i = 0; i < succs.length; i++) {
        const s = succs[i];
        if (!seen.has(s)) {
          seen.add(s);
          getDescendants(s, seen);
        }
      }
      return seen;
    }

    const rpwList = taskList.map(function (t) {
      const desc = getDescendants(t.id);
      let weight = t.time;
      desc.forEach(function (dId) {
        const dt = taskMap.get(dId);
        if (dt) weight += dt.time;
      });
      return Object.assign({}, t, {
        followers: Array.from(desc),
        rpw: weight
      });
    });

    // Sort descending by RPW, tie-break by task time desc, then ID asc
    const sorted = rpwList.slice().sort(function (a, b) {
      return (b.rpw - a.rpw) || (b.time - a.time) || a.id.localeCompare(b.id);
    });

    const overTaktTasks = taktSec > 0
      ? rpwList.filter(function (t) { return t.time > taktSec + 1e-9; })
      : [];

    const totalWork = taskList.reduce(function (acc, t) { return acc + t.time; }, 0);

    if (taktSec <= 0 || taskList.length === 0) {
      return {
        valid: false,
        taktSec: taktSec,
        rpwList: rpwList,
        sortedTasks: sorted,
        stations: [],
        totalWork: totalWork,
        nMin: 0,
        nActual: 0,
        cycleTime: 0,
        efficiency: 0,
        controllingEfficiency: 0,
        balanceDelay: 0,
        smoothnessIndex: 0,
        overTaktTasks: overTaktTasks,
        hasOverTaktTasks: overTaktTasks.length > 0,
        unassignedTasks: sorted,
        hasCycleError: false
      };
    }

    const assigned = new Set();
    const stations = [];
    let safetyGuard = 0;
    const maxLoops = sorted.length + 5;

    while (assigned.size < sorted.length && safetyGuard < maxLoops) {
      safetyGuard++;
      const stTasks = [];
      let stTime = 0;
      let progress = true;
      while (progress) {
        progress = false;
        for (let i = 0; i < sorted.length; i++) {
          const t = sorted[i];
          if (assigned.has(t.id)) continue;
          const predsMet = t.preds.every(function (p) {
            return !taskMap.has(p) || assigned.has(p);
          });
          if (!predsMet) continue;
          // Fit within Takt, or allow a single task exceeding Takt to occupy its own station
          if (stTime + t.time <= taktSec + 1e-9 || (stTasks.length === 0 && t.time > taktSec)) {
            stTasks.push(t);
            stTime += t.time;
            assigned.add(t.id);
            progress = true;
            break; // restart from highest RPW
          }
        }
      }
      if (stTasks.length === 0) break;
      stations.push({
        index: stations.length + 1,
        tasks: stTasks,
        load: stTime,
        idle: Math.max(0, taktSec - stTime),
        overTakt: stTime > taktSec + 1e-9
      });
    }

    const unassignedTasks = sorted.filter(function (t) { return !assigned.has(t.id); });
    const hasCycleError = unassignedTasks.length > 0;

    const nMin = Math.ceil(totalWork / taktSec - 1e-9);
    const nActual = stations.length;
    const loads = stations.map(function (s) { return s.load; });
    const maxLoad = Math.max.apply(null, loads.concat([0]));
    const cycleTime = Math.max.apply(null, [taktSec].concat(loads).concat([1]));
    const efficiency = nActual > 0 ? totalWork / (nActual * taktSec) : 0;
    const controllingEfficiency = nActual > 0 ? totalWork / (nActual * cycleTime) : 0;
    const balanceDelay = nActual > 0 ? 1 - efficiency : 0;
    const smoothnessIndex = Math.sqrt(
      stations.reduce(function (acc, s) { return acc + Math.pow(maxLoad - s.load, 2); }, 0)
    );

    return {
      valid: !hasCycleError,
      taktSec: taktSec,
      rpwList: rpwList,
      sortedTasks: sorted,
      stations: stations,
      totalWork: totalWork,
      nMin: nMin,
      nActual: nActual,
      cycleTime: cycleTime,
      maxLoad: maxLoad,
      efficiency: efficiency,
      controllingEfficiency: controllingEfficiency,
      balanceDelay: balanceDelay,
      smoothnessIndex: smoothnessIndex,
      overTaktTasks: overTaktTasks,
      hasOverTaktTasks: overTaktTasks.length > 0,
      unassignedTasks: unassignedTasks,
      hasCycleError: hasCycleError
    };
  }

  /**
   * Theory of Constraints (TOC) Throughput Accounting product mix optimizer.
   *
   * Supports `tvc` or `materialCost`/`material`, `demand` or `demandCap`, and
   * `bnMin` or `bottleneckMin`. Allows fractional unit allocation up to demand
   * caps so remaining bottleneck minutes are fully utilized.
   *
   * @param {Object} toc
   * @returns {Object}
   */
  function computeTOC(toc) {
    const data = toc && typeof toc === 'object' ? toc : {};
    const products = Array.isArray(data.products) ? data.products : [];
    const capVal = parseFiniteNum(data.bottleneckCapMin);
    const oeVal = parseFiniteNum(data.operatingExpense);
    const cap = capVal !== null && capVal > 0 ? capVal : 0;
    const oe = oeVal !== null && oeVal >= 0 ? oeVal : 0;

    const enriched = products.map(function (p, idx) {
      const prod = p && typeof p === 'object' ? p : {};
      const name = (prod.name && String(prod.name).trim()) || ('Product ' + (idx + 1));
      const price = toNonNeg(prod.price);
      const tvcRaw = prod.tvc !== undefined ? prod.tvc : (prod.materialCost !== undefined ? prod.materialCost : prod.material);
      const tvc = toNonNeg(tvcRaw);
      const demandRaw = prod.demand !== undefined ? prod.demand : prod.demandCap;
      const demand = toNonNeg(demandRaw);
      const bnRaw = prod.bnMin !== undefined ? prod.bnMin : prod.bottleneckMin;
      const bnMin = toNonNeg(bnRaw);
      const throughput = price - tvc;
      const tPerMin = bnMin > 0 ? throughput / bnMin : 0;
      return {
        name: name,
        price: price,
        tvc: tvc,
        demand: demand,
        bnMin: bnMin,
        throughput: throughput,
        tPerMin: tPerMin
      };
    });

    function allocate(list) {
      let rem = cap;
      let totalT = 0;
      const plan = [];
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const maxByCap = p.bnMin > 0 ? rem / p.bnMin : 0;
        const qty = Math.max(0, Math.min(p.demand, maxByCap));
        const usedMin = qty * p.bnMin;
        rem = Math.max(0, rem - usedMin);
        if (rem < 1e-9) rem = 0;
        const contrib = qty * p.throughput;
        totalT += contrib;
        plan.push({
          name: p.name,
          qty: qty,
          usedMin: usedMin,
          tContribution: contrib,
          tPerMin: p.tPerMin,
          unitT: p.throughput,
          bnMin: p.bnMin
        });
      }
      return { plan: plan, totalT: totalT, netProfit: totalT - oe, unusedMin: rem };
    }

    const byTPerMin = enriched.slice().sort(function (a, b) {
      return (b.tPerMin - a.tPerMin) || (b.throughput - a.throughput) || a.name.localeCompare(b.name);
    });
    const byUnitMargin = enriched.slice().sort(function (a, b) {
      return (b.throughput - a.throughput) || (b.tPerMin - a.tPerMin) || a.name.localeCompare(b.name);
    });

    const tRankMap = new Map(byTPerMin.map(function (p, i) { return [p.name, i + 1]; }));
    const mRankMap = new Map(byUnitMargin.map(function (p, i) { return [p.name, i + 1]; }));
    enriched.forEach(function (p) {
      p.tRank = tRankMap.get(p.name) || 0;
      p.marginRank = mRankMap.get(p.name) || 0;
    });

    const optimal = allocate(byTPerMin);
    const marginTrap = allocate(byUnitMargin);
    const trapDiff = optimal.totalT - marginTrap.totalT;

    const optQtyMap = new Map(optimal.plan.map(function (item) { return [item.name, item.qty]; }));
    const plansDiffer = Math.abs(trapDiff) > 1e-6 || marginTrap.plan.some(function (item) {
      return Math.abs((optQtyMap.get(item.name) || 0) - item.qty) > 1e-6;
    });

    return {
      enriched: enriched,
      optimal: optimal,
      marginTrap: marginTrap,
      trapDiff: trapDiff,
      plansDiffer: plansDiffer,
      topMarginProduct: byUnitMargin[0] || null
    };
  }

  // ===========================================================================
  // 6. RFC-4180 / HEADER-AWARE STATION CSV PARSER
  // ===========================================================================

  /**
   * Parse RFC-4180 CSV text into trimmed rows, handling quoted fields with
   * embedded commas/newlines and escaped `""` double quotes.
   *
   * @param {string} text
   * @returns {{ rows: Array<Array<string>>, unclosedQuote: boolean }}
   */
  function parseCsvRows(text) {
    const clean = text.replace(/^\uFEFF/, '');
    const rows = [];
    let currentRow = [];
    let currentField = '';
    let inQuotes = false;

    for (let i = 0; i < clean.length; i++) {
      const ch = clean[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < clean.length && clean[i + 1] === '"') {
            currentField += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          currentField += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && i + 1 < clean.length && clean[i + 1] === '\n') {
          i++;
        }
        currentRow.push(currentField.trim());
        currentField = '';
        if (currentRow.some(function (cell) { return cell !== ''; })) {
          rows.push(currentRow);
        }
        currentRow = [];
      } else {
        currentField += ch;
      }
    }

    currentRow.push(currentField.trim());
    if (currentRow.some(function (cell) { return cell !== ''; })) {
      rows.push(currentRow);
    }

    return { rows: rows, unclosedQuote: inQuotes };
  }

  /**
   * Validate an optional non-negative numeric CSV cell.
   * Empty cells default to 0; non-numeric or negative values return an error string.
   *
   * @param {Array<string>} cols
   * @param {number} idx
   * @param {string} label
   * @param {number} rowNum
   * @param {string} stationName
   * @returns {{ value: number, error: string|null }}
   */
  function parseOptionalCsvNonNeg(cols, idx, label, rowNum, stationName) {
    if (idx < 0 || idx >= cols.length) {
      return { value: 0, error: null };
    }
    const raw = (cols[idx] || '').trim();
    if (raw === '') {
      return { value: 0, error: null };
    }
    const num = parseFiniteNum(raw);
    const prefix = 'Row ' + rowNum + (stationName ? ' ("' + stationName + '")' : '') + ': ';
    if (num === null) {
      return { value: 0, error: prefix + label + ' ("' + raw + '") must be a number.' };
    }
    if (num < 0) {
      return { value: 0, error: prefix + label + ' cannot be negative.' };
    }
    return { value: num, error: null };
  }

  /**
   * Parse station CSV (supporting both 5-column and 6-column layouts and
   * arbitrary column ordering via case-insensitive header matching) with
   * strict descriptive error reporting for malformed files.
   *
   * @param {string} text
   * @returns {{ stations: Array<Object>, error: string|null }}
   */
  function parseStationCsv(text) {
    if (typeof text !== 'string' || text.trim() === '') {
      return { stations: [], error: 'CSV is empty. Provide a header row and at least 1 station row.' };
    }
    if (/\u0000/.test(text)) {
      return { stations: [], error: 'File contains binary bytes and is not a valid text CSV.' };
    }

    const parsedRows = parseCsvRows(text);
    if (parsedRows.unclosedQuote) {
      return { stations: [], error: 'Malformed CSV: unclosed quotation mark (").' };
    }

    const rows = parsedRows.rows;
    if (rows.length < 2) {
      return { stations: [], error: 'CSV must include a header row and at least 1 station data row.' };
    }

    const headers = rows[0].map(function (h) {
      return h.trim().toLowerCase().replace(/\s+/g, '_');
    });

    function findHeaderIndex(candidates) {
      for (let i = 0; i < headers.length; i++) {
        if (candidates.indexOf(headers[i]) !== -1) return i;
      }
      return -1;
    }

    let idxStation = findHeaderIndex(['station', 'station_name', 'name']);
    let idxCycleMin = findHeaderIndex(['cycle_time_min', 'cycle_min', 'cycle_time']);
    let idxCycleSec = findHeaderIndex(['cycle_time_sec', 'cycle_sec', 'cycle_seconds', 'cycle_time_s']);
    let idxBreakdown = findHeaderIndex(['breakdown_min', 'breakdowns_min', 'breakdown']);
    let idxChangeover = findHeaderIndex(['changeover_min', 'changeovers_min', 'changeover']);
    let idxDefects = findHeaderIndex(['defects', 'defect_count']);
    let idxReason = findHeaderIndex(['downtime_reason', 'reason']);

    const hasCycleCol = idxCycleMin !== -1 || idxCycleSec !== -1;
    const headerMatched = idxStation !== -1 && hasCycleCol;
    if (!headerMatched) {
      if (headers.length < 5) {
        return {
          stations: [],
          error: 'Missing required CSV columns. Expected header with "station" and "cycle_time_min" (or "cycle_time_sec"), plus optional breakdown_min, changeover_min, defects, downtime_reason.'
        };
      }
      // Positional fallback (0..4, optional 5) for legacy 5-6 column layouts without standard header names
      idxStation = 0;
      idxCycleMin = 1;
      idxCycleSec = -1;
      idxBreakdown = 2;
      idxChangeover = 3;
      idxDefects = 4;
      idxReason = headers.length > 5 ? 5 : -1;
    }

    const maxRequiredIdx = Math.max(idxStation, idxCycleMin !== -1 ? idxCycleMin : idxCycleSec);
    const stations = [];
    const rowErrors = [];

    for (let r = 1; r < rows.length; r++) {
      const rowNum = r + 1;
      const cols = rows[r];
      if (!headerMatched && cols.length < 5) {
        rowErrors.push('Row ' + rowNum + ': expected at least 5 columns (found ' + cols.length + ').');
        continue;
      }
      if (headerMatched && cols.length <= maxRequiredIdx) {
        rowErrors.push('Row ' + rowNum + ': missing required station or cycle time column.');
        continue;
      }

      const name = (cols[idxStation] || '').trim();
      if (!name) {
        rowErrors.push('Row ' + rowNum + ': station name is empty.');
        continue;
      }

      let ctMin = idxCycleMin !== -1 ? parseFiniteNum(cols[idxCycleMin]) : null;
      let ctSec = idxCycleSec !== -1 ? parseFiniteNum(cols[idxCycleSec]) : null;
      if (ctMin !== null && ctMin > 0) {
        ctSec = Math.round(ctMin * 60 * 1e6) / 1e6;
      } else if (ctSec !== null && ctSec > 0) {
        ctMin = ctSec / 60;
      } else {
        rowErrors.push('Row ' + rowNum + ' ("' + name + '"): cycle time must be a positive number.');
        continue;
      }

      const brkRes = parseOptionalCsvNonNeg(cols, idxBreakdown, 'breakdown_min', rowNum, name);
      const chgRes = parseOptionalCsvNonNeg(cols, idxChangeover, 'changeover_min', rowNum, name);
      const defRes = parseOptionalCsvNonNeg(cols, idxDefects, 'defects', rowNum, name);
      if (brkRes.error) { rowErrors.push(brkRes.error); continue; }
      if (chgRes.error) { rowErrors.push(chgRes.error); continue; }
      if (defRes.error) { rowErrors.push(defRes.error); continue; }

      const rawReason = idxReason >= 0 && idxReason < cols.length ? cols[idxReason].trim() : '';
      const downtimeReason = (!rawReason || /^none$/i.test(rawReason) || /^n\/a$/i.test(rawReason))
        ? 'None'
        : rawReason;

      stations.push({
        name: name,
        cycleMin: ctMin,
        cycleSec: ctSec,
        breakdownMin: brkRes.value,
        changeoverMin: chgRes.value,
        defects: Math.trunc(defRes.value),
        downtimeReason: downtimeReason
      });
    }

    if (rowErrors.length > 0) {
      const summary = rowErrors.slice(0, 3).join(' ') +
        (rowErrors.length > 3 ? ' (+' + (rowErrors.length - 3) + ' more error(s))' : '');
      return { stations: [], error: summary };
    }

    if (stations.length === 0) {
      return { stations: [], error: 'No valid station rows found in CSV.' };
    }

    return { stations: stations, error: null };
  }

  // ===========================================================================
  // 8. SMED CHANGEOVER ANALYSIS & EPQ LOT-SIZE IMPACT
  // ===========================================================================

  /**
   * Compute Single-Minute Exchange of Die (SMED) changeover metrics.
   *
   * Evaluates baseline stoppage time, Stage 1 conversion of Internal tasks
   * to External offline preparation, Stage 2 internal task time improvements,
   * annual capacity hours recovered, and EPQ lot-size reduction.
   *
   * @param {Object} input
   * @param {Array<{name: string, minutes: number, tag: string}>} input.tasks
   * @param {Array<{taskIndex?: number, taskName?: string, newMinutes: number, note?: string}>} [input.improvements]
   * @param {number} [input.changeoversPerDay=0]
   * @param {number} [input.workingDaysPerYear=0]
   * @returns {Object}
   */
  function computeSMED(input) {
    const src = input && typeof input === 'object' ? input : {};
    const rawTasks = Array.isArray(src.tasks) ? src.tasks : [];
    const rawImprovements = Array.isArray(src.improvements) ? src.improvements : [];

    const coDayNum = parseFiniteNum(src.changeoversPerDay);
    const changeoversPerDay = coDayNum !== null && coDayNum >= 0 ? coDayNum : 0;
    const daysNum = parseFiniteNum(src.workingDaysPerYear);
    const workingDaysPerYear = daysNum !== null && daysNum >= 0 ? daysNum : 0;

    // Normalize baseline tasks and Internal / External tags
    const tasks = rawTasks.map(function (t, idx) {
      const name = t && typeof t.name === 'string' && t.name.trim() !== ''
        ? t.name.trim()
        : 'Task ' + (idx + 1);
      const rawTag = t && typeof t.tag === 'string' ? t.tag.trim().toLowerCase() : 'internal';
      const tag = rawTag === 'external' ? 'External' : 'Internal';
      const beforeMin = toNonNeg(t ? t.minutes : 0);
      return {
        index: idx,
        name: name,
        tag: tag,
        beforeMin: beforeMin,
        afterMin: beforeMin,
        improved: false,
        improvementNote: ''
      };
    });

    // Apply improvement rows to matching task (by valid taskIndex, else exact case-insensitive taskName)
    const appliedImprovements = [];
    rawImprovements.forEach(function (imp, impIdx) {
      if (!imp || typeof imp !== 'object') return;
      const newMinParsed = parseFiniteNum(imp.newMinutes);
      if (newMinParsed === null || newMinParsed < 0) return;

      let targetIdx = -1;
      const idxParsed = parseFiniteNum(imp.taskIndex);
      if (idxParsed !== null && Number.isInteger(idxParsed) && idxParsed >= 0 && idxParsed < tasks.length) {
        targetIdx = idxParsed;
      } else if (typeof imp.taskName === 'string' && imp.taskName.trim() !== '') {
        const needle = imp.taskName.trim().toLowerCase();
        targetIdx = tasks.findIndex(function (t) {
          return t.name.toLowerCase() === needle;
        });
      }
      if (targetIdx === -1) return;

      const targetTask = tasks[targetIdx];
      const prevMin = targetTask.afterMin;
      targetTask.afterMin = newMinParsed;
      targetTask.improved = newMinParsed !== targetTask.beforeMin;
      if (typeof imp.note === 'string' && imp.note.trim() !== '') {
        targetTask.improvementNote = imp.note.trim();
      }
      appliedImprovements.push({
        improvementIndex: impIdx,
        taskIndex: targetIdx,
        taskName: targetTask.name,
        tag: targetTask.tag,
        fromMin: prevMin,
        newMinutes: newMinParsed,
        note: imp.note ? String(imp.note).trim() : ''
      });
    });

    const totalTasks = tasks.length;
    let totalBeforeMin = 0;
    let externalCount = 0;
    let externalBeforeMin = 0;
    let afterConversionMin = 0;
    let afterImprovementsMin = 0;

    tasks.forEach(function (t) {
      totalBeforeMin += t.beforeMin;
      if (t.tag === 'External') {
        externalCount += 1;
        externalBeforeMin += t.beforeMin;
      } else {
        afterConversionMin += t.beforeMin;
        afterImprovementsMin += t.afterMin;
      }
    });

    const internalCount = totalTasks - externalCount;
    const externalPct = totalTasks > 0 ? (externalCount / totalTasks) * 100 : 0;
    const conversionSavedMin = totalBeforeMin - afterConversionMin;
    const improvementSavedMin = afterConversionMin - afterImprovementsMin;
    const minutesSaved = totalBeforeMin - afterImprovementsMin;
    const percentSaved = totalBeforeMin > 0 ? (minutesSaved / totalBeforeMin) * 100 : 0;
    const hoursRecoveredPerYear = (minutesSaved * changeoversPerDay * workingDaysPerYear) / 60;
    const epqRatio = totalBeforeMin > 0 ? Math.max(0, afterImprovementsMin) / totalBeforeMin : 0;
    const epqReduction = totalBeforeMin > 0 ? 1 - Math.sqrt(epqRatio) : 0;
    const epqReductionPct = epqReduction * 100;

    return {
      tasks: tasks,
      appliedImprovements: appliedImprovements,
      totalTasks: totalTasks,
      externalCount: externalCount,
      internalCount: internalCount,
      externalPct: externalPct,
      externalBeforeMin: externalBeforeMin,
      totalBeforeMin: totalBeforeMin,
      afterConversionMin: afterConversionMin,
      afterImprovementsMin: afterImprovementsMin,
      conversionSavedMin: conversionSavedMin,
      improvementSavedMin: improvementSavedMin,
      minutesSaved: minutesSaved,
      percentSaved: percentSaved,
      changeoversPerDay: changeoversPerDay,
      workingDaysPerYear: workingDaysPerYear,
      hoursRecoveredPerYear: hoursRecoveredPerYear,
      epqReduction: epqReduction,
      epqReductionPct: epqReductionPct
    };
  }

  // ===========================================================================
  // PUBLIC EXPORT
  // ===========================================================================
  const api = {
    parseFiniteNum: parseFiniteNum,
    toNonNeg: toNonNeg,
    hasOpt: hasOpt,
    computeOEE: computeOEE,
    computeDowntimePareto: computeDowntimePareto,
    computeKanban: computeKanban,
    computeLittlesLaw: computeLittlesLaw,
    computeBottleneck: computeBottleneck,
    computeRPW: computeRPW,
    computeTOC: computeTOC,
    parseStationCsv: parseStationCsv,
    computeSMED: computeSMED
  };

  if (globalScope && typeof globalScope === 'object') {
    globalScope.LineDiagCalc = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
