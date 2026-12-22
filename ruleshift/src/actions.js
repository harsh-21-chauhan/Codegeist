/**
 * Rovo actions (also exposed as MCP tools through the rovo:mcp module).
 *
 * Every action is read-only (actionVerb GET) and returns numbers computed by
 * the deterministic engine, plus a plain-language "explanation" string that
 * the agent can quote. Rovo explains; RuleShift decides.
 */
import * as svc from './lib/service';
import { normaliseValue } from './engine/engine';

/** Rovo may deliver inputs at the top level or under `inputs`; accept both. */
function readInputs(payload = {}) {
  const inputs = { ...payload, ...(payload.inputs || {}) };
  const ctx = payload.context || {};
  const issueKey =
    inputs.issueKey ||
    ctx?.jira?.issueKey ||
    ctx?.extension?.issue?.key ||
    ctx?.jira?.issue?.key ||
    null;
  return { ...inputs, issueKey: issueKey ? String(issueKey).trim().toUpperCase() : null };
}

const fail = (message) => ({ ok: false, message });

async function resolveChange(inputs) {
  if (inputs.ruleId && inputs.newValue !== undefined && inputs.newValue !== null && inputs.newValue !== '') {
    return { ruleId: String(inputs.ruleId).trim().toUpperCase(), newValue: normaliseValue(inputs.newValue), issueKey: inputs.issueKey || 'AD-HOC', summary: 'Ad-hoc what-if' };
  }
  if (inputs.issueKey) {
    const cr = await svc.getChange(inputs.issueKey);
    if (!cr) return null;
    return { ruleId: cr.ruleId, newValue: cr.newValue, issueKey: cr.issueKey, summary: cr.summary, status: cr.status };
  }
  return null;
}

const pct = (x) => `${(x * 100).toFixed(2)}%`;

export async function simulateRuleChange(payload) {
  try {
    const inputs = readInputs(payload);
    const change = await resolveChange(inputs);
    if (!change) return fail('Provide a Jira issueKey that has a RuleShift change request, or a ruleId plus newValue for an ad-hoc what-if.');
    const a = await svc.analyseChange(change);
    const s = a.simulation;
    return {
      ok: true,
      issueKey: change.issueKey,
      policy: a.policy,
      change: { ruleId: change.ruleId, rule: a.change.rule.label, operator: a.change.rule.operator, from: a.change.fromValue, to: a.change.toValue },
      verdict: s.verdict,
      breachedLimits: s.breached,
      approvalRate: { current: pct(s.baseline.approvalRate), proposed: pct(s.proposed.approvalRate) },
      lossRate: { current: pct(s.baseline.lossRate), proposed: pct(s.proposed.lossRate) },
      netContribution: { current: s.baseline.money.net, proposed: s.proposed.money.net, delta: s.netDelta },
      swapIns: s.swap.swapIn,
      swapOuts: s.swap.swapOut,
      swapInDefaultRate: pct(s.swap.swapInDefaultRate),
      lowestAdverseImpactRatio: { value: s.proposed.minAir.value.toFixed(2), dimension: s.proposed.minAir.dimension, group: s.proposed.minAir.group },
      checks: s.checks.map((c) => ({ id: c.id, label: c.label, result: c.display, limit: `${c.operator} ${c.value}`, pass: c.pass })),
      backtest: `${a.portfolio.size} applications, ${a.portfolio.window}`,
      explanation: a.explanation,
    };
  } catch (e) {
    console.error(e);
    return fail(e.message);
  }
}

export async function checkCollisions(payload) {
  try {
    const inputs = readInputs(payload);
    const change = await resolveChange(inputs);
    if (!change) return fail('Provide a Jira issueKey with a RuleShift change request (or ruleId + newValue).');
    const a = await svc.analyseChange(change);
    const c = a.collisions;
    return {
      ok: true,
      issueKey: change.issueKey,
      thisChangeAlone: c.thisAloneVerdict,
      compoundBreaches: c.compoundCount,
      conflicts: c.conflictCount,
      pairs: c.pairs.map((p) => ({
        otherIssue: p.issueKey,
        otherChange: `${p.ruleId} → ${p.newValue}`,
        type: p.type,
        otherAlone: p.otherAloneVerdict,
        combined: p.combinedVerdict,
        combinedLossRate: pct(p.combinedLossRate),
        combinedLowestAir: p.combinedMinAir.value.toFixed(2),
        combinedBreached: p.combinedBreached,
      })),
      allPendingTogether: c.allPending
        ? { changes: c.allPending.count, verdict: c.allPending.verdict, lossRate: pct(c.allPending.lossRate), approvalRate: pct(c.allPending.approvalRate), breached: c.allPending.breached }
        : null,
      meaning:
        'COMPOUND_BREACH = both changes are within risk appetite alone but breach it together. CONFLICT = both edit the same rule. BREACH_ANYWAY = the combination breaches because at least one change already breaches alone.',
    };
  } catch (e) {
    console.error(e);
    return fail(e.message);
  }
}

export async function findSaferAlternative(payload) {
  try {
    const inputs = readInputs(payload);
    const change = await resolveChange(inputs);
    if (!change) return fail('Provide a Jira issueKey with a RuleShift change request (or ruleId + newValue).');
    const a = await svc.analyseChange(change);
    const alt = a.alternative;
    if (!alt.supported) return { ok: true, supported: false, message: alt.reason };
    return {
      ok: true,
      issueKey: change.issueKey,
      rule: `${alt.ruleId} ${alt.ruleLabel}`,
      currentValue: alt.from,
      requestedValue: alt.to,
      requestedIsSafe: alt.proposedIsSafe,
      recommendation: alt.recommendation
        ? {
            value: alt.recommendation.value,
            approvalRate: pct(alt.recommendation.approvalRate),
            lossRate: pct(alt.recommendation.lossRate),
            lowestAdverseImpactRatio: alt.recommendation.minAir.toFixed(2),
          }
        : null,
      message: alt.proposedIsSafe
        ? 'The requested value is already within every risk appetite limit.'
        : alt.recommendation
          ? `The boldest value that stays within risk appetite is ${alt.recommendation.value} (requested ${alt.to}).`
          : 'No value between the current and requested threshold stays within risk appetite; keep the current rule.',
      sweep: alt.curve.map((p) => ({ value: p.value, lossRate: pct(p.lossRate), approvalRate: pct(p.approvalRate), lowestAir: p.minAir.toFixed(2), verdict: p.verdict })),
    };
  } catch (e) {
    console.error(e);
    return fail(e.message);
  }
}

export async function getPolicyContext(payload) {
  try {
    const inputs = readInputs(payload);
    return { ok: true, ...(await svc.getContextBundle(inputs.issueKey)) };
  } catch (e) {
    console.error(e);
    return fail(e.message);
  }
}
