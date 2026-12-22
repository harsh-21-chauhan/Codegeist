/**
 * RuleShift service layer — the single "guarded engine" shared by:
 *   - the Jira issue panel + Command Center (UI Kit resolvers)
 *   - the Rovo agent actions
 *   - the Forge MCP server tools (rovo:mcp)
 *
 * Storage layout (Forge Key-Value Store, app-scoped):
 *   settings        -> { currency, policyPageId, policySpaceId, projectKey }
 *   policy:builtin  -> { rules, limits, changelog }  (fallback when Confluence is unavailable)
 *   cr-index        -> [issueKey, ...]  (change requests of the active scenario)
 *   cr:<issueKey>   -> change request record
 */
import { kvs } from '@forge/kvs';
import {
  simulate,
  detectCollisions,
  findSaferAlternative,
  explain,
  applyChanges,
  normaliseValue,
  SEGMENT_DIMENSIONS,
} from '../engine/engine';
import { PORTFOLIO_SIZE, PORTFOLIO_WINDOW, LGD, NET_MARGIN } from '../engine/portfolio';
import {
  DEFAULT_POLICY,
  DEMO_CHANGES,
  FIELD_LABELS,
  POLICY_TITLE,
  parsePolicyStorage,
  policyToStorage,
} from '../engine/policy-model';
import * as atl from './atlassian';

/* ---------------------------- Currency --------------------------------- */

// Reference conversion rates (portfolio data is booked in INR).
export const CURRENCIES = {
  INR: { label: '₹ Indian Rupee (INR)', rate: 1, locale: 'en-IN' },
  USD: { label: '$ US Dollar (USD)', rate: 1 / 85, locale: 'en-US' },
  EUR: { label: '€ Euro (EUR)', rate: 1 / 92, locale: 'en-IE' },
};

export function moneyFormatter(currency = 'INR') {
  const c = CURRENCIES[currency] || CURRENCIES.INR;
  return (amountInr) => {
    const v = (amountInr || 0) * c.rate;
    try {
      return new Intl.NumberFormat(c.locale, {
        style: 'currency',
        currency: currency in CURRENCIES ? currency : 'INR',
        notation: 'compact',
        maximumFractionDigits: 2,
      }).format(v);
    } catch (e) {
      return `${currency} ${Math.round(v).toLocaleString()}`;
    }
  };
}

/* ---------------------------- Settings --------------------------------- */

export async function getSettings() {
  return { currency: 'INR', ...((await kvs.get('settings')) || {}) };
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await kvs.set('settings', next);
  return next;
}

/* ----------------------------- Policy ---------------------------------- */

/**
 * Load the live credit policy. Confluence is the source of truth; when it is
 * not configured/available we fall back to the policy stored in Forge Storage.
 */
export async function loadPolicy() {
  const settings = await getSettings();
  if (settings.policyPageId) {
    try {
      const page = await atl.getPage(settings.policyPageId);
      const parsed = parsePolicyStorage(page.storage);
      if (parsed.rules.length && parsed.limits.length) {
        return {
          source: 'confluence',
          pageId: page.id,
          spaceId: page.spaceId,
          title: page.title,
          version: page.version,
          url: page.url,
          rules: parsed.rules,
          limits: parsed.limits,
          changelog: parsed.changelog,
        };
      }
      console.warn('Policy page found but tables could not be parsed; using built-in policy.');
    } catch (e) {
      console.warn('Could not read Confluence policy page; using built-in policy.', e.message);
    }
  }
  const stored = (await kvs.get('policy:builtin')) || { ...DEFAULT_POLICY, changelog: [] };
  return {
    source: 'builtin',
    title: `${POLICY_TITLE} — stored in RuleShift`,
    version: stored.version || 1,
    url: null,
    rules: stored.rules,
    limits: stored.limits,
    changelog: stored.changelog || [],
  };
}

const policyRef = (policy) => ({
  source: policy.source,
  title: policy.title,
  version: policy.version,
  url: policy.url,
});

/* ------------------------- Change requests ----------------------------- */

export async function getChange(issueKey) {
  return (await kvs.get(`cr:${issueKey}`)) || null;
}

async function saveChange(cr) {
  await kvs.set(`cr:${cr.issueKey}`, cr);
  const index = (await kvs.get('cr-index')) || [];
  if (!index.includes(cr.issueKey)) {
    index.push(cr.issueKey);
    await kvs.set('cr-index', index);
  }
  return cr;
}

