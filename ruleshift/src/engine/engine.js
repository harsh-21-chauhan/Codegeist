/**
 * RuleShift deterministic decision engine.
 *
 * Inspired by a classic business-rules engine:
 *   1. KNOCKOUT rules  -> any failure = instant reject
 *   2. SCORE rules     -> add points when the condition holds
 *   3. CUTOFF rule     -> approve when total points meet the cut-off
 *
 * On top of that it backtests ("replays") a historical portfolio under the
 * current policy (champion) and the proposed policy (challenger), checks the
 * result against the Risk Appetite limits, runs a fair-lending screen
 * (adverse impact ratio), detects collisions between pending changes and
 * searches for the safest version of a change.
 *
 * No AI is used anywhere in this file: every number is reproducible.
 */
import { getPortfolio, LGD, NET_MARGIN } from './portfolio';

export const SEGMENT_DIMENSIONS = {
  gender: 'Gender',
  region: 'Region',
  ageBand: 'Age band',
};

// Minimum number of applications in a segment before we compute an AIR for it.
const MIN_SEGMENT_SIZE = 50;

const OPERATORS = {
  '>=': (a, b) => a >= b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '<': (a, b) => a < b,
  '==': (a, b) => a === b,
  '!=': (a, b) => a !== b,
};

export const SUPPORTED_OPERATORS = Object.keys(OPERATORS);

const isNumeric = (v) => v !== null && v !== '' && !Number.isNaN(Number(v));

/** Compare an applicant value to a rule value (numeric when possible, else case-insensitive text). */
export function compare(actual, operator, expected) {
  const fn = OPERATORS[operator];
  if (!fn) return false;
  if (isNumeric(actual) && isNumeric(expected)) return fn(Number(actual), Number(expected));
  return fn(String(actual).trim().toLowerCase(), String(expected).trim().toLowerCase());
}

/** Normalise a raw value coming from Confluence/UI/Rovo into a number when possible. */
export function normaliseValue(v) {
  if (typeof v === 'number') return v;
  const cleaned = String(v ?? '').replace(/[₹$€,%\s]/g, '');
  return isNumeric(cleaned) ? Number(cleaned) : String(v ?? '').trim();
}

/** Return a copy of the policy with the given changes applied. */
export function applyChanges(policy, changes = []) {
  const rules = policy.rules.map((r) => ({ ...r }));
  for (const change of changes) {
    const rule = rules.find((r) => r.id === change.ruleId);
    if (rule) rule.value = normaliseValue(change.newValue);
  }
  return { ...policy, rules };
}

/** Decide a single application. */
export function decide(app, policy) {
  for (const rule of policy.rules) {
    if (rule.type !== 'KNOCKOUT') continue;
    if (!compare(app[rule.field], rule.operator, rule.value)) {
      return { approved: false, reason: rule.id, score: 0 };
    }
  }
  let score = 0;
  for (const rule of policy.rules) {
    if (rule.type === 'SCORE' && compare(app[rule.field], rule.operator, rule.value)) {
      score += Number(rule.points) || 0;
    }
  }
  const cutoff = policy.rules.find((r) => r.type === 'CUTOFF');
  const approved = cutoff ? compare(score, cutoff.operator, cutoff.value) : true;
  return { approved, reason: approved ? null : cutoff?.id, score };
}

/** Replay the whole portfolio under a policy and compute portfolio + segment metrics. */
export function evaluate(policy, apps = getPortfolio()) {
  const decisions = new Uint8Array(apps.length);
  const segments = {};
  for (const dim of Object.keys(SEGMENT_DIMENSIONS)) segments[dim] = {};

  let approved = 0;
  let approvedAmount = 0;
  let defaults = 0;
  let lossAmount = 0;
  let revenue = 0;

  apps.forEach((app, i) => {
    const d = decide(app, policy);
    decisions[i] = d.approved ? 1 : 0;
    for (const dim of Object.keys(SEGMENT_DIMENSIONS)) {
      const g = app[dim];
      if (!segments[dim][g]) segments[dim][g] = { n: 0, approved: 0 };
      segments[dim][g].n += 1;
      if (d.approved) segments[dim][g].approved += 1;
    }
    if (d.approved) {
      approved += 1;
      approvedAmount += app.loanAmount;
      if (app.defaulted) {
        defaults += 1;
        lossAmount += app.loanAmount * LGD;
      } else {
        revenue += app.loanAmount * NET_MARGIN;
      }
    }
  });

  // Fair-lending screen: adverse impact ratio per segment = segment approval
  // rate / approval rate of the most-approved group in that dimension.
  const air = {};
  let minAir = { dimension: null, group: null, value: 1 };
  for (const dim of Object.keys(SEGMENT_DIMENSIONS)) {
    const groups = segments[dim];
    let ref = 0;
    for (const g of Object.keys(groups)) {
      groups[g].rate = groups[g].n ? groups[g].approved / groups[g].n : 0;
      if (groups[g].n >= MIN_SEGMENT_SIZE) ref = Math.max(ref, groups[g].rate);
    }
    air[dim] = {};
    for (const g of Object.keys(groups)) {
      const value = ref > 0 && groups[g].n >= MIN_SEGMENT_SIZE ? groups[g].rate / ref : 1;
      air[dim][g] = value;
      if (value < minAir.value) minAir = { dimension: dim, group: g, value };
    }
  }

  return {
    decisions,
    metrics: {
      applications: apps.length,
      approved,
      approvalRate: approved / apps.length,
      approvedAmount,
      defaults,
      defaultRate: approved ? defaults / approved : 0,
      lossAmount,
      lossRate: approvedAmount ? lossAmount / approvedAmount : 0,
      revenue,
      net: revenue - lossAmount,
      segments,
      air,
      minAir,
    },
  };
}

