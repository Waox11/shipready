import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  DynamicTable,
  Heading,
  Inline,
  Label,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  Textfield,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const ALL_OPEN = '__all__';

const toneToMessage = {
  success: 'success',
  inprogress: 'information',
  moved: 'warning',
  removed: 'error',
};

const App = () => {
  const context = useProductContext();
  const projectKey = context?.extension?.project?.key;

  const [projectName, setProjectName] = useState('');
  const [versions, setVersions] = useState([]);
  const [version, setVersion] = useState(ALL_OPEN);
  const [data, setData] = useState(null);
  const [staleInput, setStaleInput] = useState('14');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [savedNote, setSavedNote] = useState('');

  // Monotonic request id: if the user switches version twice quickly, the
  // slower first response must not overwrite the newer one.
  const requestSeq = useRef(0);

  const loadReadiness = async (versionName) => {
    const seq = ++requestSeq.current;
    const result = await invoke('getReadiness', {
      projectKey,
      versionName: versionName === ALL_OPEN ? null : versionName,
    });
    if (seq !== requestSeq.current) return; // stale response — ignore it
    setData(result);
  };

  useEffect(() => {
    if (!context) return; // context not ready yet — wait for the next render
    if (!projectKey) {
      setError('Could not determine the current project. Open ShipReady from a Jira project page.');
      setLoading(false);
      return;
    }
    (async () => {
      try {
        setError(null);
        const [project, vers, settings] = await Promise.all([
          invoke('getProject', { projectKey }),
          invoke('getVersions', { projectKey }),
          invoke('getSettings', { projectKey }),
        ]);
        setProjectName(project.name);
        setVersions(vers);
        setStaleInput(String(settings.staleDays));
        await loadReadiness(ALL_OPEN);
      } catch (e) {
        setError(e.message || String(e));
      } finally {
        setLoading(false);
      }
    })();
  }, [projectKey]);

  const onVersionChange = async (option) => {
    const value = option?.value ?? ALL_OPEN;
    setVersion(value);
    setRefreshing(true);
    setError(null);
    try {
      await loadReadiness(value);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setRefreshing(false);
    }
  };

  const onRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await loadReadiness(version);
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setRefreshing(false);
    }
  };

  const onSaveSettings = async () => {
    setSavedNote('');
    setError(null);
    try {
      const saved = await invoke('saveSettings', {
        projectKey,
        settings: { staleDays: staleInput },
      });
      setStaleInput(String(saved.staleDays));
      setSavedNote(`Saved — issues now count as stale after ${saved.staleDays} days without an update.`);
      await loadReadiness(version);
    } catch (e) {
      setError(e.message || String(e));
    }
  };

  if (!context || loading) {
    return (
      <Stack space="space.200" alignInline="center">
        <Spinner size="large" label="Loading ShipReady…" />
        <Text>Loading ShipReady…</Text>
      </Stack>
    );
  }

  const versionOptions = [
    { label: 'All open issues', value: ALL_OPEN },
    ...versions.map((v) => ({
      label: v.releaseDate ? `${v.name} — due ${v.releaseDate}` : v.name,
      value: v.name,
    })),
  ];
  // Select is controlled by the full option object, not the bare value string.
  const selectedOption =
    versionOptions.find((o) => o.value === version) || versionOptions[0];

  const riskRows = (data?.risks || []).map((r) => ({
    key: r.key,
    cells: [
      { key: 'key', content: <Text>{r.key}</Text> },
      { key: 'summary', content: <Text>{r.summary}</Text> },
      { key: 'status', content: <Text>{r.status}</Text> },
      { key: 'priority', content: <Text>{r.priority}</Text> },
      { key: 'points', content: <Text>{`${r.points} pts`}</Text> },
      { key: 'why', content: <Text>{r.reasons.join('; ')}</Text> },
    ],
  }));

  return (
    <Stack space="space.300">
      <Heading size="large">ShipReady — Release Readiness</Heading>
      <Text>
        {`Project ${projectName || projectKey}: a live readiness score for this release, computed from real Jira issues — no guessing, no stale spreadsheet.`}
      </Text>

      <Inline space="space.200" alignBlock="end">
        <Stack space="space.100">
          <Label labelFor="shipready-release-select">Release</Label>
          <Select
            inputId="shipready-release-select"
            options={versionOptions}
            value={selectedOption}
            onChange={onVersionChange}
          />
        </Stack>
        <Button appearance="primary" onClick={onRefresh} isDisabled={refreshing}>
          {refreshing ? 'Refreshing…' : 'Refresh'}
        </Button>
      </Inline>

      {error && (
        <SectionMessage appearance="error" title="Could not load readiness data">
          <Text>{error}</Text>
        </SectionMessage>
      )}

      {data && data.empty && (
        <SectionMessage appearance="information" title="No issues in this scope yet">
          <Text>{data.recommendation}</Text>
        </SectionMessage>
      )}

      {data && !data.empty && (
        <>
          <Box padding="space.200" backgroundColor="color.background.neutral">
            <Stack space="space.200">
              <Inline space="space.200" alignBlock="center">
                <Heading size="xlarge">{`${data.score} / 100`}</Heading>
                <Lozenge appearance={data.tone}>{data.verdict}</Lozenge>
              </Inline>
              <ProgressBar value={data.score / 100} ariaLabel={`Readiness score ${data.score} out of 100`} />
              <SectionMessage appearance={toneToMessage[data.tone] || 'information'} title={data.verdict}>
                <Text>{data.recommendation}</Text>
              </SectionMessage>
              <Text>
                {`${data.counts.done} of ${data.counts.total} issues done · ${data.counts.open} open · ${data.counts.openBlockers} open blockers · ${data.counts.overdueOpen} overdue`}
              </Text>
              {data.generatedAt && (
                <Text>{`Last updated ${new Date(data.generatedAt).toLocaleString()}`}</Text>
              )}
            </Stack>
          </Box>

          <Heading size="medium">What makes up the score</Heading>
          <Stack space="space.200">
            {data.components.map((c) => (
              <Box key={c.key}>
                <Inline space="space.200" alignBlock="center">
                  <Text>{`${c.label}: ${c.value}`}</Text>
                  <Text>{c.detail}</Text>
                </Inline>
                <ProgressBar value={c.value / 100} ariaLabel={`${c.label} ${c.value} out of 100`} />
              </Box>
            ))}
          </Stack>

          <Heading size="medium">Top risks to fix first</Heading>
          {riskRows.length === 0 ? (
            <Text>No risky open issues — nothing is blocked, overdue, stale, unassigned or unestimated.</Text>
          ) : (
            <DynamicTable
              head={{
                cells: [
                  { key: 'key', content: 'Issue', isSortable: true },
                  { key: 'summary', content: 'Summary' },
                  { key: 'status', content: 'Status' },
                  { key: 'priority', content: 'Priority' },
                  { key: 'points', content: 'Risk', isSortable: true },
                  { key: 'why', content: 'Why it is risky' },
                ],
              }}
              rows={riskRows}
            />
          )}

          {data.truncated && (
            <SectionMessage appearance="warning" title="Large release">
              <Text>Showing the first 500 issues — the score covers those, not the full scope.</Text>
            </SectionMessage>
          )}
        </>
      )}

      <Box padding="space.200" backgroundColor="color.background.neutral">
        <Stack space="space.200">
          <Heading size="small">Settings</Heading>
          <Text>An open issue counts as stale after this many days without an update.</Text>
          <Inline space="space.200" alignBlock="end">
            <Textfield label="Stale after (days)" value={staleInput} onChange={(e) => setStaleInput(e.target.value)} />
            <Button onClick={onSaveSettings}>Save settings</Button>
          </Inline>
          {savedNote && <Text>{savedNote}</Text>}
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
