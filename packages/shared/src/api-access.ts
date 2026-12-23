import { z } from "zod";

export const API_TOKEN_NAME_MAX_LENGTH = 100;
export const apiAccessNameSchema = z.object({
  name: z.string().trim().min(1).max(API_TOKEN_NAME_MAX_LENGTH),
}).strict();

export interface ApiAccessToken {
  id: string;
  name: string;
  createdAt: string;
}

export interface ApiAccessStatus {
  items: ApiAccessToken[];
}

/** Durable integration access; the secret is returned only when created. */
export interface ApiAccessIssued extends ApiAccessToken {
  token: string;
}