/** Check metrics against the Risk Appetite limits (from the Confluence policy). */
export function checkLimits(metrics, limits) {
  return limits.map((limit) => {
    let actual;
    let display;
    if (limit.metric === 'lossRate') {
      actual = metrics.lossRate * 100;
      display = `${actual.toFixed(2)}%`;
    } else if (limit.metric === 'minAir') {
      actual = metrics.minAir.value;
      display = `${actual.toFixed(2)} (${SEGMENT_DIMENSIONS[metrics.minAir.dimension] || '—'}: ${metrics.minAir.group || '—'})`;
    } else if (limit.metric === 'approvalRate') {
      actual = metrics.approvalRate * 100;
      display = `${actual.toFixed(1)}%`;
    } else {
      return { ...limit, pass: true, actual: null, display: 'n/a' };
    }
    const pass = compare(Number(actual.toFixed(4)), limit.operator, limit.value);
    return { id: limit.id, label: limit.label, metric: limit.metric, operator: limit.operator, value: limit.value, actual, display, pass };
  });
}

/** Backtest one or more changes against the current policy. */
export function simulate(policy, changes) {
  const apps = getPortfolio();
  const base = evaluate(policy, apps);
  const proposedPolicy = applyChanges(policy, changes);
  const prop = evaluate(proposedPolicy, apps);

  let swapIn = 0;
  let swapOut = 0;
  let swapInDefaults = 0;
  let swapOutDefaults = 0;
  for (let i = 0; i < apps.length; i += 1) {
    if (!base.decisions[i] && prop.decisions[i]) {
      swapIn += 1;
      if (apps[i].defaulted) swapInDefaults += 1;
    } else if (base.decisions[i] && !prop.decisions[i]) {
      swapOut += 1;
      if (apps[i].defaulted) swapOutDefaults += 1;
    }
  }

  const baselineChecks = checkLimits(base.metrics, policy.limits);
  const checks = checkLimits(prop.metrics, policy.limits);
  const breached = checks.filter((c) => !c.pass);

  return {
    changes,
    baseline: base.metrics,
    proposed: prop.metrics,
    swap: {
      swapIn,
      swapOut,
      swapInDefaultRate: swapIn ? swapInDefaults / swapIn : 0,
      swapOutDefaultRate: swapOut ? swapOutDefaults / swapOut : 0,
    },
    baselineChecks,
    checks,
    verdict: breached.length ? 'BREACH' : 'WITHIN_APPETITE',
    breached: breached.map((c) => c.id),
  };
}

/**
 * Collision detection: evaluate this change together with every other pending
 * change. A "compound breach" is when both changes pass on their own but the
 * combination breaches Risk Appetite. A "conflict" is two pending changes that
 * edit the same rule.
 */
export function detectCollisions(policy, change, others) {
  const alone = simulate(policy, [change]);
  const results = others.map((other) => {
    const otherAlone = simulate(policy, [other]);
    const combined = simulate(policy, [change, other]);
    let type = 'NONE';
    if (other.ruleId === change.ruleId) type = 'CONFLICT';
    else if (alone.verdict === 'WITHIN_APPETITE' && otherAlone.verdict === 'WITHIN_APPETITE' && combined.verdict === 'BREACH') type = 'COMPOUND_BREACH';
    else if (combined.verdict === 'BREACH') type = 'BREACH_ANYWAY';
    return {
      issueKey: other.issueKey,
      summary: other.summary,
      ruleId: other.ruleId,
      newValue: other.newValue,
      type,
      otherAloneVerdict: otherAlone.verdict,
      combinedVerdict: combined.verdict,
      combinedLossRate: combined.proposed.lossRate,
      combinedMinAir: combined.proposed.minAir,
      combinedApprovalRate: combined.proposed.approvalRate,
      combinedBreached: combined.breached,
    };
  });
  const all = others.length ? simulate(policy, [change, ...others]) : null;
  return {
    thisAloneVerdict: alone.verdict,
    pairs: results,
    compoundCount: results.filter((r) => r.type === 'COMPOUND_BREACH').length,
    conflictCount: results.filter((r) => r.type === 'CONFLICT').length,
    allPending: all
      ? {
          count: others.length + 1,
          verdict: all.verdict,
          lossRate: all.proposed.lossRate,
          approvalRate: all.proposed.approvalRate,
          minAir: all.proposed.minAir,
          breached: all.breached,
        }
      : null,
  };
}

