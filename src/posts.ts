import type { Request, Response } from "express";
import type { Dataset } from "./data.js";
import { ProblemError } from "./problem.js";
import type { Post, Store } from "./store.js";

type UserOf = (req: Request) => string;

const bad = (detail: string) =>
  new ProblemError(400, "validation-error", "Request validation failed", detail);
const notFound = () =>
  new ProblemError(404, "post-not-found", "Post not found", "No such post, or it is not visible.");

function postView(post: Post, callerId?: string) {
  return {
    id: post.id,
    authorId: post.authorId,
    kind: post.kind,
    text: post.text,
    placeId: post.placeId,
    status: post.status,
    likeCount: post.likedBy.size,
    ...(callerId ? { likedByMe: post.likedBy.has(callerId) } : {}),
    comments: post.comments,
    createdAt: post.createdAt,
  };
}

/** A post is visible to anyone once approved; before that, only its author or an admin may see it. */
function visiblePost(store: Store, post: Post, callerId: string | undefined): boolean {
  if (post.status === "visible") return true;
  if (callerId === post.authorId) return true;
  return callerId !== undefined && store.users.get(callerId)?.isAdmin === true;
}

function requireAdmin(store: Store, userId: string): void {
  if (store.users.get(userId)?.isAdmin !== true) {
    throw new ProblemError(403, "not-admin", "Admins only", "This action is for admins only.");
  }
}

function requireBusiness(store: Store, userId: string): void {
  if (store.users.get(userId)?.isBusiness !== true) {
    throw new ProblemError(
      403,
      "not-business",
      "Business accounts only",
      "Only business accounts may create promotional posts.",
    );
  }
}

export function createPostHandler(store: Store, dataset: Dataset, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const authorId = userOf(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.kind !== "moment" && body.kind !== "promo") {
      throw bad("'kind' must be 'moment' or 'promo'.");
    }
    if (body.kind === "promo") {
      requireBusiness(store, authorId);
    }
    if (typeof body.text !== "string" || body.text.length < 1 || body.text.length > 500) {
      throw bad("'text' must be 1 to 500 characters.");
    }
    if (body.placeId !== undefined) {
      if (typeof body.placeId !== "string" || !dataset.places.some((p) => p.id === body.placeId)) {
        throw bad("'placeId' does not exist.");
      }
    }
    const post: Post = {
      id: store.nextId("post"),
      authorId,
      kind: body.kind,
      text: body.text,
      placeId: body.placeId as string | undefined,
      status: body.kind === "promo" ? "pending_approval" : "visible",
      likedBy: new Set(),
      comments: [],
      createdAt: new Date().toISOString(),
    };
    store.posts.push(post);
    res.status(201).json(postView(post, authorId));
  };
}

export function listPostsHandler(store: Store, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    let callerId: string | undefined;
    try {
      callerId = userOf(req);
    } catch {
      callerId = undefined;
    }
    const posts = store.posts
      .filter((p) => p.status === "visible")
      .slice()
      .reverse()
      .map((p) => postView(p, callerId));
    res.json({ posts });
  };
}

export function getPostHandler(store: Store, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    let callerId: string | undefined;
    try {
      callerId = userOf(req);
    } catch {
      callerId = undefined;
    }
    const post = store.posts.find((p) => p.id === req.params.id);
    if (!post || !visiblePost(store, post, callerId)) throw notFound();
    res.json(postView(post, callerId));
  };
}

export function myPostsHandler(store: Store, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const callerId = userOf(req);
    const posts = store.posts
      .filter((p) => p.authorId === callerId)
      .slice()
      .reverse()
      .map((p) => postView(p, callerId));
    res.json({ posts });
  };
}

export function pendingPostsHandler(store: Store, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    requireAdmin(store, userOf(req));
    const posts = store.posts
      .filter((p) => p.status === "pending_approval")
      .map((p) => postView(p));
    res.json({ posts });
  };
}

function moderate(store: Store, userOf: UserOf, to: "visible" | "rejected") {
  return (req: Request, res: Response): void => {
    const callerId = userOf(req);
    requireAdmin(store, callerId);
    const post = store.posts.find((p) => p.id === req.params.id);
    if (!post) throw notFound();
    if (post.status !== "pending_approval") {
      throw new ProblemError(
        409,
        "post-not-pending",
        "Post is not pending",
        `This post is '${post.status}', not pending approval.`,
      );
    }
    post.status = to;
    res.json(postView(post, callerId));
  };
}
export const approvePostHandler = (store: Store, userOf: UserOf) =>
  moderate(store, userOf, "visible");
export const rejectPostHandler = (store: Store, userOf: UserOf) =>
  moderate(store, userOf, "rejected");

function setLike(store: Store, userOf: UserOf, liked: boolean) {
  return (req: Request, res: Response): void => {
    const callerId = userOf(req);
    const post = store.posts.find((p) => p.id === req.params.id);
    if (!post || post.status !== "visible") throw notFound();
    if (liked) post.likedBy.add(callerId);
    else post.likedBy.delete(callerId);
    res.json(postView(post, callerId));
  };
}
export const likePostHandler = (store: Store, userOf: UserOf) => setLike(store, userOf, true);
export const unlikePostHandler = (store: Store, userOf: UserOf) => setLike(store, userOf, false);

export function addCommentHandler(store: Store, userOf: UserOf) {
  return (req: Request, res: Response): void => {
    const authorId = userOf(req);
    const post = store.posts.find((p) => p.id === req.params.id);
    if (!post || post.status !== "visible") throw notFound();
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.text !== "string" || body.text.length < 1 || body.text.length > 300) {
      throw bad("'text' must be 1 to 300 characters.");
    }
    post.comments.push({
      id: store.nextId("comment"),
      authorId,
      text: body.text,
      at: new Date().toISOString(),
    });
    res.status(201).json(postView(post, authorId));
  };
}