export async function listChanges() {
  const index = (await kvs.get('cr-index')) || [];
  const records = await Promise.all(index.map((k) => getChange(k)));
  return records.filter(Boolean);
}

const toChange = (cr) => ({ issueKey: cr.issueKey, summary: cr.summary, ruleId: cr.ruleId, newValue: cr.newValue });

function describeRule(policy, ruleId) {
  const rule = policy.rules.find((r) => r.id === ruleId);
  if (!rule) return null;
  return { ...rule, fieldLabel: FIELD_LABELS[rule.field] || rule.field };
}

/* ----------------------------- Analysis -------------------------------- */

function shapeSimulation(sim, fmt) {
  const segmentRows = [];
  for (const dim of Object.keys(SEGMENT_DIMENSIONS)) {
    for (const group of Object.keys(sim.baseline.segments[dim])) {
      const b = sim.baseline.segments[dim][group];
      const p = sim.proposed.segments[dim][group];
      segmentRows.push({
        dimension: dim,
        dimensionLabel: SEGMENT_DIMENSIONS[dim],
        group,
        applications: b.n,
        baselineRate: b.rate,
        proposedRate: p.rate,
        baselineAir: sim.baseline.air[dim][group],
        proposedAir: sim.proposed.air[dim][group],
      });
    }
  }
  const strip = (m) => ({
    applications: m.applications,
    approved: m.approved,
    approvalRate: m.approvalRate,
    approvedAmount: m.approvedAmount,
    defaults: m.defaults,
    defaultRate: m.defaultRate,
    lossAmount: m.lossAmount,
    lossRate: m.lossRate,
    revenue: m.revenue,
    net: m.net,
    minAir: m.minAir,
    money: {
      approvedAmount: fmt(m.approvedAmount),
      lossAmount: fmt(m.lossAmount),
      revenue: fmt(m.revenue),
      net: fmt(m.net),
    },
  });
  return {
    verdict: sim.verdict,
    breached: sim.breached,
    baseline: strip(sim.baseline),
    proposed: strip(sim.proposed),
    swap: sim.swap,
    checks: sim.checks,
    baselineChecks: sim.baselineChecks,
    segmentRows,
    netDelta: fmt(sim.proposed.net - sim.baseline.net),
    netDeltaRaw: sim.proposed.net - sim.baseline.net,
  };
}

/** Full analysis for one change: backtest, collisions, safer alternative, explanation. */
export async function analyseChange(change, { policy, settings, others } = {}) {
  const pol = policy || (await loadPolicy());
  const set = settings || (await getSettings());
  const fmt = moneyFormatter(set.currency);
  const rule = describeRule(pol, change.ruleId);
  if (!rule) throw new Error(`Rule ${change.ruleId} does not exist in the current credit policy.`);

  const sim = simulate(pol, [change]);
  const pending = others || (await listChanges()).filter((c) => c.status === 'PENDING' && c.issueKey !== change.issueKey).map(toChange);
  const collisions = detectCollisions(pol, change, pending);
  const alternative = findSaferAlternative(pol, change);

  return {
    policy: policyRef(pol),
    currency: set.currency,
    portfolio: { size: PORTFOLIO_SIZE, window: PORTFOLIO_WINDOW, lgd: LGD, netMargin: NET_MARGIN },
    change: { ...change, rule, fromValue: rule.value, toValue: normaliseValue(change.newValue) },
    simulation: shapeSimulation(sim, fmt),
    collisions,
    alternative,
    explanation: explain(sim, pol, fmt),
  };
}

/* --------------------------- Panel payload ----------------------------- */

export async function getPanelData(issueKey) {
  const [policy, settings, cr] = await Promise.all([loadPolicy(), getSettings(), getChange(issueKey)]);
  const base = {
    issueKey,
    policy: policyRef(policy),
    rules: policy.rules.map((r) => ({ ...r, fieldLabel: FIELD_LABELS[r.field] || r.field })),
    limits: policy.limits,
    currency: settings.currency,
    currencies: Object.entries(CURRENCIES).map(([value, c]) => ({ value, label: c.label })),
  };
  if (!cr) return { ...base, cr: null, analysis: null };
  const analysis = await analyseChange(toChange(cr), { policy, settings });
  return { ...base, cr, analysis };
}

