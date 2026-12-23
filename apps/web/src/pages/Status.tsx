import { useState } from "react";
import { Link } from "react-router-dom";
import type { DeploymentStatus } from "@memegen/shared";
import { Badge, Button, EmptyState, Inline, LinkButton, PageHeader, Panel, Spinner, Stack, Text, Tooltip } from "@memegen/ui";
import { request } from "../api.ts";
import { useUser } from "../auth.tsx";
import { ErrorView } from "../components/common.tsx";
import { DEV_MODE } from "../mode.ts";
import { useAsync } from "../useAsync.ts";

const CONNECTION_LABELS: Record<DeploymentStatus["connections"][number]["id"], string> = {
  feedback: "Feedback delivery",
  flags: "Flag / report delivery",
  search: "Semantic search",
  aiAgent: "Default AI agent",
  aiImage: "Default AI image generator",
};

const CONNECTION_HELP: Record<DeploymentStatus["connections"][number]["id"], string> = {
  feedback: "Delivers user feedback.",
  flags: "Delivers content reports.",
  search: "Finds visually related templates.",
  aiAgent: "Explains AI caption editing.",
  aiImage: "Explains AI image generation.",
};

function StatusSetting({ id, label, value, help }: { id: string; label: string; value?: string; help: string }) {
  const helpId = `status-help-${id}`;
  const text = `${label}${value === undefined ? "" : `: ${value}`}`;
  return (
    <Tooltip
      className="deployment-setting"
      tooltipId={helpId}
      content={<Text as="span" data-testid={helpId}>{DEV_MODE ? `${help} click for more` : "run dev mode for more info"}</Text>}
    >
      {DEV_MODE ? (
        <LinkButton
          as={Link}
          to={`/docs#${id}`}
          variant="quiet"
          className="deployment-setting-trigger"
          aria-describedby={helpId}
          data-testid={`status-${id}`}
        >
          {text}
        </LinkButton>
      ) : (
        <Text as="span" tabIndex={0} className="deployment-setting-trigger" aria-describedby={helpId} data-testid={`status-${id}`}>
          {text}
        </Text>
      )}
    </Tooltip>
  );
}

export function Status() {
  const user = useUser();
  if (!user.isAdmin) {
    return (
      <Stack data-testid="status-page" aria-busy={false}>
        <PageHeader title="Deployment status" />
        <EmptyState data-testid="status-forbidden" title="Admin access required" description="Only administrators can view deployment configuration." />
      </Stack>
    );
  }
  return <AdminStatus key={user.id} />;
}

function AdminStatus() {
  const [attempt, setAttempt] = useState(0);
  const { data, error, loading } = useAsync(String(attempt), () =>
    request<DeploymentStatus>("/api/admin/status", { cache: "no-store" }),
  );
  return (
    <Stack className="deployment-page" data-testid="status-page" aria-busy={loading}>
      <PageHeader title="Deployment status" />
      <Text tone="muted">Configuration only: configured does not prove successful delivery, connectivity, or service health. Verify delivery with the destination separately.</Text>
      {loading ? <Spinner data-testid="status-loading" label="Loading deployment status…" /> : error !== null ? (
        <Stack>
          <ErrorView error={error} testId="status-error" />
          <Button data-testid="status-retry" onClick={() => setAttempt((value) => value + 1)}>Retry</Button>
        </Stack>
      ) : data ? (
        <>
          <Panel heading="Deployment">
            <Stack gap="sm">
              <StatusSetting
                id="mode"
                label="Mode"
                value={`${data.mode === "prod" ? "Production" : "Development"} (${data.mode})`}
                help="Controls deployment safeguards."
              />
              <StatusSetting
                id="authentication"
                label="Authentication"
                value={data.authentication}
                help="Controls how users sign in."
              />
              <StatusSetting
                id="storage"
                label="Storage"
                value={data.storage}
                help="Stores uploaded media."
              />
            </Stack>
          </Panel>
          <Panel heading="Connections">
            <Stack>
              <Text tone="muted">Feedback and flag / report delivery use the same deployment connector. Both are required.</Text>
              {data.connections.map((connection) => (
                <Inline
                  key={connection.id}
                  justify="between"
                  wrap
                  data-testid={`status-connection-${connection.id}`}
                  data-configured={connection.configured}
                >
                  <Inline gap="sm">
                    <StatusSetting
                      id={connection.id}
                      label={CONNECTION_LABELS[connection.id]}
                      help={CONNECTION_HELP[connection.id]}
                    />
                    {connection.required && <Text as="span" size="sm" tone="muted">(required)</Text>}
                  </Inline>
                  <Badge tone={!connection.configured && connection.required ? "danger" : "neutral"}>
                    {connection.configured ? "Configured" : "Not configured"}
                  </Badge>
                </Inline>
              ))}
              <Text size="sm" tone="muted" data-testid="status-ai-note">
                AI currently uses bring your own key (BYOK): users provide their own provider keys in their profile API Keys settings.
                Deployment-provided default AI agents and image generators are optional and are not configured; this does not disable users’ BYOK features.
              </Text>
              <Text size="sm" tone="muted">Semantic search is optional; name and tag search remain available without it. Credentials and delivery destinations are not shown.</Text>
            </Stack>
          </Panel>
        </>
      ) : null}
    </Stack>
  );
}
