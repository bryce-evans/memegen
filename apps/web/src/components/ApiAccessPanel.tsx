import { useState } from "react";
import { API_TOKEN_NAME_MAX_LENGTH, type ApiAccessIssued, type ApiAccessToken } from "@memegen/shared";
import { Button, Dialog, Inline, Panel, Spinner, Stack, Text, TextField } from "@memegen/ui";
import { createApiAccess, deleteApiAccess, getApiAccess } from "../api.ts";
import { useUser } from "../auth.tsx";
import { useAsync } from "../useAsync.ts";
import { ErrorView } from "./common.tsx";

/** Integration secrets are intentionally held only in this mounted component. */
export function ApiAccessPanel() {
  const user = useUser();
  const status = useAsync(user.id, getApiAccess);
  const [name, setName] = useState("");
  const [issued, setIssued] = useState<ApiAccessIssued | null>(null);
  const [deleting, setDeleting] = useState<ApiAccessToken | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [deleteError, setDeleteError] = useState<unknown>(null);
  const [copied, setCopied] = useState(false);

  async function create() {
    if (busy || issued || !name.trim()) return;
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const result = await createApiAccess(name.trim());
      const { token, ...item } = result;
      status.setData((current) => ({ items: [item, ...(current?.items ?? [])] }));
      setIssued({ ...item, token });
      setName("");
    } catch (cause) { setError(cause); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (busy || !deleting) return;
    setBusy(true);
    setDeleteError(null);
    try {
      await deleteApiAccess(deleting.id);
      status.setData((current) => current && ({ items: current.items.filter((item) => item.id !== deleting.id) }));
      if (issued?.id === deleting.id) setIssued(null);
      setDeleting(null);
    } catch (cause) { setDeleteError(cause); }
    finally { setBusy(false); }
  }

  async function copy() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setCopied(true);
      setError(null);
    } catch { setError(new Error("Could not copy automatically. Select and copy the token below.")); }
  }

  return (
    <Panel heading="API tokens" data-testid="api-access" data-feedback-private>
      <Stack gap="md" className="api-access-content">
        <Text size="sm" tone="muted">Tokens let integrations search templates and post public memes as you.</Text>
        {status.loading ? <Spinner label="Loading tokens…" /> : null}
        {status.error !== null ? <ErrorView error={status.error} /> : null}
        {error !== null ? <ErrorView error={error} testId="api-access-error" /> : null}
        {status.data && <>
          <form className="api-access-create" onSubmit={(event) => { event.preventDefault(); void create(); }}>
            <TextField label="Token name" placeholder="e.g. Slack bot" value={name} onChange={(event) => setName(event.target.value)} maxLength={API_TOKEN_NAME_MAX_LENGTH} required disabled={busy || !!issued} autoComplete="off" data-testid="api-access-name" />
            <Button type="submit" variant="primary" disabled={busy || !!issued || !name.trim()} data-testid="api-access-create">Create token</Button>
          </form>
          {issued && <Stack gap="sm" className="api-access-secret">
            <Text size="sm">Copy this token now. You won’t be able to see it again.</Text>
            <TextField label={`Token for ${issued.name}`} value={issued.token} readOnly autoComplete="off" data-testid="api-access-token" />
            <Inline>
              <Button onClick={() => void copy()} data-testid="api-access-copy">{copied ? "Copied" : "Copy token"}</Button>
              <Button variant="quiet" onClick={() => { setIssued(null); setError(null); }} data-testid="api-access-done">Done</Button>
            </Inline>
          </Stack>}
          {status.data.items.length === 0 ? <Text tone="muted" size="sm" data-testid="api-access-empty">No API tokens yet.</Text> : (
            <Stack gap="sm" data-testid="api-access-list">
              {status.data.items.map((item) => <Inline key={item.id} justify="between" wrap={false} className="api-access-row" data-testid="api-access-row">
                <div className="api-access-token-info">
                  <Text data-testid="api-access-row-name">{item.name}</Text>
                  <Text tone="muted" size="sm">Created {new Date(item.createdAt).toLocaleDateString()}</Text>
                </div>
                <Button size="sm" variant="quiet" disabled={busy} aria-label={`Delete ${item.name}`} onClick={() => { setDeleting(item); setDeleteError(null); }} data-testid="api-access-delete">Delete</Button>
              </Inline>)}
            </Stack>
          )}
        </>}
      </Stack>
      <Dialog open={!!deleting} onClose={() => { if (!busy) setDeleting(null); }} heading="Delete token?" data-testid="api-access-delete-dialog">
        <Stack gap="md">
          <Text>“{deleting?.name}” will stop working immediately.</Text>
          {deleteError !== null ? <ErrorView error={deleteError} /> : null}
          <Inline justify="end">
            <Button disabled={busy} onClick={() => setDeleting(null)} data-testid="api-access-delete-cancel">Cancel</Button>
            <Button variant="danger" disabled={busy} onClick={() => void remove()} data-testid="api-access-delete-confirm">Delete token</Button>
          </Inline>
        </Stack>
      </Dialog>
    </Panel>
  );
}