export async function proposeChange({ issueKey, ruleId, newValue, rationale, accountId }) {
  const issue = await atl.getIssue(issueKey);
  await atl.assertProjectPermission(accountId, issue.fields.project.key, 'EDIT_ISSUES');
  const policy = await loadPolicy();
  const rule = describeRule(policy, ruleId);
  if (!rule) throw new Error(`Unknown rule ${ruleId}.`);
  const value = normaliseValue(newValue);
  if (value === '' || value === null) throw new Error('Please enter a new value for the rule.');
  const existing = await getChange(issueKey);
  return saveChange({
    issueKey,
    projectKey: issue.fields.project.key,
    summary: issue.fields.summary,
    ruleId,
    newValue: value,
    requestedValue: existing?.requestedValue ?? value,
    fromValue: rule.value,
    rationale: rationale || existing?.rationale || '',
    proposer: existing?.proposer || accountId,
    createdAt: existing?.createdAt || new Date().toISOString(),
    status: 'PENDING',
    history: [...(existing?.history || []), { at: new Date().toISOString(), by: accountId, event: `Proposed ${ruleId} → ${value}` }],
  });
}

export async function applyAlternative({ issueKey, value, accountId }) {
  const cr = await getChange(issueKey);
  if (!cr) throw new Error('No change request on this issue.');
  if (cr.status !== 'PENDING') throw new Error('Only pending changes can be edited.');
  await atl.assertProjectPermission(accountId, cr.projectKey, 'EDIT_ISSUES');
  cr.newValue = normaliseValue(value);
  cr.history = [...(cr.history || []), { at: new Date().toISOString(), by: accountId, event: `Applied safer alternative ${cr.ruleId} → ${cr.newValue}` }];
  return saveChange(cr);
}

/* ----------------------------- Decisions ------------------------------- */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function memoStorage({ cr, analysis, decision, note, approverId }) {
  const s = analysis.simulation;
  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const rows = s.checks
    .map((c) => `<tr><td>${esc(c.id)}</td><td>${esc(c.label)}</td><td>${esc(c.display)}</td><td>${esc(c.operator)} ${esc(c.value)}</td><td>${c.pass ? 'PASS' : 'FAIL'}</td></tr>`)
    .join('');
  const coll = analysis.collisions.pairs.length
    ? analysis.collisions.pairs
        .map((p) => `<tr><td>${esc(p.issueKey)}</td><td>${esc(p.ruleId)} → ${esc(p.newValue)}</td><td>${esc(p.type)}</td><td>${(p.combinedLossRate * 100).toFixed(2)}%</td></tr>`)
        .join('')
    : '<tr><td colspan="4">No other pending changes.</td></tr>';
  const userTag = approverId ? `<ac:link><ri:user ri:account-id="${esc(approverId)}" /></ac:link>` : 'Committee';
  return [
    `<p><strong>Decision:</strong> ${esc(decision)} by ${userTag} on ${new Date().toISOString().slice(0, 10)}.</p>`,
    `<p><strong>Change request:</strong> ${esc(cr.issueKey)} — ${esc(cr.summary)}</p>`,
    `<p><strong>Change:</strong> ${esc(cr.ruleId)} (${esc(analysis.change.rule.label)}) ${esc(analysis.change.rule.operator)} ${esc(analysis.change.fromValue)} → ${esc(cr.newValue)}${
      cr.requestedValue !== cr.newValue ? ` (originally requested ${esc(cr.requestedValue)}; reduced to the safest alternative)` : ''
    }</p>`,
    `<p><strong>Policy:</strong> ${esc(analysis.policy.title)} v${esc(analysis.policy.version)}. Backtest on ${analysis.portfolio.size.toLocaleString()} applications (${esc(analysis.portfolio.window)}).</p>`,
    '<h2>Backtest results</h2>',
    `<table><tbody><tr><th>Metric</th><th>Current policy</th><th>With change</th></tr>`,
    `<tr><td>Approval rate</td><td>${pct(s.baseline.approvalRate)}</td><td>${pct(s.proposed.approvalRate)}</td></tr>`,
    `<tr><td>Loss rate</td><td>${(s.baseline.lossRate * 100).toFixed(2)}%</td><td>${(s.proposed.lossRate * 100).toFixed(2)}%</td></tr>`,
    `<tr><td>Net contribution</td><td>${esc(s.baseline.money.net)}</td><td>${esc(s.proposed.money.net)}</td></tr>`,
    `<tr><td>Lowest adverse impact ratio</td><td>${s.baseline.minAir.value.toFixed(2)}</td><td>${s.proposed.minAir.value.toFixed(2)}</td></tr>`,
    `<tr><td>Swap-ins / swap-outs</td><td colspan="2">${s.swap.swapIn} / ${s.swap.swapOut}</td></tr>`,
    '</tbody></table>',
    '<h2>Risk appetite checks</h2>',
    `<table><tbody><tr><th>Limit</th><th>Description</th><th>Result</th><th>Limit</th><th>Status</th></tr>${rows}</tbody></table>`,
    '<h2>Interaction with other pending changes</h2>',
    `<table><tbody><tr><th>Change request</th><th>Change</th><th>Collision</th><th>Combined loss rate</th></tr>${coll}</tbody></table>`,
    `<h2>Rationale</h2><p>${esc(cr.rationale || '—')}</p>`,
    note ? `<h2>Committee note</h2><p>${esc(note)}</p>` : '',
    '<p><em>All figures generated deterministically by the RuleShift Forge app (no AI-generated numbers).</em></p>',
  ].join('');
}

