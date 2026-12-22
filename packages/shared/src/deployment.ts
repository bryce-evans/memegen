/** Retained records and distinct successful sign-ins, using inclusive UTC calendar dates. */
export interface DeploymentStats {
  timezone: "UTC";
  asOf: string;
  loginTrackingStartedAt: string;
  periods: {
    id: "day" | "week" | "month" | "allTime";
    from: string | null;
    to: string;
    users: number;
    uniqueLogins: number;
    posts: number;
    templates: number;
  }[];
}
