import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Heading,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const severityAppearance = {
  high: 'removed',
  medium: 'moved',
  low: 'default',
};

const App = () => {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;
  const projectKey = context?.extension?.project?.key;

  const [risk, setRisk] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!context) return;
    if (!issueKey) {
      setError('Could not determine the current issue.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    invoke('getIssueRisk', { issueKey, projectKey })
      .then(setRisk)
      .catch((e) => setError(e.message || String(e)))
      .finally(() => setLoading(false));
  }, [issueKey, projectKey]);

  if (!context || loading) {
    return (
      <Stack space="space.200" alignInline="center">
        <Spinner size="medium" label="Checking ship risk…" />
        <Text>Checking ship risk…</Text>
      </Stack>
    );
  }

  if (error || !risk) {
    return (
      <Stack space="space.200">
        <Heading size="small">Ship Risk</Heading>
        <SectionMessage appearance="error" title="Could not check ship risk">
          <Text>{error || 'No risk data was returned.'}</Text>
        </SectionMessage>
      </Stack>
    );
  }

  if (risk.level === 'Done') {
    return (
      <Stack space="space.200">
        <Heading size="small">Ship Risk</Heading>
        <Lozenge appearance="success">Done</Lozenge>
        <Text>This issue is done — nothing here is blocking the release.</Text>
      </Stack>
    );
  }

  return (
    <Stack space="space.200">
      <Heading size="small">Ship Risk</Heading>
      <Lozenge appearance={risk.tone}>{`${risk.level} · ${risk.score}/100`}</Lozenge>
      {risk.flags.length === 0 ? (
        <Text>Looks good — owned, estimated, fresh and unblocked.</Text>
      ) : (
        risk.flags.map((flag, i) => (
          <Box key={i}>
            <Stack space="space.100">
              <Lozenge appearance={severityAppearance[flag.severity] || 'default'}>
                {flag.severity}
              </Lozenge>
              <Text>{flag.title}</Text>
              <Text>{flag.action}</Text>
            </Stack>
          </Box>
        ))
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