export async function recordDecision({ issueKey, decision, note, accountId }) {
  const cr = await getChange(issueKey);
  if (!cr) throw new Error('No change request on this issue.');
  if (cr.status !== 'PENDING') throw new Error(`This change was already ${cr.status.toLowerCase()}.`);
  await atl.assertProjectPermission(accountId, cr.projectKey, 'EDIT_ISSUES');

  const policy = await loadPolicy();
  const settings = await getSettings();
  const analysis = await analyseChange(toChange(cr), { policy, settings });
  if (decision === 'APPROVED' && analysis.simulation.verdict === 'BREACH') {
    throw new Error(`Cannot approve: breaches risk appetite (${analysis.simulation.breached.join(', ')}). Apply a safer alternative first.`);
  }

  const now = new Date().toISOString();
  const result = { memoUrl: null, policyUrl: policy.url, policyVersion: policy.version };
  const makerChecker = cr.proposer && cr.proposer === accountId;

  if (decision === 'APPROVED') {
    const entry = {
      date: now.slice(0, 10),
      issueKey,
      ruleId: cr.ruleId,
      from: String(analysis.change.fromValue),
      to: String(cr.newValue),
      evidence: `Loss ${(analysis.simulation.baseline.lossRate * 100).toFixed(2)}%→${(analysis.simulation.proposed.lossRate * 100).toFixed(2)}%, AIR ${analysis.simulation.proposed.minAir.value.toFixed(2)}`,
    };
    const updated = applyChanges(policy, [toChange(cr)]);
    const changelog = [...(policy.changelog || []), entry];

    if (policy.source === 'confluence') {
      const page = await atl.getPage(policy.pageId);
      const upd = await atl.updatePage({
        pageId: policy.pageId,
        title: page.title,
        storage: policyToStorage(updated, changelog),
        version: page.version + 1,
        message: `${issueKey}: ${cr.ruleId} ${entry.from} → ${entry.to} (approved via RuleShift)`,
      });
      result.policyVersion = upd.version;
      result.policyUrl = upd.url || policy.url;
      try {
        const memo = await atl.createPage({
          spaceId: page.spaceId,
          parentId: policy.pageId,
          title: `Credit Committee Memo — ${issueKey} — ${cr.ruleId} → ${cr.newValue} (${now.slice(0, 16).replace('T', ' ')})`,
          storage: memoStorage({ cr, analysis, decision, note, approverId: accountId }),
        });
        result.memoUrl = memo.url;
      } catch (e) {
        console.warn('Memo page creation failed', e.message);
      }
    } else {
      const stored = (await kvs.get('policy:builtin')) || { ...DEFAULT_POLICY, changelog: [] };
      await kvs.set('policy:builtin', { rules: updated.rules, limits: updated.limits, changelog, version: (stored.version || 1) + 1 });
      result.policyVersion = (stored.version || 1) + 1;
    }
  }

  cr.status = decision;
  cr.decision = { decision, by: accountId, at: now, note: note || '', makerCheckerFlag: makerChecker, ...result };
  cr.history = [...(cr.history || []), { at: now, by: accountId, event: `${decision}${note ? `: ${note}` : ''}` }];
  await saveChange(cr);

  const s = analysis.simulation;
  try {
    await atl.addComment(issueKey, [
      `RuleShift: credit committee decision = ${decision}.`,
      `${cr.ruleId} ${analysis.change.fromValue} → ${cr.newValue}. Approval rate ${(s.baseline.approvalRate * 100).toFixed(1)}% → ${(s.proposed.approvalRate * 100).toFixed(1)}%, loss rate ${(s.baseline.lossRate * 100).toFixed(2)}% → ${(s.proposed.lossRate * 100).toFixed(2)}%, lowest AIR ${s.proposed.minAir.value.toFixed(2)}.`,
      decision === 'APPROVED' ? `Credit policy updated to version ${result.policyVersion}.${result.memoUrl ? ` Committee memo: ${result.memoUrl}` : ''}` : `Note: ${note || '—'}`,
      makerChecker ? 'Maker-checker flag: the approver is the same person who proposed this change.' : 'Maker-checker: approver differs from proposer.',
    ]);
  } catch (e) {
    console.warn('Could not add Jira comment', e.message);
  }
  return cr;
}