const STEP_BY_FIELD = { cibil: 5, foirPct: 1, monthlyIncome: 1000, age: 1, score: 1, dpd90: 1 };

/**
 * Safer-alternative search: sweep every value between the current and the
 * proposed threshold and return the value that keeps as much of the intended
 * change as possible while staying inside every Risk Appetite limit.
 */
export function findSaferAlternative(policy, change) {
  const rule = policy.rules.find((r) => r.id === change.ruleId);
  const from = rule ? normaliseValue(rule.value) : null;
  const to = normaliseValue(change.newValue);
  if (!rule || typeof from !== 'number' || typeof to !== 'number') {
    return { supported: false, reason: 'Safer-alternative search needs a numeric threshold rule.' };
  }
  const step = STEP_BY_FIELD[rule.field] || Math.max(1, Math.abs(to - from) / 20);
  const direction = to >= from ? 1 : -1;
  const values = [];
  for (let v = from; direction > 0 ? v <= to + 1e-9 : v >= to - 1e-9; v += direction * step) {
    values.push(Number(v.toFixed(4)));
  }
  if (values[values.length - 1] !== to) values.push(to);

  const curve = values.map((value) => {
    const sim = simulate(policy, [{ ruleId: rule.id, newValue: value }]);
    return {
      value,
      lossRate: sim.proposed.lossRate,
      approvalRate: sim.proposed.approvalRate,
      minAir: sim.proposed.minAir.value,
      net: sim.proposed.net,
      verdict: sim.verdict,
      breached: sim.breached,
    };
  });

  const proposedPoint = curve[curve.length - 1];
  // Feasible points excluding "no change at all".
  const feasible = curve.filter((p) => p.verdict === 'WITHIN_APPETITE' && p.value !== from);
  // Boldest safe value = feasible value closest to what the requester asked for.
  const best = feasible.length ? feasible[feasible.length - 1] : null;

  return {
    supported: true,
    ruleId: rule.id,
    ruleLabel: rule.label,
    field: rule.field,
    from,
    to,
    step,
    curve,
    proposedIsSafe: proposedPoint.verdict === 'WITHIN_APPETITE',
    recommendation: best
      ? { value: best.value, lossRate: best.lossRate, approvalRate: best.approvalRate, minAir: best.minAir, net: best.net }
      : null,
  };
}

/** Plain-language explanation built from numbers (used by Rovo/MCP so they never have to invent figures). */
export function explain(sim, policy, fmt) {
  const lines = [];
  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  for (const c of sim.changes) {
    const rule = policy.rules.find((r) => r.id === c.ruleId);
    lines.push(`Change: ${c.ruleId} "${rule?.label || ''}" ${rule?.operator || ''} ${rule?.value} → ${c.newValue}.`);
  }
  lines.push(
    `Approval rate ${pct(sim.baseline.approvalRate)} → ${pct(sim.proposed.approvalRate)} (${sim.swap.swapIn} swap-ins, ${sim.swap.swapOut} swap-outs).`,
  );
  lines.push(
    `Portfolio loss rate ${(sim.baseline.lossRate * 100).toFixed(2)}% → ${(sim.proposed.lossRate * 100).toFixed(2)}%; swap-ins defaulted at ${pct(sim.swap.swapInDefaultRate)}.`,
  );
  if (fmt) lines.push(`Net portfolio contribution ${fmt(sim.baseline.net)} → ${fmt(sim.proposed.net)}.`);
  const m = sim.proposed.minAir;
  lines.push(`Lowest adverse impact ratio: ${m.value.toFixed(2)} (${SEGMENT_DIMENSIONS[m.dimension] || '—'} = ${m.group || '—'}).`);
  for (const c of sim.checks) lines.push(`${c.pass ? 'PASS' : 'FAIL'} ${c.id} ${c.label}: ${c.display} (limit ${c.operator} ${c.value}).`);
  lines.push(`Verdict: ${sim.verdict === 'BREACH' ? `BREACHES risk appetite (${sim.breached.join(', ')})` : 'within risk appetite'}.`);
  return lines.join('\n');
}
