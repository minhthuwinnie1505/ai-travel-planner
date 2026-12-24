# Contract: travel companions (PA#5 scope item 10, F10)

Status: **v1**. Tests in `test/companions.test.ts`.

Allows members to **opt in** to finding travel companions with overlapping interests and places,
scored by the AI model (or a deterministic fallback when no model is configured or the model fails),
plus mutual **block** and **report** moderation.

**Privacy (R5):** names and email addresses are **never** sent to the model. Only anonymous user
ids, interests, and place ids (want-to-go and check-in history) leave the backend.

## Endpoints

| Endpoint                           | Who       | Result                                                                                                                                                                                            |
| ---------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PUT /me/companion-opt-in`         | signed in | `{optIn: boolean}` → `200 {optIn}`. Default is `false`. Bad body: `400 validation-error`.                                                                                                         |
| `GET /companions`                  | signed in | `200 {optIn, matches: [...]}`. Returns only other accounts with `companionOptIn === true`, excluding any pair with a block in either direction. Sorted by `matchScore` descending, then `userId`. |
| `POST /companions/:userId/block`   | signed in | Idempotent block of `:userId`. `200 {userId, blocked: true}`. Self: `400 validation-error`. Unknown user: `404 user-not-found`.                                                                   |
| `DELETE /companions/:userId/block` | signed in | Idempotent unblock of `:userId`. `200 {userId, blocked: false}`. Self: `400 validation-error`. Unknown user: `404 user-not-found`.                                                                |
| `POST /companions/:userId/report`  | signed in | `{reason}` (trimmed, 1–300 chars) → `201 {id, reporterId, targetUserId, reason, createdAt}`. Self or bad reason: `400 validation-error`. Unknown user: `404 user-not-found`.                      |
| `GET /companions/reports`          | admin     | `200 {reports: [...]}` newest first. Non-admin: `403 not-admin`.                                                                                                                                  |

## Match object

```json
{
  "userId": "u2",
  "interests": ["cafe", "museum"],
  "sharedInterests": ["cafe"],
  "sharedPlaces": ["p001"],
  "matchScore": 72,
  "reason": "Both enjoy cafe and plan to visit p001.",
  "scoredBy": "model"
}
```

- `matchScore` is an integer from `0` to `100`.
- `scoredBy` is `"model"` when a valid JSON response (`{ "score": 0..100, "reason": "..." }`) came
  from `deps.model`, or `"fallback"` when `deps.model` is `null`, errors, times out, or returns an
  invalid shape.
- Blocking is mutual for matching: if A blocks B, neither A nor B appears in the other's
  `GET /companions` list.
- Companion data is never added to `POST /groups/:id/proposals` or the schedule validator.
