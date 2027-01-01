import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { ModelCallUsage, Warning } from "./agent.js";
import type { Stop } from "./schedule.js";

export interface User {
  id: string;
  /** Name and email stay here. They are never sent to a model (CLAUDE.md, R5). */
  name: string;
  email: string;
  passwordHash: string;
  interests: string[];
  /** Set only from server configuration (SEED_ADMIN_IDS), never from a client value. */
  isAdmin?: boolean;
  /** Set only from server configuration (SEED_BUSINESS_IDS), never from a client value. */
  isBusiness?: boolean;
  /** Opt-in flag for PA#5 scope item 10 (travel companions). Default false. */
  companionOptIn?: boolean;
}

export interface Group {
  id: string;
  name: string;
  ownerId: string;
  memberIds: string[];
  total: number;
  /** A cap is written only by its own member (P1). null or missing means no cap. */
  caps: Record<string, number | null>;
  inviteToken: string;
}

export interface Proposal {
  id: string;
  groupId: string;
  creatorId: string;
  date: string;
  preferences: string[];
  startPlaceId?: string;
  hours?: { from: string; to: string };
  placeIds: string[];
  status: "awaiting_place_confirmation" | "confirming" | "confirmed";
  planId?: string;
  warning: Warning | null;
  runId: string;
}

export interface Plan {
  id: string;
  ownerId: string;
  memberIds: string[];
  status: "draft" | "saved";
  /** Legacy PA#2 field, used only by a plan with no `stops`. Real plans recompute the cost from the data. */
  totalCost: number;
  groupTotal: number;
  savedAt?: string;
  groupId?: string;
  date?: string;
  stops?: Stop[];
  warning?: Warning | null;
  proposalId?: string;
  /** The schedule run that made the plan, to join its log lines. */
  runId?: string;
  /** "manual": built by a person with no agent call (PA#5 scope item 6). Missing means "agent". */
  mode?: "agent" | "manual";
  /** Members the owner invited to edit this draft together (PA#5 scope item 7). The owner is always one. */
  editorIds?: string[];
  /** Bumped on every accepted PUT /plans/:id/stops; a stale `version` on that call is a conflict, not an overwrite. */
  version?: number;
}

/** One visit to a place by one member, for PA#5 scope item 3 ("the map of visits"). */
export interface CheckIn {
  id: string;
  userId: string;
  placeId: string;
  at: string;
}

/** A stop reported as closed or wrongly priced (PA#5 scope item 8), linked to its run's log by `runId`. */
export interface StopReport {
  id: string;
  planId: string;
  runId: string;
  placeId: string;
  kind: "closed" | "wrong_price" | "too_far" | "not_a_fit";
  note?: string;
  userId: string;
  at: string;
}

/** A review is allowed only from a member who has checked in at that place at least once. */
export interface Review {
  id: string;
  userId: string;
  placeId: string;
  rating: 1 | 2 | 3 | 4 | 5;
  text: string;
  at: string;
}

export interface Comment {
  id: string;
  authorId: string;
  text: string;
  at: string;
}

/** PA#5 scope item 9. A "promo" post is invisible to anyone but its author and an admin until approved. */
export interface Post {
  id: string;
  authorId: string;
  kind: "moment" | "promo";
  text: string;
  placeId?: string;
  status: "visible" | "pending_approval" | "rejected";
  likedBy: Set<string>;
  comments: Comment[];
  createdAt: string;
}

/** PA#5 scope item 10: abuse/safety report filed against a travel companion candidate. */
export interface CompanionReport {
  id: string;
  reporterId: string;
  targetUserId: string;
  reason: string;
  createdAt: string;
}

export interface IdempotencyRecord {
  bodyHash: string;
  responseBody: unknown;
}

/** One agent run, for the run log (prompts hold places and interests only). */
export interface RunRecord {
  id: string;
  kind: "shortlist" | "schedule";
  groupId: string;
  userId: string;
  model: string;
  startedAt: string;
  seconds: number;
  modelCalls: number;
  repairRounds: number;
  toolCalls: {
    seq: number;
    name: string;
    args: unknown;
    ok: boolean;
    ms: number;
  }[];
  warning: Warning | null;
  usage: { inputTokens: number; outputTokens: number };
  modelCallUsage: ModelCallUsage[];
  messages: { role: string; content: string }[];
}

const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_RUNS = 100;
const MAX_SESSIONS_BEFORE_PRUNE = 500;

// Tests set NODE_ENV=test and use a cheap cost; the stored string carries its own cost, so a hash made
// with one cost is always checked with that same cost.
const COST = process.env.NODE_ENV === "test" ? 1024 : 16384;

function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, { N: COST }).toString("hex");
  return `${COST}:${salt.toString("hex")}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [cost, salt, hash] = stored.split(":");
  if (!cost || !salt || !hash) return false;
  const expected = Buffer.from(hash, "hex");
  const actual = scryptSync(password, Buffer.from(salt, "hex"), 32, {
    N: Number(cost),
  });
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** In-memory stand-in for the database. Replace with the real data layer later. */
export class Store {
  readonly users = new Map<string, User>();
  readonly sessions = new Map<string, { userId: string; expiresAt: number }>();
  readonly groups = new Map<string, Group>();
  readonly proposals = new Map<string, Proposal>();
  readonly plans = new Map<string, Plan>();
  readonly idempotency = new Map<string, IdempotencyRecord>();
  /** Each member's want-to-go list, by user id. */
  readonly wantToGo = new Map<string, Set<string>>();
  readonly checkIns: CheckIn[] = [];
  readonly reviews: Review[] = [];
  readonly reports: StopReport[] = [];
  readonly posts: Post[] = [];
  readonly blockedUsers = new Map<string, Set<string>>();
  readonly companionReports: CompanionReport[] = [];
  readonly runs: RunRecord[] = [];
  readonly activeAgentUsers = new Set<string>();
  private counter = 0;

  nextId(prefix: string): string {
    return `${prefix}_${++this.counter}_${randomBytes(4).toString("hex")}`;
  }

  addPlan(plan: Plan): void {
    this.plans.set(plan.id, plan);
  }

  addUser(u: {
    id: string;
    name: string;
    email: string;
    password: string;
    interests: string[];
    isAdmin?: boolean;
    isBusiness?: boolean;
  }): void {
    this.users.set(u.id, {
      id: u.id,
      name: u.name,
      email: u.email,
      passwordHash: hashPassword(u.password),
      interests: u.interests,
      isAdmin: u.isAdmin,
      isBusiness: u.isBusiness,
    });
  }

  recordRun(run: RunRecord): void {
    this.runs.push(run);
    while (this.runs.length > MAX_RUNS) {
      this.runs.shift();
    }
  }

  createSession(userId: string): string {
    const now = Date.now();
    if (this.sessions.size >= MAX_SESSIONS_BEFORE_PRUNE) {
      for (const [tok, session] of this.sessions) {
        if (session.expiresAt < now) {
          this.sessions.delete(tok);
        }
      }
    }
    const token = randomBytes(24).toString("base64url");
    this.sessions.set(token, {
      userId,
      expiresAt: now + SESSION_MS,
    });
    return token;
  }

  deleteSession(token: string): boolean {
    return this.sessions.delete(token);
  }

  userOfToken(token: string): string | undefined {
    const s = this.sessions.get(token);
    if (!s) return undefined;
    if (s.expiresAt < Date.now()) {
      this.sessions.delete(token);
      return undefined;
    }
    return s.userId;
  }
}
