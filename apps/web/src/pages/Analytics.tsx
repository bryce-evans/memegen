import { EmptyState, PageHeader, Stack } from "@memegen/ui";
import { useUser } from "../auth.tsx";
import { Analytics } from "../components/Analytics.tsx";

export function AnalyticsPage() {
  const user = useUser();
  if (!user.isAdmin) {
    return (
      <Stack>
        <PageHeader title="Site analytics" />
        <EmptyState data-testid="analytics-forbidden" title="Admin access required" description="Only administrators can view site analytics." />
      </Stack>
    );
  }
  return <Analytics key={user.id} />;
}