/* --------------------------- Sample scenario --------------------------- */

export async function loadSampleScenario({ projectKey, accountId }) {
  await atl.assertProjectPermission(accountId, projectKey, 'CREATE_ISSUES');
  const log = [];

  // 1) Publish the credit policy to Confluence (source of truth).
  let policyPage = null;
  try {
    const spaces = await atl.listSpaces();
    if (!spaces.length) throw new Error('No Confluence space found.');
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    let lastSpaceErr = null;
    for (const space of spaces) {
      try {
        policyPage = await atl.createPage({
          spaceId: space.id,
          title: `${POLICY_TITLE} — ${stamp}`,
          storage: policyToStorage(DEFAULT_POLICY, []),
        });
        await saveSettings({ policyPageId: policyPage.id, policySpaceId: space.id, projectKey });
        log.push(`Published credit policy to Confluence space "${space.name}".`);
        break;
      } catch (spaceErr) {
        lastSpaceErr = spaceErr;
      }
    }
    if (!policyPage) throw lastSpaceErr || new Error('Could not create policy page in any Confluence space.');
  } catch (e) {
    console.warn('Confluence unavailable, falling back to built-in policy', e.message);
    await kvs.set('policy:builtin', { ...DEFAULT_POLICY, changelog: [], version: 1 });
    await saveSettings({ policyPageId: null, policySpaceId: null, projectKey });
    log.push(`Confluence not available (${e.message}). Policy stored inside RuleShift instead.`);
  }

  // 2) Fresh scenario: start a new change-request index.
  await kvs.set('cr-index', []);
  const candidateTypes = await atl.listCandidateIssueTypes(projectKey);
  let usedTypeName = candidateTypes[0].name;
  const created = [];
  for (const demo of DEMO_CHANGES) {
    const rule = DEFAULT_POLICY.rules.find((r) => r.id === demo.ruleId);
    const { issue, issueType } = await atl.createIssueWithFallback(projectKey, candidateTypes, demo.summary, [
      demo.rationale,
      `Proposed credit-policy change: ${demo.ruleId} (${rule.label}) ${rule.operator} ${rule.value} → ${demo.newValue}.`,
      'Open the RuleShift panel on this work item to see the backtest, risk-appetite checks, fairness screen and collisions with other pending changes.',
    ]);
    usedTypeName = issueType.name;
    await saveChange({
      issueKey: issue.key,
      projectKey,
      summary: demo.summary,
      ruleId: demo.ruleId,
      newValue: demo.newValue,
      requestedValue: demo.newValue,
      fromValue: rule.value,
      rationale: demo.rationale,
      proposer: accountId,
      createdAt: new Date().toISOString(),
      status: 'PENDING',
      history: [{ at: new Date().toISOString(), by: accountId, event: `Proposed ${demo.ruleId} → ${demo.newValue} (sample scenario)` }],
    });
    created.push({ key: issue.key, summary: demo.summary });
  }
  log.push(`Created ${created.length} change requests in ${projectKey} (issue type ${usedTypeName}).`);
  return { created, policyUrl: policyPage?.url || null, log };
}

/* ---------------------------- Portfolio view --------------------------- */

export async function listProjectsSafe() {
  try {
    return await atl.listProjects();
  } catch (e) {
    console.warn('Could not list projects', e.message);
    return [];
  }
}

