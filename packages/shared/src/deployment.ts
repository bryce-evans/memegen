/** Safe deployment configuration only; configured connections are not delivery/health checks. */
export interface DeploymentStatus {
  mode: "dev" | "prod";
  authentication: string;
  storage: string;
  connections: {
    id: "feedback" | "flags" | "search" | "aiAgent" | "aiImage";
    configured: boolean;
    required: boolean;
  }[];
}

/** Retained records, distinct successful sign-ins, and API events, using inclusive UTC calendar dates. */
export interface DeploymentStats {
  timezone: "UTC";
  asOf: string;
  loginTrackingStartedAt: string;
  apiTrackingStartedAt: string;
  periods: {
    id: "day" | "week" | "month" | "quarter" | "allTime";
    from: string | null;
    to: string;
    users: number;
    uniqueLogins: number;
    posts: number;
    templates: number;
    apiTokensCreated: number;
    apiSearches: number;
    apiPosts: number;
  }[];
}
