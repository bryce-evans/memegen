import { z } from "zod";

export const adminAnalyticsQuerySchema = z.object({
  days: z.enum(["7", "30", "90"]).default("30").transform(Number),
});

export interface AdminAnalyticsDay {
  /** UTC calendar date, YYYY-MM-DD. */
  date: string;
  uniqueLogins: number;
  posts: number;
  templates: number;
  newUsers: number;
  comments: number;
  apiTokensCreated: number;
  apiSearches: number;
  apiPosts: number;
}

export interface AdminAnalytics {
  timezone: "UTC";
  /** Inclusive UTC calendar dates, YYYY-MM-DD. */
  from: string;
  to: string;
  /** Installation-wide ISO timestamp; earlier login counts were not tracked. */
  loginTrackingStartedAt: string;
  /** API activity tracking boundary; existing tokens are backfilled, earlier deletions/activity are unknown. */
  apiTrackingStartedAt: string;
  /** Site-wide retained records, API event counts, and current token owners; independent of the daily window. */
  totals: {
    users: number;
    posts: number;
    templates: number;
    drafts: number;
    comments: number;
    storageBytes: number;
    /** Recorded creations, including tokens subsequently revoked. */
    apiTokensCreated: number;
    /** Distinct current owners of at least one non-revoked API token. */
    activeApiTokenUsers: number;
    apiSearches: number;
    apiPosts: number;
  };
  daily: AdminAnalyticsDay[];
}
