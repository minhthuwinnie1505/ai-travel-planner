# Contract: posts (moments, promotional, likes, comments)

Status: **v1**. Tests in `test/posts.test.ts`. PA#5 scope item 9.

Two kinds of post, told apart only by moderation, not by shape:

- **`moment`**: visible to everyone the moment it is created.
- **`promo`** (promotional): held as `pending_approval` until an admin approves it; invisible to
  everyone but its author and admins until then.

An admin is a seeded user id listed in `SEED_ADMIN_IDS` (`src/config.ts`); a business account is a
seeded user id listed in `SEED_BUSINESS_IDS`. There is no in-app way to grant either role, matching
this project's existing "identity comes from the session, never from a client value" rule
(`CLAUDE.md`) — roles are who the deployment's operator configured, not who a caller claims to be.

## Endpoints

| Endpoint                    | Who                                | Result                                                                                                                                                                                                                                         |
| --------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /posts`               | signed in (`business` for `promo`) | `{kind:"moment"\|"promo", text, placeId?}` → `201` post. `kind` must be one of the two, `text` 1–500 chars, `placeId` (if given) must exist. `kind:"promo"` from a non-business account: `403 not-business`. `400 validation-error` otherwise. |
| `GET /posts`                | anyone                             | `200 {posts:[...]}`: every `visible` post, newest first.                                                                                                                                                                                       |
| `GET /posts/{id}`           | anyone, author, admin              | A `visible` post: `200` for anyone. A `pending_approval`/`rejected` post: `200` for its author or an admin, `404 post-not-found` for anyone else. Unknown id: `404`.                                                                           |
| `GET /me/posts`             | signed in                          | `200 {posts:[...]}`: the caller's own posts, any status, newest first.                                                                                                                                                                         |
| `GET /posts/pending`        | admin                              | `200 {posts:[...]}`: every `pending_approval` post (the moderation queue). `403 not-admin` otherwise.                                                                                                                                          |
| `POST /posts/{id}/approve`  | admin                              | `pending_approval` → `visible`. `200` post. Not pending: `409 post-not-pending`. `403 not-admin` otherwise.                                                                                                                                    |
| `POST /posts/{id}/reject`   | admin                              | `pending_approval` → `rejected`. `200` post. Not pending: `409 post-not-pending`. `403 not-admin` otherwise.                                                                                                                                   |
| `POST /posts/{id}/like`     | signed in                          | Idempotent: caller's id added to the post's likers. `200` post. Post not `visible`: `404`.                                                                                                                                                     |
| `POST /posts/{id}/unlike`   | signed in                          | Idempotent: caller's id removed. `200` post. Post not `visible`: `404`.                                                                                                                                                                        |
| `POST /posts/{id}/comments` | signed in                          | `{text}`, 1–300 chars. Post not `visible`: `404`. `201` post (with the new comment appended).                                                                                                                                                  |

## Post object

```json
{
  "id": "post1",
  "authorId": "linh",
  "kind": "moment",
  "text": "Buổi chiều ở Bảo tàng Mỹ thuật thật tuyệt!",
  "placeId": "p003",
  "status": "visible",
  "likeCount": 2,
  "likedByMe": false,
  "comments": [
    { "id": "c1", "authorId": "an", "text": "Đẹp quá!", "at": "2026-12-24T03:00:00.000Z" }
  ],
  "createdAt": "2026-12-24T02:00:00.000Z"
}
```

`likedByMe` is omitted (not `false`) when the caller is not signed in, so `GET /posts` stays usable
without a session. The full list of likers' ids is never returned — only the count and whether the
caller is one of them — for the same reason a name or email never reaches a model (`CLAUDE.md`): a
"who liked this" list is not needed for the feature and is the kind of detail best not handed out by
default.

## What never happens here

A `promo` post is never shown to a non-author, non-admin before `approve` — there is no way to opt out
of moderation by naming the post `moment`-shaped content that is actually promotional, because the
kind the author picked is what decides the moderation path; staff reviewing `GET /posts/pending` are
the check on that, not this service.
