/**
 * UI Kit resolvers for the Jira issue panel and the RuleShift Command Center
 * (Jira global page). Every resolver delegates to the shared service layer so
 * the UI, the Rovo agent and the MCP server all run the exact same engine.
 */
import Resolver from '@forge/resolver';
import * as svc from '../lib/service';

const resolver = new Resolver();

/** Wrap handlers so the UI always receives { ok, data } or { ok: false, error }. */
const safe = (fn) => async (req) => {
  try {
    return { ok: true, data: await fn(req) };
  } catch (e) {
    if (e?.name === 'NEEDS_AUTHENTICATION_ERR') throw e;
    console.error('RuleShift resolver error', e);
    return { ok: false, error: e.message || String(e) };
  }
};

const issueKeyOf = (req) => req.context?.extension?.issue?.key || req.payload?.issueKey;

/* ------------------------------ Issue panel ---------------------------- */

resolver.define(
  'getPanel',
  safe(async (req) => svc.getPanelData(issueKeyOf(req))),
);

resolver.define(
  'proposeChange',
  safe(async (req) => {
    await svc.proposeChange({
      issueKey: issueKeyOf(req),
      ruleId: req.payload.ruleId,
      newValue: req.payload.newValue,
      rationale: req.payload.rationale,
      accountId: req.context.accountId,
    });
    return svc.getPanelData(issueKeyOf(req));
  }),
);

resolver.define(
  'applyAlternative',
  safe(async (req) => {
    await svc.applyAlternative({ issueKey: issueKeyOf(req), value: req.payload.value, accountId: req.context.accountId });
    return svc.getPanelData(issueKeyOf(req));
  }),
);

resolver.define(
  'recordDecision',
  safe(async (req) => {
    await svc.recordDecision({
      issueKey: issueKeyOf(req),
      decision: req.payload.decision === 'APPROVED' ? 'APPROVED' : 'REJECTED',
      note: req.payload.note,
      accountId: req.context.accountId,
    });
    return svc.getPanelData(issueKeyOf(req));
  }),
);

/* ---------------------------- Command Center --------------------------- */

async function home() {
  const [overview, projects] = await Promise.all([svc.getOverview(), svc.listProjectsSafe()]);
  return { ...overview, projects };
}

resolver.define(
  'getHome',
  safe(async () => home()),
);

resolver.define(
  'loadSample',
  safe(async (req) => {
    const sampleResult = await svc.loadSampleScenario({ projectKey: req.payload.projectKey, accountId: req.context.accountId });
    return { ...(await home()), sampleResult };
  }),
);

resolver.define(
  'setCurrency',
  safe(async (req) => {
    await svc.saveSettings({ currency: req.payload.currency in svc.CURRENCIES ? req.payload.currency : 'INR' });
    return home();
  }),
);

export const handler = resolver.getDefinitions();
