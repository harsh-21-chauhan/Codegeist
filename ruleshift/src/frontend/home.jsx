/**
 * RuleShift Command Center — Jira global page (UI Kit).
 * 1-click sample scenario, currency setting, portfolio view of every pending
 * credit-policy change, and the live policy parsed from Confluence.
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
  LoadingButton,
  SectionMessage,
  DynamicTable,
  Select,
  Label,
  Spinner,
  Link,
  List,
  ListItem,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const pct = (x, d = 1) => (x === null || x === undefined ? '—' : `${(x * 100).toFixed(d)}%`);
const card = xcss({ padding: 'space.200', borderRadius: 'border.radius', backgroundColor: 'color.background.neutral' });
const STATUS = { PENDING: 'inprogress', APPROVED: 'success', REJECTED: 'removed' };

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

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(false);
  const [savingCurrency, setSavingCurrency] = useState(false);

  const apply = (res) => {
    if (res.ok) {
      setData(res.data);
      setError(null);
    } else setError(res.error);
  };

  useEffect(() => {
    invoke('getHome').then(apply);
  }, []);

  if (!data && !error) return <Spinner label="Loading RuleShift" />;
  if (!data) return <SectionMessage appearance="error" title="RuleShift error"><Text>{error}</Text></SectionMessage>;

  const typeBadge = { software: 'Software', business: 'Business', service_desk: 'JSM' };
  const projectOptions = (data.projects || []).map((p) => ({
    label: `${p.name} (${p.key})${typeBadge[p.projectTypeKey] ? ` · ${typeBadge[p.projectTypeKey]}` : ''}`,
    value: p.key,
  }));
  const selectedProject = project || projectOptions.find((o) => o.value === data.settings.projectKey) || projectOptions[0] || null;
  const currencyOption = data.currencies.find((c) => c.value === data.settings.currency);

  const portfolioRows = data.rows.map((r) => ({
    key: r.issueKey,
    cells: [
      { key: 'k', content: <Link href={`/browse/${r.issueKey}`} openNewTab>{r.issueKey}</Link> },
      { key: 's', content: r.summary },
      { key: 'c', content: `${r.ruleId}: ${r.fromValue} → ${r.newValue}` },
      { key: 'st', content: <Lozenge appearance={STATUS[r.status] || 'default'}>{r.status}</Lozenge> },
      {
        key: 'v',
        content: r.verdict ? (
          <Lozenge appearance={r.verdict === 'BREACH' ? 'removed' : 'success'}>{r.verdict === 'BREACH' ? `Breach ${r.breached.join(', ')}` : 'Within appetite'}</Lozenge>
        ) : (
          '—'
        ),
      },
      { key: 'l', content: pct(r.lossRate, 2) },
      { key: 'a', content: r.minAir === null ? '—' : r.minAir.toFixed(2) },
      { key: 'x', content: r.compound ? <Lozenge appearance="removed" isBold>{`${r.compound} compound`}</Lozenge> : '—' },
    ],
  }));

  const ruleRows = data.rules.map((r) => ({
    key: r.id,
    cells: [
      { key: 'id', content: <Strong>{r.id}</Strong> },
      { key: 't', content: r.type },
      { key: 'd', content: r.label },
      { key: 'c', content: `${r.field} ${r.operator} ${r.value}` },
      { key: 'p', content: r.type === 'SCORE' ? `+${r.points}` : '—' },
    ],
  }));

  const limitRows = data.limits.map((l) => ({
    key: l.id,
    cells: [
      { key: 'id', content: <Strong>{l.id}</Strong> },
      { key: 'd', content: l.label },
      { key: 'v', content: `${l.operator} ${l.value}` },
    ],
  }));

  return (
    <Stack space="space.300">
      <Stack space="space.100">
        <Heading as="h1">RuleShift — credit policy what-if lab</Heading>
        <Text>
          Before a credit committee approves a lending-rule change, RuleShift replays {data.portfolio.size.toLocaleString()} historical applications under the
          current and proposed policy and shows the impact on approvals, losses, fairness and other pending changes. Every number comes from a deterministic engine
          — Rovo explains, it never decides.
        </Text>
      </Stack>

      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}

      <Box xcss={card}>
        <Stack space="space.150">
          <Heading as="h3">1. Load the sample lending scenario (judges start here)</Heading>
          <Text>
            Creates the credit policy page in Confluence (source of truth) and 4 realistic change requests in the Jira project you choose: a growth request that
            breaches the loss limit, two harmless-looking changes that collide, and a loss-cutting change that fails the fairness screen.
          </Text>
          <Stack space="space.050">
            <Label labelFor="rs-project">Jira project for the change requests</Label>
            <Select inputId="rs-project" options={projectOptions} value={selectedProject} onChange={setProject} placeholder="Choose a project" />
          </Stack>
          <Inline space="space.100">
            <LoadingButton
              appearance="primary"
              isLoading={loading}
              isDisabled={!selectedProject}
              onClick={async () => {
                setLoading(true);
                apply(await invoke('loadSample', { projectKey: selectedProject.value }));
                setLoading(false);
              }}
            >
              Load sample scenario
            </LoadingButton>
          </Inline>
          {data.sampleResult ? (
            <SectionMessage appearance="success" title="Sample scenario ready">
              <Stack space="space.100">
                <List type="unordered">
                  {data.sampleResult.log.map((l, i) => (
                    <ListItem key={`l${i}`}>{l}</ListItem>
                  ))}
                </List>
                <Inline space="space.150" shouldWrap>
                  {data.sampleResult.created.map((c) => (
                    <Link key={c.key} href={`/browse/${c.key}`} openNewTab>
                      {c.key}
                    </Link>
                  ))}
                  {data.sampleResult.policyUrl ? (
                    <Link href={data.sampleResult.policyUrl} openNewTab>
                      Credit policy in Confluence
                    </Link>
                  ) : null}
                </Inline>
                <Text>Open any of the work items and look for the RuleShift panel (click the RuleShift app icon under the summary if it is collapsed).</Text>
              </Stack>
            </SectionMessage>
          ) : null}
        </Stack>
      </Box>

      <Stack space="space.150">
        <Heading as="h3">2. Portfolio of pending changes</Heading>
        <Inline space="space.150" shouldWrap>
          <Stat label="Current policy approval rate" value={pct(data.baseline.approvalRate)} />
          <Stat label="Current loss rate" value={pct(data.baseline.lossRate, 2)} />
          <Stat label="Current net contribution" value={data.baseline.net} />
          <Stat label="Current lowest AIR" value={data.baseline.minAir.value.toFixed(2)} hint={data.baseline.minAir.group} />
        </Inline>
        {data.allPending ? (
          <SectionMessage
            appearance={data.allPending.verdict === 'BREACH' ? 'error' : 'success'}
            title={`If all ${data.allPending.count} pending changes were approved together`}
          >
            <Text>
              Approval rate {pct(data.allPending.approvalRate)} · loss rate {pct(data.allPending.lossRate, 2)} · lowest AIR {data.allPending.minAir.value.toFixed(2)} · net{' '}
              {data.allPending.net} — {data.allPending.verdict === 'BREACH' ? `breaches ${data.allPending.breached.join(', ')}` : 'within risk appetite'}.
            </Text>
          </SectionMessage>
        ) : null}
        <DynamicTable
          head={{
            cells: [
              { key: 'k', content: 'Work item' },
              { key: 's', content: 'Summary' },
              { key: 'c', content: 'Change' },
              { key: 'st', content: 'Status' },
              { key: 'v', content: 'Alone' },
              { key: 'l', content: 'Loss rate' },
              { key: 'a', content: 'Lowest AIR' },
              { key: 'x', content: 'Collisions' },
            ],
          }}
          rows={portfolioRows}
          emptyView="No change requests yet — load the sample scenario above."
        />
      </Stack>

      <Stack space="space.150">
        <Heading as="h3">3. Live credit policy</Heading>
        <Text>
          Source:{' '}
          {data.policy.url ? (
            <Link href={data.policy.url} openNewTab>
              {data.policy.title} (v{data.policy.version})
            </Link>
          ) : (
            <Strong>{data.policy.title}</Strong>
          )}
          {data.policy.source === 'confluence' ? ' — edit the table in Confluence and every change request is re-simulated.' : ''}
        </Text>
        <DynamicTable
          head={{
            cells: [
              { key: 'id', content: 'Rule' },
              { key: 't', content: 'Type' },
              { key: 'd', content: 'Description' },
              { key: 'c', content: 'Condition' },
              { key: 'p', content: 'Points' },
            ],
          }}
          rows={ruleRows}
        />
        <Heading as="h4">Risk appetite</Heading>
        <DynamicTable
          head={{ cells: [{ key: 'id', content: 'Limit' }, { key: 'd', content: 'Description' }, { key: 'v', content: 'Threshold' }] }}
          rows={limitRows}
        />
      </Stack>

      <Box xcss={card}>
        <Stack space="space.100">
          <Heading as="h3">Settings</Heading>
          <Label labelFor="rs-currency">Reporting currency</Label>
          <Select
            inputId="rs-currency"
            isDisabled={savingCurrency}
            options={data.currencies}
            value={currencyOption}
            onChange={async (opt) => {
              setSavingCurrency(true);
              apply(await invoke('setCurrency', { currency: opt.value }));
              setSavingCurrency(false);
            }}
          />
          <Text size="small">
            <Em>Portfolio amounts are booked in INR; USD/EUR use fixed reference rates (₹85/$, ₹92/€). Policy thresholds stay in INR.</Em>
          </Text>
        </Stack>
      </Box>
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
