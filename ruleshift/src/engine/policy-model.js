/**
 * The credit policy model: default rules, Risk Appetite limits, the demo
 * change requests, and conversion to/from a Confluence storage-format page.
 *
 * The Confluence page is the source of truth: a credit-risk team edits the
 * table in Confluence, and RuleShift parses it deterministically.
 */

export const POLICY_TITLE = 'Personal Loan Credit Policy (RuleShift demo)';

export const DEFAULT_RULES = [
  { id: 'KO-01', type: 'KNOCKOUT', label: 'Minimum applicant age', field: 'age', operator: '>=', value: 21, points: 0 },
  { id: 'KO-02', type: 'KNOCKOUT', label: 'Minimum CIBIL score', field: 'cibil', operator: '>=', value: 700, points: 0 },
  { id: 'KO-03', type: 'KNOCKOUT', label: 'Maximum FOIR (% of income already on EMIs)', field: 'foirPct', operator: '<=', value: 50, points: 0 },
  { id: 'KO-04', type: 'KNOCKOUT', label: 'No 90+ DPD in last 12 months', field: 'dpd90', operator: '==', value: 0, points: 0 },
  { id: 'KO-05', type: 'KNOCKOUT', label: 'Minimum net monthly income (INR)', field: 'monthlyIncome', operator: '>=', value: 25000, points: 0 },
  { id: 'SC-01', type: 'SCORE', label: 'Strong bureau score', field: 'cibil', operator: '>=', value: 750, points: 30 },
  { id: 'SC-02', type: 'SCORE', label: 'Salaried employment', field: 'employment', operator: '==', value: 'Salaried', points: 20 },
  { id: 'SC-03', type: 'SCORE', label: 'Low FOIR', field: 'foirPct', operator: '<=', value: 35, points: 20 },
  { id: 'SC-04', type: 'SCORE', label: 'Net monthly income at least INR 50,000', field: 'monthlyIncome', operator: '>=', value: 50000, points: 15 },
  { id: 'SC-05', type: 'SCORE', label: 'Loan at most 8x net monthly income', field: 'lti', operator: '<=', value: 8, points: 15 },
  { id: 'CUT-01', type: 'CUTOFF', label: 'Minimum scorecard points to approve', field: 'score', operator: '>=', value: 35, points: 0 },
];

export const DEFAULT_LIMITS = [
  { id: 'RA-01', label: 'Portfolio loss rate (loss / approved amount, %)', metric: 'lossRate', operator: '<=', value: 2.2 },
  { id: 'RA-02', label: 'Adverse impact ratio, every monitored segment', metric: 'minAir', operator: '>=', value: 0.8 },
];

export const DEFAULT_POLICY = { rules: DEFAULT_RULES, limits: DEFAULT_LIMITS };

export const FIELD_LABELS = {
  age: 'Applicant age',
  cibil: 'CIBIL score',
  foirPct: 'FOIR %',
  dpd90: '90+ DPD count',
  monthlyIncome: 'Net monthly income (INR)',
  employment: 'Employment type',
  lti: 'Loan-to-income (x monthly income)',
  score: 'Scorecard points',
};

/** The four demo change requests created by "Load sample scenario". */
export const DEMO_CHANGES = [
  {
    ruleId: 'KO-02',
    newValue: 650,
    summary: '[RuleShift] Lower minimum CIBIL score 700 → 650 to grow Q1 disbursals',
    rationale:
      'Growth team: competitors approve at 650. Lowering the CIBIL knock-out should lift approvals and help hit the Q1 disbursal target.',
  },
  {
    ruleId: 'KO-03',
    newValue: 60,
    summary: '[RuleShift] Relax maximum FOIR 50% → 60% to improve conversion',
    rationale: 'Sales: many applicants are rejected at FOIR 51–60% even with good bureau history. Relaxing FOIR should improve conversion.',
  },
  {
    ruleId: 'CUT-01',
    newValue: 20,
    summary: '[RuleShift] Lower scorecard cut-off 35 → 20 points',
    rationale: 'Product: the scorecard cut-off is stricter than peers; reduce it to approve more thin-file applicants.',
  },
  {
    ruleId: 'KO-05',
    newValue: 35000,
    summary: '[RuleShift] Raise minimum net monthly income ₹25,000 → ₹35,000 to cut losses',
    rationale: 'Risk: low-income borrowers drive collections cost. Raising the income floor should reduce the loss rate.',
  },
];

const escapeHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Build the Confluence storage-format (XHTML) body for the policy page. */
export function policyToStorage(policy, changelog = []) {
  const ruleRows = policy.rules
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.id)}</td><td>${escapeHtml(r.type)}</td><td>${escapeHtml(r.label)}</td><td>${escapeHtml(
          r.field,
        )}</td><td>${escapeHtml(r.operator)}</td><td>${escapeHtml(r.value)}</td><td>${escapeHtml(r.points || 0)}</td></tr>`,
    )
    .join('');
  const limitRows = policy.limits
    .map(
      (l) =>
        `<tr><td>${escapeHtml(l.id)}</td><td>${escapeHtml(l.label)}</td><td>${escapeHtml(l.metric)}</td><td>${escapeHtml(
          l.operator,
        )}</td><td>${escapeHtml(l.value)}</td></tr>`,
    )
    .join('');
  const logRows = changelog.length
    ? changelog
        .map(
          (c) =>
            `<tr><td>${escapeHtml(c.date)}</td><td>${escapeHtml(c.issueKey)}</td><td>${escapeHtml(c.ruleId)}</td><td>${escapeHtml(
              c.from,
            )} → ${escapeHtml(c.to)}</td><td>${escapeHtml(c.evidence)}</td></tr>`,
        )
        .join('')
    : '<tr><td colspan="5">No approved changes yet.</td></tr>';

  return [
    '<ac:structured-macro ac:name="info"><ac:rich-text-body><p>This page is the <strong>source of truth</strong> for the RuleShift Forge app. ',
    'Edit the tables below and every Jira change request is re-simulated against the new policy. Do not rename the column headers.</p></ac:rich-text-body></ac:structured-macro>',
    '<h2>1. Decision rules</h2>',
    '<p>KNOCKOUT = instant reject if the condition fails. SCORE = add points when the condition holds. CUTOFF = approve when total points meet the value.</p>',
    '<table><tbody><tr><th>Rule ID</th><th>Type</th><th>Description</th><th>Field</th><th>Operator</th><th>Value</th><th>Points</th></tr>',
    ruleRows,
    '</tbody></table>',
    '<h2>2. Risk appetite (Board approved)</h2>',
    '<table><tbody><tr><th>Limit ID</th><th>Description</th><th>Metric</th><th>Operator</th><th>Threshold</th></tr>',
    limitRows,
    '</tbody></table>',
    '<h2>3. Change log</h2>',
    '<table><tbody><tr><th>Date</th><th>Change request</th><th>Rule</th><th>Change</th><th>Evidence</th></tr>',
    logRows,
    '</tbody></table>',
  ].join('');
}

const stripTags = (html) =>
  String(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

const toValue = (raw) => {
  const cleaned = String(raw).replace(/[₹$€,%\s]/g, '');
  return cleaned !== '' && !Number.isNaN(Number(cleaned)) ? Number(cleaned) : String(raw).trim();
};

/** Parse every table on the page into rows of cell text. */
function parseTables(xhtml) {
  const tables = [];
  const tableRe = /<table[\s\S]*?<\/table>/gi;
  const rowRe = /<tr[\s\S]*?<\/tr>/gi;
  const cellRe = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi;
  for (const table of String(xhtml).match(tableRe) || []) {
    const rows = [];
    for (const row of table.match(rowRe) || []) {
      const cells = [];
      let m;
      cellRe.lastIndex = 0;
      while ((m = cellRe.exec(row)) !== null) cells.push(stripTags(m[1]));
      if (cells.length) rows.push(cells);
    }
    tables.push(rows);
  }
  return tables;
}

/**
 * Parse the policy page. Tables are recognised by their header row
 * ("Rule ID ..." and "Limit ID ..."), so editors can add text around them.
 */
export function parsePolicyStorage(xhtml) {
  const rules = [];
  const limits = [];
  const changelog = [];
  for (const rows of parseTables(xhtml)) {
    if (!rows.length) continue;
    const header = rows[0].map((h) => h.toLowerCase());
    const col = (name) => header.findIndex((h) => h.startsWith(name));
    if (header[0] === 'rule id') {
      for (const r of rows.slice(1)) {
        if (!r[col('rule id')]) continue;
        rules.push({
          id: r[col('rule id')],
          type: (r[col('type')] || '').toUpperCase(),
          label: r[col('description')] || r[col('rule id')],
          field: r[col('field')],
          operator: r[col('operator')],
          value: toValue(r[col('value')]),
          points: Number(r[col('points')]) || 0,
        });
      }
    } else if (header[0] === 'limit id') {
      for (const r of rows.slice(1)) {
        if (!r[col('limit id')]) continue;
        limits.push({
          id: r[col('limit id')],
          label: r[col('description')],
          metric: r[col('metric')],
          operator: r[col('operator')],
          value: toValue(r[col('threshold')]),
        });
      }
    } else if (header[0] === 'date' && header[1] === 'change request') {
      for (const r of rows.slice(1)) {
        if (r.length < 5) continue;
        const [from, to] = String(r[3]).split('→').map((s) => s.trim());
        changelog.push({ date: r[0], issueKey: r[1], ruleId: r[2], from, to, evidence: r[4] });
      }
    }
  }
  return { rules, limits, changelog };
}
