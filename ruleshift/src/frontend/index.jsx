/**
 * RuleShift — Jira issue panel (UI Kit).
 * Shows the what-if backtest for the credit-policy change attached to this
 * work item: impact, fairness screen, collisions, safer alternative, decision.
 */
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Stack,
  Inline,
  Heading,
  Text,
  Strong,
  Em,
  Lozenge,
  Button,
  LoadingButton,
  SectionMessage,
  Tabs,
  TabList,
  Tab,
  TabPanel,
  DynamicTable,
  BarChart,
  LineChart,
  Select,
  Textfield,
  TextArea,
  Label,
  Spinner,
  Link,
  User,
  xcss,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';

const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
const card = xcss({ padding: 'space.150', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral' });
const pad = xcss({ paddingTop: 'space.150' });

const VERDICT = {
  BREACH: { text: 'Breaches risk appetite', appearance: 'removed' },
  WITHIN_APPETITE: { text: 'Within risk appetite', appearance: 'success' },
};
const STATUS = {
  PENDING: 'inprogress',
  APPROVED: 'success',
  REJECTED: 'removed',
};
const COLLISION = {
  COMPOUND_BREACH: { text: 'Compound breach', appearance: 'removed' },
  CONFLICT: { text: 'Same rule', appearance: 'moved' },
  BREACH_ANYWAY: { text: 'Breach (already)', appearance: 'moved' },
  NONE: { text: 'Safe together', appearance: 'success' },
};

const Stat = ({ label, value, hint }) => (
  <Box xcss={card}>
    <Stack space="space.050">
      <Text size="small">{label}</Text>
      <Text>
        <Strong>{value}</Strong>
      </Text>
      {hint ? <Text size="small">{hint}</Text> : null}
    </Stack>
  </Box>
);

/* ----------------------------- Propose form ---------------------------- */

const ProposeForm = ({ rules, cr, onSaved, onCancel }) => {
  const options = rules.map((r) => ({ label: `${r.id} · ${r.label} (${r.operator} ${r.value})`, value: r.id }));
  const [rule, setRule] = useState(cr ? options.find((o) => o.value === cr.ruleId) : null);
  const [value, setValue] = useState(cr ? String(cr.newValue) : '');
  const [rationale, setRationale] = useState(cr?.rationale || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    const res = await invoke('proposeChange', { ruleId: rule?.value, newValue: value, rationale });
    setSaving(false);
    if (res.ok) onSaved(res.data);
    else setError(res.error);
  };

  return (
    <Stack space="space.150">
      <Text>
        Attach a credit-policy change to this work item. RuleShift will replay the historical portfolio under the current and proposed rules.
      </Text>
      <Stack space="space.050">
        <Label labelFor="rs-rule">Rule to change</Label>
        <Select inputId="rs-rule" options={options} value={rule} onChange={setRule} placeholder="Choose a rule from the live credit policy" />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="rs-value">New value</Label>
        <Textfield id="rs-value" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 650" />
      </Stack>
      <Stack space="space.050">
        <Label labelFor="rs-why">Business rationale</Label>
        <TextArea id="rs-why" value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="Why do we want this change?" />
      </Stack>
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      <Inline space="space.100">
        <LoadingButton appearance="primary" isLoading={saving} isDisabled={!rule || value === ''} onClick={save}>
          Save & simulate
        </LoadingButton>
        {onCancel ? <Button onClick={onCancel}>Cancel</Button> : null}
      </Inline>
    </Stack>
  );
};

/* ------------------------------- Tabs ---------------------------------- */

const ImpactTab = ({ a }) => {
  const s = a.simulation;
  const rows = s.checks.map((c, i) => ({
    key: `c${i}`,
    cells: [
      { key: 'id', content: <Strong>{c.id}</Strong> },
      { key: 'label', content: c.label },
      { key: 'now', content: s.baselineChecks[i]?.display || '—' },
      { key: 'res', content: c.display },
      { key: 'lim', content: `${c.operator} ${c.value}` },
      { key: 'st', content: <Lozenge appearance={c.pass ? 'success' : 'removed'}>{c.pass ? 'Pass' : 'Fail'}</Lozenge> },
    ],
  }));
  return (
    <Stack space="space.200">
      <Inline space="space.150" shouldWrap>
        <Stat label="Approval rate" value={`${pct(s.baseline.approvalRate)} → ${pct(s.proposed.approvalRate)}`} hint={`${s.swap.swapIn} swap-ins · ${s.swap.swapOut} swap-outs`} />
        <Stat label="Loss rate (loss ÷ approved)" value={`${pct(s.baseline.lossRate, 2)} → ${pct(s.proposed.lossRate, 2)}`} hint={`Swap-ins default at ${pct(s.swap.swapInDefaultRate)}`} />
        <Stat label="Net contribution" value={`${s.baseline.money.net} → ${s.proposed.money.net}`} hint={`Change: ${s.netDelta}`} />
        <Stat label="Lowest fairness ratio (AIR)" value={`${s.baseline.minAir.value.toFixed(2)} → ${s.proposed.minAir.value.toFixed(2)}`} hint={`${s.proposed.minAir.group || '—'} (limit ≥ 0.80)`} />
      </Inline>
      <Heading as="h4">Risk appetite checks (from the Confluence policy)</Heading>
      <DynamicTable
        head={{
          cells: [
            { key: 'id', content: 'Limit' },
            { key: 'label', content: 'Description' },
            { key: 'now', content: 'Current policy' },
            { key: 'res', content: 'With change' },
            { key: 'lim', content: 'Threshold' },
            { key: 'st', content: 'Status' },
          ],
        }}
        rows={rows}
      />
      <Text size="small">
        <Em>
          Backtest: {a.portfolio.size.toLocaleString()} applications · {a.portfolio.window}. Loss = defaults × {a.portfolio.lgd * 100}% LGD. All figures are computed by
          RuleShift's deterministic engine.
        </Em>
      </Text>
    </Stack>
  );
};

const FairnessTab = ({ a }) => {
  const s = a.simulation;
  const chart = [];
  s.segmentRows.forEach((r) => {
    chart.push({ segment: r.group, policy: 'Current policy', rate: Number((r.baselineRate * 100).toFixed(1)) });
    chart.push({ segment: r.group, policy: 'With change', rate: Number((r.proposedRate * 100).toFixed(1)) });
  });
  const rows = s.segmentRows.map((r, i) => {
    const bad = r.proposedAir < 0.8;
    return {
      key: `s${i}`,
      cells: [
        { key: 'dim', content: r.dimensionLabel },
        { key: 'grp', content: <Strong>{r.group}</Strong> },
        { key: 'n', content: r.applications.toLocaleString() },
        { key: 'b', content: pct(r.baselineRate) },
        { key: 'p', content: pct(r.proposedRate) },
        { key: 'air', content: `${r.baselineAir.toFixed(2)} → ${r.proposedAir.toFixed(2)}` },
        { key: 'st', content: <Lozenge appearance={bad ? 'removed' : 'success'}>{bad ? 'Below 0.80' : 'OK'}</Lozenge> },
      ],
    };
  });
  return (
    <Stack space="space.200">
      <Text>
        Fair-lending screen: <Strong>adverse impact ratio (AIR)</Strong> = a group's approval rate ÷ the best-treated group's approval rate. Below 0.80 (the
        "four-fifths rule") is a red flag that needs a business justification.
      </Text>
      <BarChart data={chart} xAccessor="segment" yAccessor="rate" colorAccessor="policy" title="Approval rate by segment (%)" height={260} />
      <DynamicTable
        head={{
          cells: [
            { key: 'dim', content: 'Dimension' },
            { key: 'grp', content: 'Group' },
            { key: 'n', content: 'Applications' },
            { key: 'b', content: 'Approval now' },
            { key: 'p', content: 'With change' },
            { key: 'air', content: 'AIR' },
            { key: 'st', content: 'Status' },
          ],
        }}
        rows={rows}
      />
    </Stack>
  );
};

const CollisionsTab = ({ a }) => {
  const c = a.collisions;
  if (!c.pairs.length) {
    return (
      <SectionMessage appearance="information">
        <Text>No other pending credit-policy changes. Load the sample scenario from the RuleShift Command Center to see collisions.</Text>
      </SectionMessage>
    );
  }
  const rows = c.pairs.map((p, i) => ({
    key: `p${i}`,
    cells: [
      { key: 'k', content: <Link href={`/browse/${p.issueKey}`}>{p.issueKey}</Link> },
      { key: 'ch', content: `${p.ruleId} → ${p.newValue}` },
      { key: 'alone', content: <Lozenge appearance={VERDICT[p.otherAloneVerdict].appearance}>{p.otherAloneVerdict === 'BREACH' ? 'Breach' : 'OK'}</Lozenge> },
      { key: 'loss', content: pct(p.combinedLossRate, 2) },
      { key: 'air', content: p.combinedMinAir.value.toFixed(2) },
      { key: 't', content: <Lozenge appearance={COLLISION[p.type].appearance} isBold={p.type === 'COMPOUND_BREACH'}>{COLLISION[p.type].text}</Lozenge> },
    ],
  }));
  return (
    <Stack space="space.200">
      {c.compoundCount > 0 ? (
        <SectionMessage appearance="error" title={`Hidden collision: ${c.compoundCount} compound breach${c.compoundCount > 1 ? 'es' : ''}`}>
          <Text>
            This change is within risk appetite on its own, and so is the other change — but approving both breaches the limit. Sequence or resize them before
            approval.
          </Text>
        </SectionMessage>
      ) : (
        <SectionMessage appearance="success" title="No compound breaches">
          <Text>No pending change turns this one into a breach when combined.</Text>
        </SectionMessage>
      )}
      <DynamicTable
        head={{
          cells: [
            { key: 'k', content: 'Other change request' },
            { key: 'ch', content: 'Change' },
            { key: 'alone', content: 'Alone' },
            { key: 'loss', content: 'Combined loss' },
            { key: 'air', content: 'Combined AIR' },
            { key: 't', content: 'Collision' },
          ],
        }}
        rows={rows}
      />
      {c.allPending ? (
        <Text>
          If <Strong>all {c.allPending.count} pending changes</Strong> were approved: loss rate {pct(c.allPending.lossRate, 2)}, approval rate{' '}
          {pct(c.allPending.approvalRate)}, lowest AIR {c.allPending.minAir.value.toFixed(2)} —{' '}
          <Strong>{c.allPending.verdict === 'BREACH' ? `breaches ${c.allPending.breached.join(', ')}` : 'within risk appetite'}</Strong>.
        </Text>
      ) : null}
    </Stack>
  );
};

const AlternativeTab = ({ a, cr, onApply, applying }) => {
  const alt = a.alternative;
  if (!alt.supported) {
    return (
      <SectionMessage appearance="information">
        <Text>{alt.reason}</Text>
      </SectionMessage>
    );
  }
  const lossLimit = a.simulation.checks.find((c) => c.metric === 'lossRate');
  const points = [...alt.curve].sort((x, y) => x.value - y.value);
  const chart = [];
  points.forEach((p) => {
    chart.push({ value: p.value, series: 'Loss rate %', y: Number((p.lossRate * 100).toFixed(3)) });
    if (lossLimit) chart.push({ value: p.value, series: 'Loss limit %', y: Number(lossLimit.value) });
  });
  const rec = alt.recommendation;
  const canApply = rec && cr.status === 'PENDING' && !alt.proposedIsSafe && rec.value !== cr.newValue;
  return (
    <Stack space="space.200">
      <Text>
        RuleShift sweeps every value of <Strong>{alt.ruleId}</Strong> between the current ({String(alt.from)}) and requested ({String(alt.to)}) threshold and keeps the
        boldest one that passes every risk-appetite limit.
      </Text>
      {alt.proposedIsSafe ? (
        <SectionMessage appearance="success" title="Requested value is already safe">
          <Text>No adjustment needed — {String(alt.to)} passes every limit.</Text>
        </SectionMessage>
      ) : rec ? (
        <SectionMessage appearance="discovery" title={`Safer alternative: ${alt.ruleId} → ${rec.value}`}>
          <Text>
            Approval rate {pct(rec.approvalRate)} · loss rate {pct(rec.lossRate, 2)} · lowest AIR {rec.minAir.toFixed(2)} — keeps most of the intended growth while
            staying inside risk appetite.
          </Text>
        </SectionMessage>
      ) : (
        <SectionMessage appearance="warning" title="No safe value in this direction">
          <Text>Every value between the current and requested threshold breaches risk appetite. Keep the current rule.</Text>
        </SectionMessage>
      )}
      {canApply ? (
        <LoadingButton appearance="primary" isLoading={applying} onClick={() => onApply(rec.value)}>
          Apply safer value {rec.value}
        </LoadingButton>
      ) : null}
      <LineChart data={chart} xAccessor="value" yAccessor="y" colorAccessor="series" title={`Loss rate vs ${alt.ruleLabel}`} height={260} />
    </Stack>
  );
};

const DecisionTab = ({ a, cr, onDecide, deciding, accountId }) => {
  const [note, setNote] = useState('');
  const breach = a.simulation.verdict === 'BREACH';
  if (cr.status !== 'PENDING') {
    const d = cr.decision || {};
    return (
      <Stack space="space.150">
        <SectionMessage appearance={cr.status === 'APPROVED' ? 'success' : 'warning'} title={`Committee decision: ${cr.status}`}>
          <Text>
            Recorded {d.at ? d.at.slice(0, 16).replace('T', ' ') : ''} UTC{d.note ? ` — "${d.note}"` : ''}.
            {cr.status === 'APPROVED' ? ` Credit policy updated to version ${d.policyVersion}.` : ''}
          </Text>
        </SectionMessage>
        <Inline space="space.150">
          {d.policyUrl ? <Link href={d.policyUrl} openNewTab>Open credit policy</Link> : null}
          {d.memoUrl ? <Link href={d.memoUrl} openNewTab>Open committee memo</Link> : null}
        </Inline>
        {d.makerCheckerFlag ? (
          <SectionMessage appearance="warning" title="Maker-checker flag">
            <Text>The approver is the same person who proposed the change. Flagged for internal audit.</Text>
          </SectionMessage>
        ) : null}
      </Stack>
    );
  }
  return (
    <Stack space="space.150">
      <Text>
        <Strong>Rationale:</Strong> {cr.rationale || '—'}
      </Text>
      <Inline space="space.100" alignBlock="center">
        <Text>Proposed by</Text>
        {cr.proposer ? <User accountId={cr.proposer} /> : <Text>—</Text>}
      </Inline>
      {cr.proposer && cr.proposer === accountId ? (
        <SectionMessage appearance="warning" title="Maker-checker">
          <Text>You proposed this change. Approving it yourself will be flagged for audit (four-eyes principle).</Text>
        </SectionMessage>
      ) : null}
      {breach ? (
        <SectionMessage appearance="error" title={`Approval blocked: breaches ${a.simulation.breached.join(', ')}`}>
          <Text>Apply the safer alternative or reduce the change, then approve.</Text>
        </SectionMessage>
      ) : null}
      <Stack space="space.050">
        <Label labelFor="rs-note">Committee note</Label>
        <TextArea id="rs-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional note for the audit trail" />
      </Stack>
      <Inline space="space.100">
        <LoadingButton appearance="primary" isDisabled={breach} isLoading={deciding === 'APPROVED'} onClick={() => onDecide('APPROVED', note)}>
          Approve & publish to policy
        </LoadingButton>
        <LoadingButton appearance="danger" isLoading={deciding === 'REJECTED'} onClick={() => onDecide('REJECTED', note)}>
          Reject
        </LoadingButton>
      </Inline>
      <Text size="small">
        <Em>Approving updates the Confluence credit policy (new version + change-log row), creates a committee memo page and comments on this work item.</Em>
      </Text>
    </Stack>
  );
};

/* -------------------------------- App ---------------------------------- */

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [deciding, setDeciding] = useState(null);
  const [accountId, setAccountId] = useState(null);

  const load = async () => {
    const res = await invoke('getPanel');
    if (res.ok) {
      setData(res.data);
      setError(null);
    } else setError(res.error);
  };

  useEffect(() => {
    load();
    view
      .getContext()
      .then((ctx) => setAccountId(ctx.accountId))
      .catch(() => null);
  }, []);

  const handle = async (promise) => {
    const res = await promise;
    if (res.ok) {
      setData(res.data);
      setError(null);
    } else setError(res.error);
  };

  if (!data && !error) return <Spinner label="Running RuleShift backtest" />;
  if (!data) return <SectionMessage appearance="error" title="RuleShift error"><Text>{error}</Text></SectionMessage>;

  const a = data.analysis;
  const cr = data.cr;
  const verdict = a ? VERDICT[a.simulation.verdict] : null;

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Inline space="space.100" alignBlock="center">
          {cr ? <Lozenge appearance={STATUS[cr.status] || 'default'}>{cr.status}</Lozenge> : null}
          {verdict && cr?.status === 'PENDING' ? (
            <Lozenge appearance={verdict.appearance} isBold>
              {verdict.text}
            </Lozenge>
          ) : null}
        </Inline>
        <Text size="small">
          Policy:{' '}
          {data.policy.url ? (
            <Link href={data.policy.url} openNewTab>
              {data.policy.source === 'confluence' ? 'Confluence' : 'RuleShift'} v{data.policy.version}
            </Link>
          ) : (
            `${data.policy.source === 'confluence' ? 'Confluence' : 'built-in'} v${data.policy.version}`
          )}
        </Text>
      </Inline>

      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}

      {!cr || editing ? (
        <ProposeForm
          rules={data.rules}
          cr={cr}
          onSaved={(d) => {
            setData(d);
            setEditing(false);
          }}
          onCancel={cr ? () => setEditing(false) : null}
        />
      ) : (
        <Stack space="space.150">
          <Box xcss={card}>
            <Inline spread="space-between" alignBlock="center">
              <Stack space="space.050">
                <Text size="small">Proposed credit-policy change</Text>
                <Text>
                  <Strong>
                    {a.change.rule.id} · {a.change.rule.label}: {a.change.rule.operator} {String(a.change.fromValue)} → {String(cr.newValue)}
                  </Strong>
                </Text>
                {cr.requestedValue !== cr.newValue ? <Text size="small">Originally requested {String(cr.requestedValue)}; reduced to safer value.</Text> : null}
              </Stack>
              {cr.status === 'PENDING' ? <Button onClick={() => setEditing(true)}>Edit</Button> : null}
            </Inline>
          </Box>
          <Tabs id="ruleshift-tabs">
            <TabList>
              <Tab>Impact</Tab>
              <Tab>Fairness</Tab>
              <Tab>{`Collisions${a.collisions.compoundCount ? ` (${a.collisions.compoundCount})` : ''}`}</Tab>
              <Tab>Safer alternative</Tab>
              <Tab>Decision</Tab>
            </TabList>
            <TabPanel>
              <Box xcss={pad}>
                <ImpactTab a={a} />
              </Box>
            </TabPanel>
            <TabPanel>
              <Box xcss={pad}>
                <FairnessTab a={a} />
              </Box>
            </TabPanel>
            <TabPanel>
              <Box xcss={pad}>
                <CollisionsTab a={a} />
              </Box>
            </TabPanel>
            <TabPanel>
              <Box xcss={pad}>
                <AlternativeTab
                  a={a}
                  cr={cr}
                  applying={applying}
                  onApply={async (value) => {
                    setApplying(true);
                    await handle(invoke('applyAlternative', { value }));
                    setApplying(false);
                  }}
                />
              </Box>
            </TabPanel>
            <TabPanel>
              <Box xcss={pad}>
                <DecisionTab
                  a={a}
                  cr={cr}
                  accountId={accountId}
                  deciding={deciding}
                  onDecide={async (decision, note) => {
                    setDeciding(decision);
                    await handle(invoke('recordDecision', { decision, note }));
                    setDeciding(null);
                  }}
                />
              </Box>
            </TabPanel>
          </Tabs>
        </Stack>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
