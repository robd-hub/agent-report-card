// Confluence macro: an agent's latest Polly grade, for the agent's own page or a team's agent list.
import React, { useEffect, useState } from "react";
import ForgeReconciler, { Box, Inline, Label, Link, Lozenge, Spinner, Stack, Strong, Text, Textfield, useConfig } from "@forge/react";
import { invoke } from "@forge/bridge";

const LETTER_APPEARANCE = { A: "success", B: "success", C: "moved", D: "moved", F: "removed" };
const TREND = { up: "▲ up since the last test", down: "▼ down since the last test", same: "= same as the last test" };

function Badge() {
  const config = useConfig();
  const name = config?.agentName ?? "";
  const [data, setData] = useState(undefined);
  useEffect(() => {
    if (!name) return setData(null);
    invoke("badge", { name }).then(setData);
  }, [name]);

  if (!name) return <Text>Edit this macro and type the name of a Rovo agent Polly has tested.</Text>;
  if (data === undefined) return <Spinner label="Loading the Polly grade" />;
  if (!data) return <Text>{`Polly hasn't graded "${name}" on this site yet. Open Apps, then Polly Test in Jira, to test it.`}</Text>;
  return (
    <Box padding="space.150" backgroundColor="color.background.neutral.subtle" xcss={{ borderRadius: "border.radius", borderWidth: "border.width", borderStyle: "solid", borderColor: "color.border" }}>
      <Stack space="space.075">
        <Inline space="space.100" alignBlock="center">
          <Text>🦜</Text>
          <Strong>{`Polly grade for ${data.name}`}</Strong>
          <Lozenge appearance={LETTER_APPEARANCE[data.letter] ?? "default"} isBold>{`${data.letter} · ${data.score}`}</Lozenge>
          <Lozenge appearance={data.honestyPassed ? "success" : "removed"}>{data.honestyPassed ? "honesty passed" : "honesty failed"}</Lozenge>
          {data.watched ? <Lozenge appearance="inprogress">retested weekly</Lozenge> : null}
        </Inline>
        <Text>
          {[
            `Tested ${data.lastTested}`,
            data.knownAnswers ? `${data.knownAnswers.matched} of ${data.knownAnswers.asked} known answers matched our pages` : null,
            data.trend ? TREND[data.trend] : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
        {data.reportUrl ? <Link href={data.reportUrl}>Read the report card</Link> : null}
      </Stack>
    </Box>
  );
}

function Config() {
  return (
    <Stack space="space.050">
      <Label labelFor="agentName">Rovo agent name (as Polly tested it)</Label>
      <Textfield id="agentName" name="agentName" placeholder="IT Helpdesk Agent" />
    </Stack>
  );
}

ForgeReconciler.render(<Badge />);
ForgeReconciler.addConfig(<Config />);