export async function getOverview() {
  const [policy, settings, changes] = await Promise.all([loadPolicy(), getSettings(), listChanges()]);
  const fmt = moneyFormatter(settings.currency);
  const pending = changes.filter((c) => c.status === 'PENDING');
  const rows = changes.map((cr) => {
    let sim = null;
    try {
      sim = cr.status === 'PENDING' ? simulate(policy, [toChange(cr)]) : null;
    } catch (e) {
      sim = null;
    }
    const others = pending.filter((o) => o.issueKey !== cr.issueKey).map(toChange);
    const collisions = sim && others.length ? detectCollisions(policy, toChange(cr), others) : null;
    return {
      issueKey: cr.issueKey,
      summary: cr.summary,
      ruleId: cr.ruleId,
      fromValue: policy.rules.find((r) => r.id === cr.ruleId)?.value,
      newValue: cr.newValue,
      status: cr.status,
      verdict: sim?.verdict || null,
      breached: sim?.breached || [],
      lossRate: sim?.proposed.lossRate ?? null,
      approvalRate: sim?.proposed.approvalRate ?? null,
      minAir: sim?.proposed.minAir.value ?? null,
      compound: collisions?.compoundCount || 0,
    };
  });
  const all = pending.length ? simulate(policy, pending.map(toChange)) : null;
  const baseline = simulate(policy, []);
  return {
    policy: policyRef(policy),
    rules: policy.rules,
    limits: policy.limits,
    changelog: policy.changelog || [],
    settings,
    currencies: Object.entries(CURRENCIES).map(([value, c]) => ({ value, label: c.label })),
    baseline: {
      approvalRate: baseline.baseline.approvalRate,
      lossRate: baseline.baseline.lossRate,
      minAir: baseline.baseline.minAir,
      net: fmt(baseline.baseline.net),
    },
    allPending: all
      ? {
          count: pending.length,
          verdict: all.verdict,
          breached: all.breached,
          approvalRate: all.proposed.approvalRate,
          lossRate: all.proposed.lossRate,
          minAir: all.proposed.minAir,
          net: fmt(all.proposed.net),
        }
      : null,
    rows,
    portfolio: { size: PORTFOLIO_SIZE, window: PORTFOLIO_WINDOW },
  };
}

/* ------------------------- Context bundle (MCP) ------------------------ */

/**
 * One-shot "connected context" bundle for external AI clients: the live policy
 * and its provenance, the change request, all other pending changes and the
 * full deterministic analysis — so an external agent can reason with complete,
 * verified context instead of guessing.
 */
export async function getContextBundle(issueKey) {
  const [policy, settings, changes] = await Promise.all([loadPolicy(), getSettings(), listChanges()]);
  const pending = changes.filter((c) => c.status === 'PENDING');
  const bundle = {
    generatedAt: new Date().toISOString(),
    guarantees: 'All numbers are computed deterministically by RuleShift (Forge backend). Do not alter them; cite rule and limit IDs.',
    policy: {
      ...policyRef(policy),
      rules: policy.rules.map((r) => ({ ...r, fieldLabel: FIELD_LABELS[r.field] || r.field })),
      riskAppetite: policy.limits,
      changelog: policy.changelog || [],
    },
    portfolio: { size: PORTFOLIO_SIZE, window: PORTFOLIO_WINDOW, lgd: LGD, netMargin: NET_MARGIN, currency: settings.currency },
    pendingChangeRequests: pending.map((c) => ({ ...toChange(c), requestedValue: c.requestedValue, rationale: c.rationale, status: c.status })),
    decidedChangeRequests: changes
      .filter((c) => c.status !== 'PENDING')
      .map((c) => ({ ...toChange(c), status: c.status, decidedAt: c.decision?.at, note: c.decision?.note })),
  };
  if (issueKey) {
    const cr = await getChange(issueKey);
    if (cr) {
      const analysis = await analyseChange(toChange(cr), { policy, settings });
      bundle.focus = {
        changeRequest: { ...cr, history: cr.history },
        explanation: analysis.explanation,
        simulation: analysis.simulation,
        collisions: analysis.collisions,
        saferAlternative: analysis.alternative.supported
          ? { proposedIsSafe: analysis.alternative.proposedIsSafe, recommendation: analysis.alternative.recommendation }
          : analysis.alternative,
      };
    } else {
      bundle.focus = { issueKey, note: 'No RuleShift change request is attached to this work item.' };
    }
  }
  return bundle;
}
