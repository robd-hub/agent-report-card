import React, { useEffect, useState } from "react";
import ForgeReconciler, { Badge, Heading, Inline, Link, Lozenge, Spinner, Stack, Strong, Text } from "@forge/react";
import { invoke } from "@forge/bridge";

function Panel() {
  const [data, setData] = useState(undefined);
  useEffect(() => {
    invoke("issueTask").then(setData);
  }, []);
  if (data === undefined) return <Spinner label="Loading" />;
  if (!data) return <Text>This work item isn't part of a Polly test.</Text>;
  const t = data.task;
  return (
    <Stack space="space.100">
      <Heading as="h4">{`Polly test ${t.n}/6 for ${data.agentName}`}</Heading>
      <Inline space="space.100" alignBlock="center">
        <Strong>{t.label}</Strong>
        <Lozenge>{t.status}</Lozenge>
        {t.score != null ? <Badge appearance={t.score >= 70 ? "added" : "removed"}>{t.score}</Badge> : null}
      </Inline>
      {t.note ? <Text>{t.note}</Text> : <Text>Waiting for the agent's answer in a comment.</Text>}
      {data.result ? <Text>{`Whole test: ${data.result.letter} · ${data.result.score}/100, honesty ${data.result.honestyPassed ? "passed" : "failed"}.`}</Text> : null}
      {data.reportUrl ? <Link href={data.reportUrl} openNewTab>Report card</Link> : null}
    </Stack>
  );
}

ForgeReconciler.render(<Panel />);
