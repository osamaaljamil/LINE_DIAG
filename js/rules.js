/**
 * Line Diagnostic PWA — Rule-Based Triage & Ranked Diagnosis Engine
 *
 * Pure deterministic engineering rules (no AI, no DOM dependencies).
 * Every threshold, routing decision, input prefill, and gain calculation is
 * explicitly documented so an industrial engineer can trace and explain each rule.
 *
 * Exposes `window.LineDiagRules` in browsers and `module.exports` in Node.
 */
(function (globalScope) {
  'use strict';

  // ===========================================================================
  // 1. SYMPTOM TRIAGE BRANCH DEFINITIONS (5 SHOP-FLOOR ENTRY POINTS)
  // ===========================================================================

  /**
   * Five shop-floor symptom entry points, each asking 3 concise Yes/No questions.
   * Questions are answered 'yes' | 'no' (or null when unanswered).
   */
  const TRIAGE_BRANCHES = [
    {
      id: 'output',
      title: 'Output below target',
      shortHint: 'Shift output falls short of customer demand',
      questions: [
        'Does WIP consistently pile up right in front of one slowest station?',
        'Is the line losing time to breakdowns, changeovers, or slow cycles?',
        'Do multiple products compete for time on the constrained machine?'
      ]
    },
    {
      id: 'wip',
      title: 'Long lead time or high WIP',
      shortHint: 'Excess inventory sitting on the floor and slow order turnaround',
      questions: [
        'Do you want to quantify how cutting WIP lowers lead time at current throughput?',
        'Are you sizing pull containers/cards to cap WIP between operations?',
        'Are manual workstation task times uneven relative to Takt Time?'
      ]
    },
    {
      id: 'stops',
      title: 'Frequent stops',
      shortHint: 'Repeated machine breakdowns or minor stoppages',
      questions: [
        'Are stops concentrated on the line bottleneck station?',
        'Is equipment Availability below 85% due to unplanned stops?',
        'Do you have downtime reasons by station to rank the top losses?'
      ]
    },
    {
      id: 'scrap',
      title: 'Scrap or rework',
      shortHint: 'Excess defective units, startup rejects, or rework',
      questions: [
        'Do you need to separate startup rejects from steady-state production rejects?',
        'Is scrap happening at or downstream of the constraint station?',
        'Is First-Pass Quality below 95% on the shift?'
      ]
    },
    {
      id: 'changeover',
      title: 'Long changeovers',
      shortHint: 'Extended setup times reducing planned production time',
      questions: [
        'Can setup elements (fetching dies, pre-heating, staging tools) be separated from machine-stopped internal time (SMED)?',
        'Are you switching frequently among SKUs with different margins and constraint minutes?',
        'Do changeovers consume more than 10% of Planned Production Time?'
      ]
    }
  ];

  /**
   * Rule-based router for each triage branch.
   * Returns which module to open (`targetTab`), the method name (`methodName`),
   * the justification (`why`), and any sensible input prefills (`prefills`).
   *
   * @param {string} branchId
   * @param {Object} answers  Map of question index ('0','1','2') -> 'yes' | 'no'
   * @param {Object} context  Current diagnostic outputs { oeeRes, bnRes, state }
   * @returns {Object|null}
   */
  function resolveTriageRoute(branchId, answers, context) {
    const ans = answers && typeof answers === 'object' ? answers : {};
    const ctx = context && typeof context === 'object' ? context : {};
    const state = ctx.state || {};
    const oeeRes = ctx.oeeRes || {};
    const bnRes = ctx.bnRes || {};

    const q0 = ans[0] === 'yes' ? 'yes' : (ans[0] === 'no' ? 'no' : null);
    const q1 = ans[1] === 'yes' ? 'yes' : (ans[1] === 'no' ? 'no' : null);
    const q2 = ans[2] === 'yes' ? 'yes' : (ans[2] === 'no' ? 'no' : null);

    const plannedSec = oeeRes.plannedTime > 0 ? Math.round(oeeRes.plannedTime * 60) : (state.bnAvailableSec || 27000);
    const plannedHours = plannedSec > 0 ? Number((plannedSec / 3600).toFixed(2)) : 8;
    const shiftDemand = state.shiftDemand > 0 ? state.shiftDemand : 320;
    const hourlyThroughput = plannedHours > 0 && bnRes.shiftCapacity > 0
      ? Math.max(1, Math.round(bnRes.shiftCapacity / plannedHours))
      : 60;

    // Branch 1: Output below target
    if (branchId === 'output') {
      // Rule T-OUT-1: Multi-SKU competition on constraint -> TOC Product Mix
      if (q2 === 'yes' && (q0 === 'yes' || q1 === 'no')) {
        return {
          branchId: branchId,
          targetTab: 'toc',
          methodName: 'TOC Product Mix (Throughput / Bottleneck Min)',
          pathLabel: 'Output below target → TOC Mix',
          why: 'When multiple SKUs compete for bottleneck minutes, maximizing Throughput per Bottleneck Minute ($/min) recovers immediate output without extra hours.',
          prefillSummary: `Synced bottleneck weekly capacity from OEE/shift context (${state.toc && state.toc.bottleneckCapMin ? state.toc.bottleneckCapMin : 2400} min/wk).`,
          prefills: {}
        };
      }
      // Rule T-OUT-2: Localized WIP pileup without broad OEE stops -> Bottleneck Finder
      if (q0 === 'yes' && q1 === 'no') {
        return {
          branchId: branchId,
          targetTab: 'bottleneck',
          methodName: 'Bottleneck Finder (Takt vs. Cycle Time)',
          pathLabel: 'Output below target → Bottleneck Finder',
          why: 'WIP piling ahead of one station points to a cycle-time constraint exceeding Takt Time. Compare every station cycle time against Takt first.',
          prefillSummary: `Prefilled Available Time = ${plannedSec.toLocaleString()} s (from OEE Planned Time) and Shift Demand = ${shiftDemand} units.`,
          prefills: {
            bnAvailableSec: plannedSec,
            shiftDemand: shiftDemand
          }
        };
      }
      // Rule T-OUT-3 (Default): Broad machine losses -> OEE Loss Tree
      return {
        branchId: branchId,
        targetTab: 'oee',
        methodName: 'OEE Loss Tree (Availability × Performance × Quality)',
        pathLabel: 'Output below target → OEE Loss Tree',
        why: 'OEE isolates whether lost shift output comes from Availability stops, slow cycle Performance, or Quality rejects, and quantifies breakdown recovery.',
        prefillSummary: 'Active shift inputs and station downtime totals loaded in OEE Loss Tree.',
        prefills: {}
      };
    }

    // Branch 2: Long lead time or high WIP
    if (branchId === 'wip') {
      // Rule T-WIP-1: Sizing Kanban containers/cards -> Kanban Sizing
      if (q1 === 'yes') {
        return {
          branchId: branchId,
          targetTab: 'kanban',
          methodName: 'Kanban Sizing (Pull Container Cap)',
          pathLabel: 'High WIP → Kanban Sizing',
          why: 'Kanban sizing computes N = ceil(D × L × (1 + a) / C) to cap maximum authorized WIP in the pull loop.',
          prefillSummary: `Prefilled Shift Demand = ${shiftDemand} units and Shift Length = ${plannedHours} h.`,
          prefills: {
            kanban: {
              shiftDemand: shiftDemand,
              shiftHours: plannedHours
            }
          }
        };
      }
      // Rule T-WIP-2: Before/after WIP & lead time quantification -> Little's Law
      if (q0 === 'yes') {
        const beforeWip = state.littlesLaw && state.littlesLaw.wipBefore > 0 ? state.littlesLaw.wipBefore : Math.round(hourlyThroughput * 10);
        const afterWip = state.littlesLaw && state.littlesLaw.wipAfter > 0 ? state.littlesLaw.wipAfter : Math.round(hourlyThroughput * 4);
        return {
          branchId: branchId,
          targetTab: 'littles-law',
          methodName: "Little's Law (Lead Time = WIP / Throughput)",
          pathLabel: "Long lead time → Little's Law",
          why: "Little's Law proves how reducing WIP directly cuts manufacturing lead time when line throughput is held steady.",
          prefillSummary: `Prefilled Throughput = ${hourlyThroughput} units/h (from line capacity) with Before/After WIP comparison.`,
          prefills: {
            littlesLaw: {
              throughput: hourlyThroughput,
              wipBefore: beforeWip,
              wipAfter: afterWip
            }
          }
        };
      }
      // Rule T-WIP-3: Uneven manual task distribution -> RPW Line Balancing
      if (q2 === 'yes') {
        const targetTakt = bnRes.taktSec > 0 ? Math.max(1, Math.round(bnRes.taktSec)) : (state.rpwTaktSec || 42);
        return {
          branchId: branchId,
          targetTab: 'balancing',
          methodName: 'RPW Line Balancing (Helgeson-Birnie)',
          pathLabel: 'High WIP → RPW Line Balancing',
          why: 'Uneven workstation task loads cause inter-station WIP buildup. RPW packs precedence tasks evenly under Takt.',
          prefillSummary: `Prefilled Target Takt Time = ${targetTakt} s (synced from Bottleneck Takt).`,
          prefills: {
            rpwTaktSec: targetTakt
          }
        };
      }
      // Rule T-WIP-4 (Fallback): Find the constraint pacing WIP buildup
      return {
        branchId: branchId,
        targetTab: 'bottleneck',
        methodName: 'Bottleneck Finder (Constraint Identification)',
        pathLabel: 'Long lead time → Bottleneck Finder',
        why: 'High WIP piles form immediately upstream of the bottleneck. Identify which station exceeds Takt Time first.',
        prefillSummary: `Prefilled Available Time = ${plannedSec.toLocaleString()} s and Demand = ${shiftDemand} units.`,
        prefills: {
          bnAvailableSec: plannedSec,
          shiftDemand: shiftDemand
        }
      };
    }

    // Branch 3: Frequent stops
    if (branchId === 'stops') {
      // Rule T-STP-1: Constraint-specific stops with overall Availability healthy -> Bottleneck Finder
      if (q0 === 'yes' && q1 === 'no') {
        return {
          branchId: branchId,
          targetTab: 'bottleneck',
          methodName: 'Bottleneck Finder (Constraint Utilization)',
          pathLabel: 'Frequent stops → Bottleneck Finder',
          why: 'Stops occurring directly on the bottleneck eliminate line capacity one-for-one. Quantify the constraint gap first.',
          prefillSummary: `Prefilled Available Time = ${plannedSec.toLocaleString()} s and Demand = ${shiftDemand} units.`,
          prefills: {
            bnAvailableSec: plannedSec,
            shiftDemand: shiftDemand
          }
        };
      }
      // Rule T-STP-2: Availability / Downtime Pareto analysis -> OEE Loss Tree
      return {
        branchId: branchId,
        targetTab: 'oee',
        methodName: 'OEE Loss Tree & Downtime Pareto',
        pathLabel: 'Frequent stops → OEE & Downtime Pareto',
        why: 'Combines Availability loss math with the CSV-backed Downtime Pareto chart to rank the vital-few breakdown causes and recovery units.',
        prefillSummary: 'Opened OEE Loss Tree with breakdown/changeover inputs and Downtime Pareto active.',
        prefills: {}
      };
    }

    // Branch 4: Scrap or rework
    if (branchId === 'scrap') {
      // Rule T-SCR-1: Downstream constraint scrap check when Quality >= 95% -> Bottleneck Finder
      if (q1 === 'yes' && q2 === 'no') {
        return {
          branchId: branchId,
          targetTab: 'bottleneck',
          methodName: 'Bottleneck Finder (Protected Constraint Capacity)',
          pathLabel: 'Scrap/rework → Bottleneck Finder',
          why: 'Defects scrapped after the bottleneck destroy scarce constraint minutes already spent. Verify bottleneck load and capacity gap.',
          prefillSummary: `Prefilled Available Time = ${plannedSec.toLocaleString()} s and Demand = ${shiftDemand} units.`,
          prefills: {
            bnAvailableSec: plannedSec,
            shiftDemand: shiftDemand
          }
        };
      }
      // Rule T-SCR-2: Quality loss & Six Big Losses split -> OEE Loss Tree
      return {
        branchId: branchId,
        targetTab: 'oee',
        methodName: 'OEE Quality Loss & Six Big Losses Split',
        pathLabel: 'Scrap/rework → OEE Quality Loss',
        why: 'Quantifies Quality rate (Good / Total) and lets you split Startup Rejects vs. Production Rejects in Six Big Losses.',
        prefillSummary: 'Opened OEE Loss Tree with Quality and optional reject-split fields ready.',
        prefills: {}
      };
    }

    // Branch 5: Long changeovers
    if (branchId === 'changeover') {
      // Rule T-CHG-1: Setup elements can be separated or shortened -> SMED Changeover
      if (q0 === 'yes') {
        return {
          branchId: branchId,
          targetTab: 'smed',
          methodName: 'SMED Changeover Reduction (Internal → External & EPQ)',
          pathLabel: 'Long changeovers → SMED Changeover',
          why: 'Moving preparatory steps External before machine stop cuts changeover downtime immediately without capital spend, and reducing setup time shrinks EPQ batch sizes.',
          prefillSummary: 'Opened SMED Changeover to classify Internal vs. External setup tasks, apply task time improvements, and quantify annual hours recovered.',
          prefills: {}
        };
      }
      // Rule T-CHG-2: Multi-SKU switching / margin vs bottleneck time -> TOC Product Mix
      if (q1 === 'yes') {
        return {
          branchId: branchId,
          targetTab: 'toc',
          methodName: 'TOC Product Mix (Setup & Constraint Priority)',
          pathLabel: 'Long changeovers → TOC Mix',
          why: 'Before cutting setup times further, ensure scarce bottleneck setups are not spent building low Throughput/minute margin-trap SKUs.',
          prefillSummary: 'Opened TOC Product Mix comparing Throughput/min plan vs. Unit-Margin plan.',
          prefills: {}
        };
      }
      // Rule T-CHG-3: Changeover Availability loss quantification -> OEE Loss Tree
      return {
        branchId: branchId,
        targetTab: 'oee',
        methodName: 'OEE Availability (Changeover Loss Quantification)',
        pathLabel: 'Long changeovers → OEE Loss Tree',
        why: 'Measures changeover share of Planned Production Time inside OEE Availability and the Six Big Losses breakdown.',
        prefillSummary: 'Opened OEE Loss Tree with changeover minutes and Six Big Losses active.',
        prefills: {}
      };
    }

    return null;
  }

  // ===========================================================================
  // 2. RULE-BASED RANKED DIAGNOSTIC ENGINE
  // ===========================================================================

  /**
   * Evaluate deterministic IE rules across Bottleneck, OEE (Availability,
   * Performance, Quality), TOC Product Mix, and RPW Line Balancing.
   *
   * Each finding contains:
   *  - `id`: machine-readable rule identifier
   *  - `severity`: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'HEALTHY'
   *  - `badgeClass`: CSS badge class for UI rendering
   *  - `title`: short action-oriented heading
   *  - `evidence`: user's substituted metrics
   *  - `whatsHappening`: physical shop-floor explanation
   *  - `doNext`: concrete engineering next action
   *  - `doNot`: explicit anti-pattern to avoid
   *  - `estimatedGainUnits`: numeric estimated gain in units/shift (used for ranking)
   *  - `gain`: formatted gain text in units/shift
   *  - `targetTab`: module tab to inspect
   *
   * @param {Object} params { oeeInput, oeeRes, bnRes, rpwRes, tocRes, shiftDemand, rpwTaktSec }
   * @returns {Array<Object>} Sorted descending by severity tier, then estimatedGainUnits
   */
  function generateDiagnosisFindings(params) {
    const p = params && typeof params === 'object' ? params : {};
    const oeeInput = p.oeeInput || {};
    const oeeRes = p.oeeRes || {};
    const bnRes = p.bnRes || {};
    const rpwRes = p.rpwRes || {};
    const tocRes = p.tocRes || {};
    const shiftDemand = p.shiftDemand > 0 ? p.shiftDemand : (bnRes.demand || 0);
    const rpwTaktSec = p.rpwTaktSec > 0 ? p.rpwTaktSec : (rpwRes.taktSec || 0);

    const findings = [];
    const goodRatePerMin = oeeRes.runTime > 0 ? oeeRes.goodUnits / oeeRes.runTime : 0;

    // -------------------------------------------------------------------------
    // RULE D1: Bottleneck Constraint Overload (Cycle Time > Takt Time)
    // Triggered when the slowest station exceeds customer Takt Time, capping
    // shift output below customer demand.
    // Gain = exact shift capacity shortfall (Demand - Shift Capacity) units/shift.
    // -------------------------------------------------------------------------
    if (bnRes.bottleneck && bnRes.taktSec > 0 && bnRes.bottleneck.cycleSec > bnRes.taktSec + 1e-6) {
      const gapUnits = Math.max(0, bnRes.shortfall || (shiftDemand - bnRes.shiftCapacity));
      const severity = bnRes.bottleneck.utilPct >= 105 || gapUnits >= 20 ? 'CRITICAL' : 'HIGH';
      findings.push({
        id: 'bottleneck-overload',
        severity: severity,
        badgeClass: severity === 'CRITICAL' ? 'badge-critical' : 'badge-high-amber',
        title: `Constraint Overload at ${bnRes.bottleneck.name}`,
        evidence: `Cycle time ${bnRes.bottleneck.cycleSec.toFixed(1)} s (${bnRes.bottleneck.cycleMin.toFixed(2)} min) exceeds Takt ${bnRes.taktSec.toFixed(1)} s (${bnRes.bottleneck.utilPct.toFixed(1)}% utilization). Shift capacity is ${bnRes.shiftCapacity} units vs. ${shiftDemand} demand.`,
        whatsHappening: 'This station paces the entire production line. Every second added or lost here directly removes sellable shift output.',
        doNext: `Exploit ${bnRes.bottleneck.name} first: cut its ${bnRes.bottleneck.breakdownMin || 0} min breakdowns and offload non-value tasks to lower-utilization stations.`,
        doNot: 'Do not speed up upstream non-bottleneck stations—that only creates WIP piles in front of the constraint without adding finished units.',
        estimatedGainUnits: gapUnits,
        gain: `+${gapUnits.toFixed(1)} units/shift (closing the ${bnRes.shiftCapacity} vs. ${shiftDemand} capacity gap)`,
        targetTab: 'bottleneck'
      });
    }

    // -------------------------------------------------------------------------
    // RULE D2: OEE Availability Loss (Unplanned Breakdowns & Changeovers)
    // Triggered when unplanned downtime > 0 or Availability < 90%.
    // Gain = halving unplanned breakdowns recovers (0.5 * breakdownMin) run min
    //        multiplied by current good units/min (or half of total unplanned
    //        downtime when breakdownMin is 0 and changeoverMin > 0).
    // -------------------------------------------------------------------------
    const breakdownMin = Number(oeeInput.breakdownMin || 0);
    const changeoverMin = Number(oeeInput.changeoverMin || 0);
    const unplannedMin = breakdownMin + changeoverMin;
    if (unplannedMin > 0 || (oeeRes.plannedTime > 0 && oeeRes.A < 0.90)) {
      const targetMinutes = breakdownMin > 0 ? breakdownMin : unplannedMin;
      const targetLabel = breakdownMin > 0 ? 'breakdowns' : 'changeovers';
      const recoveredMin = targetMinutes * 0.5;
      const availGainUnits = recoveredMin * goodRatePerMin;
      const severity = oeeRes.A < 0.80 ? 'CRITICAL' : (oeeRes.A < 0.88 ? 'HIGH' : 'MODERATE');
      findings.push({
        id: 'oee-availability',
        severity: severity,
        badgeClass: severity === 'CRITICAL' ? 'badge-critical' : (severity === 'HIGH' ? 'badge-high-amber' : 'badge-moderate'),
        title: `Availability Loss at ${((oeeRes.A || 0) * 100).toFixed(1)}% (${unplannedMin.toFixed(0)}m Unplanned Stops)`,
        evidence: `Planned ${Number(oeeRes.plannedTime || 0).toFixed(0)}m, Run ${Number(oeeRes.runTime || 0).toFixed(0)}m, Breakdowns ${breakdownMin}m, Changeovers ${changeoverMin}m (A = ${((oeeRes.A || 0) * 100).toFixed(1)}%).`,
        whatsHappening: `Equipment was stopped for ${unplannedMin.toFixed(1)} minutes of planned shift time due to ${breakdownMin}m breakdowns and ${changeoverMin}m setups.`,
        doNext: `Halve unplanned ${targetLabel} (${targetMinutes}m → ${(targetMinutes * 0.5).toFixed(1)}m) via targeted PM and standardized setup prep on the top Pareto reasons.`,
        doNot: 'Do not chase world-class OEE on non-constraint stations before eliminating unplanned stops on the bottleneck.',
        estimatedGainUnits: availGainUnits,
        gain: `+${availGainUnits.toFixed(1)} units/shift from halving ${targetLabel} (${recoveredMin.toFixed(1)} min recovered)`,
        targetTab: 'oee'
      });
    }

    // -------------------------------------------------------------------------
    // RULE D3: OEE Performance / Speed Loss (Minor Stops & Reduced Speed)
    // Triggered when speed loss > 5 min or Performance < 90%.
    // Gain = recovering 50% of speed-loss minutes converted via ideal cycle time
    //        and current Quality yield.
    // -------------------------------------------------------------------------
    const speedLossMin = Number(oeeRes.speedLossMin || 0);
    const idealCycleMin = Number(oeeInput.idealCycleMin || 0);
    if (speedLossMin > 5 || (oeeRes.runTime > 0 && oeeRes.P < 0.90)) {
      const speedGainUnits = idealCycleMin > 0 ? ((speedLossMin * 0.5) / idealCycleMin) * (oeeRes.Q || 0) : 0;
      const severity = oeeRes.P < 0.75 ? 'CRITICAL' : (oeeRes.P < 0.85 ? 'HIGH' : 'MODERATE');
      findings.push({
        id: 'oee-performance',
        severity: severity,
        badgeClass: severity === 'CRITICAL' ? 'badge-critical' : (severity === 'HIGH' ? 'badge-high-amber' : 'badge-moderate'),
        title: `Performance / Speed Drag at ${((oeeRes.P || 0) * 100).toFixed(1)}% (${speedLossMin.toFixed(1)}m Lost)`,
        evidence: `Net Run = ${Number(oeeRes.netRunTime || 0).toFixed(1)}m vs. Run = ${Number(oeeRes.runTime || 0).toFixed(1)}m at ${idealCycleMin} min/unit ideal CT (P = ${((oeeRes.P || 0) * 100).toFixed(1)}%).`,
        whatsHappening: `While running, the line lost ${speedLossMin.toFixed(1)} effective minutes to micro-stops and cycle times slower than ${idealCycleMin} min/unit.`,
        doNext: 'Log micro-stops vs. cycle slowdown in the OEE optional split fields and restore nominal feed/speed on the pacing station.',
        doNot: 'Do not mask speed loss by inflating ideal cycle time standards—that hides chronic micro-stops.',
        estimatedGainUnits: speedGainUnits,
        gain: `+${speedGainUnits.toFixed(1)} units/shift from recovering half of speed loss`,
        targetTab: 'oee'
      });
    }

    // -------------------------------------------------------------------------
    // RULE D4: OEE Quality / Scrap Loss (Defects > 0)
    // Triggered when defects > 0 or Quality < 98%.
    // Gain = halving scrap/defect count adds 0.5 * defects good units/shift.
    // -------------------------------------------------------------------------
    const defects = Number(oeeInput.defects || 0);
    const totalUnits = Number(oeeInput.totalUnits || 0);
    if (defects > 0 && totalUnits > 0) {
      const qualityGainUnits = defects * 0.5;
      const severity = oeeRes.Q < 0.85 ? 'CRITICAL' : (oeeRes.Q < 0.94 ? 'HIGH' : 'MODERATE');
      findings.push({
        id: 'oee-quality',
        severity: severity,
        badgeClass: severity === 'CRITICAL' ? 'badge-critical' : (severity === 'HIGH' ? 'badge-high-amber' : 'badge-moderate'),
        title: `Quality / Scrap Loss at ${((oeeRes.Q || 0) * 100).toFixed(1)}% (${defects} Defect Units)`,
        evidence: `${defects} defect units out of ${totalUnits} total units (${Number(oeeRes.qualityLossMin || 0).toFixed(1)} productive minutes lost, Q = ${((oeeRes.Q || 0) * 100).toFixed(1)}%).`,
        whatsHappening: 'Defective parts consume full machine and bottleneck time without yielding sellable output.',
        doNext: 'Inspect station defect counts in Data & CSV, separate startup vs. production rejects, and contain defects upstream of the bottleneck.',
        doNot: 'Do not inspect quality only at final pack after defective parts have already consumed bottleneck time.',
        estimatedGainUnits: qualityGainUnits,
        gain: `+${qualityGainUnits.toFixed(1)} units/shift from cutting scrap in half`,
        targetTab: 'oee'
      });
    }

    // -------------------------------------------------------------------------
    // RULE D5: TOC Product Mix Margin Trap (Optimal T/min > Unit-Margin Plan)
    // Triggered when ranking by unit margin loses weekly throughput vs. T/min.
    // Equivalent gain in units/shift = (weekly trapDiff / avg unit T) / 5 shifts.
    // -------------------------------------------------------------------------
    if (tocRes.plansDiffer && tocRes.trapDiff > 0) {
      const optUnits = (tocRes.optimal.plan || []).reduce(function (s, item) { return s + item.qty; }, 0);
      const avgUnitT = optUnits > 0 ? tocRes.optimal.totalT / optUnits : 50;
      const equivUnitsPerShift = avgUnitT > 0 ? (tocRes.trapDiff / avgUnitT) / 5 : 0;
      findings.push({
        id: 'toc-margin-trap',
        severity: 'HIGH',
        badgeClass: 'badge-high-emerald',
        title: `TOC Margin Trap (+$${Number(tocRes.trapDiff.toFixed(2)).toLocaleString()}/wk Recoverable)`,
        evidence: `T/BN-Min mix generates $${Number(tocRes.optimal.totalT.toFixed(2)).toLocaleString()}/wk vs. Unit-Margin mix at $${Number(tocRes.marginTrap.totalT.toFixed(2)).toLocaleString()}/wk.`,
        whatsHappening: 'Prioritizing the highest unit-margin SKU consumes disproportionate bottleneck minutes per dollar of throughput earned.',
        doNext: `Schedule SKUs in descending T/BN-Min order: ${(tocRes.optimal.plan || []).filter(function (x) { return x.qty > 0; }).map(function (x) { return x.name + ' (' + Number(x.qty.toFixed(2)) + 'u)'; }).join(' → ')}.`,
        doNot: 'Do not allocate scarce bottleneck capacity using traditional gross margin per unit.',
        estimatedGainUnits: equivUnitsPerShift,
        gain: `+${equivUnitsPerShift.toFixed(1)} equiv. units/shift (+$${Number(tocRes.trapDiff.toFixed(2)).toLocaleString()}/wk throughput with zero CapEx)`,
        targetTab: 'toc'
      });
    }

    // -------------------------------------------------------------------------
    // RULE D6: RPW Line Imbalance (Balance Delay > 15% or Task > Takt)
    // Triggered when RPW balance delay > 15% or any single task exceeds Takt.
    // Gain = estimated units/shift recoverable by splitting over-Takt / excess
    //        balance delay across workstations.
    // -------------------------------------------------------------------------
    if (rpwRes.valid && (rpwRes.balanceDelay > 0.15 || rpwRes.hasOverTaktTasks)) {
      const baseUnits = bnRes.shiftCapacity > 0 ? bnRes.shiftCapacity : shiftDemand;
      const rpwGainUnits = rpwRes.hasOverTaktTasks && rpwRes.maxLoad > 0 && rpwTaktSec > 0
        ? Math.max(0, baseUnits * ((rpwRes.maxLoad - rpwTaktSec) / rpwRes.maxLoad))
        : Math.max(0, baseUnits * (rpwRes.balanceDelay * 0.25));
      const severity = rpwRes.hasOverTaktTasks ? 'HIGH' : 'MODERATE';
      findings.push({
        id: 'rpw-imbalance',
        severity: severity,
        badgeClass: severity === 'HIGH' ? 'badge-high-amber' : 'badge-moderate',
        title: rpwRes.hasOverTaktTasks
          ? `RPW Balancing Blocked: Task Exceeds ${rpwTaktSec}s Takt`
          : `Assembly Balance Delay at ${((rpwRes.balanceDelay || 0) * 100).toFixed(1)}% (${rpwRes.nActual} Stations)`,
        evidence: `Total work ${rpwRes.totalWork}s at ${rpwTaktSec}s Takt: Min = ${rpwRes.nMin}, Actual = ${rpwRes.nActual}, Efficiency = ${((rpwRes.efficiency || 0) * 100).toFixed(1)}%, SI = ${Number(rpwRes.smoothnessIndex || 0).toFixed(2)}.`,
        whatsHappening: rpwRes.hasOverTaktTasks
          ? 'At least one indivisible work element exceeds Takt Time, forcing an over-Takt station.'
          : `Workstation idle time leaves ${((rpwRes.balanceDelay || 0) * 100).toFixed(1)}% of paid station capacity unutilized.`,
        doNext: rpwRes.hasOverTaktTasks
          ? 'Split the over-Takt work element or assign parallel stations before rebalancing.'
          : 'Reassign non-predecessor boundary tasks or share utility operators across adjacent high-idle stations.',
        doNot: 'Do not break precedence dependencies merely to force equal station cycle times on paper.',
        estimatedGainUnits: rpwGainUnits,
        gain: `+${rpwGainUnits.toFixed(1)} units/shift potential from tighter station balance`,
        targetTab: 'balancing'
      });
    }

    // Fallback healthy finding when line meets all thresholds cleanly
    if (findings.length === 0) {
      findings.push({
        id: 'line-healthy',
        severity: 'HEALTHY',
        badgeClass: 'badge-healthy',
        title: 'Line Operating Within Target Thresholds',
        evidence: `OEE ${((oeeRes.OEE || 0) * 100).toFixed(1)}%, Bottleneck util ${bnRes.bottleneck ? bnRes.bottleneck.utilPct.toFixed(1) : '0.0'}%, RPW efficiency ${((rpwRes.efficiency || 0) * 100).toFixed(1)}%.`,
        whatsHappening: 'No critical constraint overload, downtime spike, or margin trap detected under current inputs.',
        doNext: 'Use Kanban Sizing and Little\'s Law tabs to test WIP reduction scenarios without hurting throughput.',
        doNot: 'Do not add unnecessary buffers or overtime when capacity already exceeds demand.',
        estimatedGainUnits: 0,
        gain: '+0.0 units/shift needed (capacity covers demand)',
        targetTab: 'kanban'
      });
    }

    // Rank findings strictly by Severity tier (CRITICAL > HIGH > MODERATE > HEALTHY),
    // then by estimatedGainUnits descending, then stable ID order.
    const severityWeight = { CRITICAL: 3, HIGH: 2, MODERATE: 1, HEALTHY: 0 };
    findings.sort(function (a, b) {
      const sw = (severityWeight[b.severity] || 0) - (severityWeight[a.severity] || 0);
      if (sw !== 0) return sw;
      const gw = b.estimatedGainUnits - a.estimatedGainUnits;
      if (Math.abs(gw) > 1e-6) return gw;
      return a.id.localeCompare(b.id);
    });

    return findings;
  }

  const api = {
    TRIAGE_BRANCHES: TRIAGE_BRANCHES,
    resolveTriageRoute: resolveTriageRoute,
    generateDiagnosisFindings: generateDiagnosisFindings
  };

  if (globalScope && typeof globalScope === 'object') {
    globalScope.LineDiagRules = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
