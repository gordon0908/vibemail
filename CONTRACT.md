# VibeMail Engine Contract

Status: v1.1, draft for sign-off (aligned with `build_sequence.md`)
Stack: TypeScript, Vercel API Functions (Node runtime), Supabase (Postgres), Gmail API with Pub/Sub push
Scope: Gmail-backed mail engine with four core endpoints, plus a Pub/Sub webhook receiver and supporting routes. This document is the source of truth. If code and contract disagree, the contract wins until it is amended in a separate commit.
Build order: units 1 to 7 in `build_sequence.md`. Section 5 maps those units onto the two sessions.

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1` for all JSON endpoints. The OAuth callback is under `/auth`. |
| Format | JSON in and out, `Content-Type: application/json`, camelCase keys. |
| Auth | Server-side session cookie `vibemail_sid`: `HttpOnly`, `Secure`, `SameSite=Lax`, path `/`. Google tokens never reach the client. |
| CSRF | Mutating endpoints (`POST`) reject requests whose `Origin` header is not in `ALLOWED_ORIGINS` with `FORBIDDEN_ORIGIN` (403). |
| Time | All timestamps in responses are ISO 8601 UTC strings. |
| Success body | The resource object directly, no `success` wrapper. |
| Error body | `{ "error": { "code": ErrorCode, "message": string, "details"?: object } }` |
| Error codes | String literals, defined in the shared `ErrorCode` union. A code's HTTP status is fixed (table in 3.5). |
| OAuth scope | `https://www.googleapis.com/auth/gmail.modify` only. |

```ts
type ErrorCode =
  | "VALIDATION_FAILED"
  | "UNAUTHENTICATED"
  | "FORBIDDEN_ORIGIN"
  | "NOT_FOUND"
  | "OAUTH_STATE_MISMATCH"
  | "OAUTH_ACCESS_DENIED"
  | "OAUTH_EXCHANGE_FAILED"
  | "GMAIL_TOKEN_REVOKED"
  | "GMAIL_INSUFFICIENT_SCOPE"
  | "GMAIL_RATE_LIMITED"
  | "GMAIL_UPSTREAM_ERROR"
  | "INTERNAL";

interface ApiError {
  error: { code: ErrorCode; message: string; details?: Record<string, unknown> };
}
```

Supporting routes, not among the four core endpoints:
- `GET /auth/google` mints the OAuth `state`, stores it in a short-lived signed cookie, and redirects to Google. Required for the callback to work.
- `POST /api/v1/webhooks/gmail` receives Pub/Sub push notifications (section 3.7).
- `GET /api/cron/renew-watch` renews Gmail watches before they expire (section 3.7).

### 1.1 Provider abstraction

All Gmail access goes through a `MailProvider` interface (build unit 1). Routes, sync, and the webhook depend on the interface, never on the Gmail SDK directly. It sits beside the `MessageRepository` and `UserRepository` storage interfaces and does not replace them.

```ts
interface MailProvider {
  // OAuth
  buildAuthUrl(state: string): string;
  exchangeCode(code: string): Promise<ProviderTokens & { profile: ProviderProfile }>;
  refreshAccessToken(refreshToken: string): Promise<ProviderTokens>;
  // Read and sync
  listInboxMessageIds(opts: { limit: number; pageToken?: string }): Promise<{ ids: string[]; nextPageToken?: string }>;
  getMessage(id: string): Promise<GmailMessage>;                  // format=full
  listHistory(startHistoryId: string): Promise<HistoryDelta>;     // added, deleted, label changes, latest historyId
  // Write
  sendMessage(raw: string, threadId?: string): Promise<{ id: string; threadId: string }>;
  markRead(id: string): Promise<void>;                            // removes UNREAD
  // Push
  watchInbox(): Promise<{ historyId: string; expiration: string }>;
}
```

`ProviderTokens`, `ProviderProfile`, `GmailMessage`, and `HistoryDelta` are defined in the same module. Provider errors are mapped to the `ErrorCode` union inside the provider implementation.

---

## 2. Acceptance criteria

The project is complete when every item below is true. Each item is checkable by a command, a test name, or a recorded manual run.

### Endpoints
- **AC-1** `GET /auth/google/callback` meets section 3.1, including every listed error case, each covered by at least one test.
- **AC-2** `GET /api/v1/messages` meets section 3.2, including cursor stability across pages and the `unread` filter.
- **AC-3** `POST /api/v1/messages/send` meets section 3.3, including reply-in-thread.
- **AC-4** `POST /api/v1/messages/:id/read` meets section 3.4, including idempotency.
- **AC-5** Every error response matches the `ApiError` shape and the status mapping in 3.5. No endpoint returns an unlisted code.
- **AC-5a** `POST /api/v1/webhooks/gmail` meets section 3.7: a valid notification fetches the correct delta via history ID, and an invalid caller is rejected.
- **AC-5b** `MailProvider` (section 1.1) compiles clean and defines every listed method. No route or sync code imports the Gmail SDK directly.
- **AC-5c** All four core endpoints respond correctly under local Vercel preview (`vercel dev`).

### Data
- **AC-6** The `messages` table matches section 4 exactly: names, types, nullability, constraints.
- **AC-7** A Gmail `users.messages.get` (`format=full`) fixture maps to a stored row with every field populated per the "Gmail source" column, verified by a mapper unit test.
- **AC-8** Re-syncing the same Gmail message is an upsert on `(user_id, gmail_id)` and never creates a duplicate.

### Quality
- **AC-9** All tests pass. Overall coverage is at least 80% lines and branches. Gmail is mocked in unit and route tests.
- **AC-9a** The full test suite passes with no skipped tests (`.skip`, `.todo`, conditional skips) against a live Supabase instance (build unit 7).
- **AC-10** The shared repository contract test suite passes against both the in-memory fake and the Supabase implementation.
- **AC-11** `tsc --noEmit` and the linter report zero errors.

### Security
- **AC-12** Google refresh and access tokens are encrypted at rest in Supabase (AES-256-GCM, key from env). No secret appears in the repo or in logs. Token refresh persists the new access token and expiry without a mismatch, so a stale token is never reused.
- **AC-13** The OAuth `state` is verified on callback. A missing or mismatched value returns `OAUTH_STATE_MISMATCH`.
- **AC-14** Every `/api/v1` route returns `UNAUTHENTICATED` without a valid session. A user can never read or modify another user's message (tested).
- **AC-15** Server startup fails fast if any required env var is missing.

### Database
- **AC-16** The Supabase migration applies and reverts cleanly (up, down, up) on a fresh Supabase database. Row Level Security is enabled on every table, with no policy granting the `anon` role access.

### Manual verification
- **AC-17** One recorded end-to-end run against a real Gmail account: sign in via OAuth, list inbox, send a new message, send a reply in an existing thread, mark a message as read, and confirm the change in the Gmail web UI. Evidence (notes or screenshots) is saved in `docs/e2e-run.md`.

### Process
- **AC-18** The build followed the sequencing rule in section 5. The PR history shows the Session A merge before the Session B schema review.

---

## 3. Endpoint contracts

### 3.1 OAuth callback

`GET /auth/google/callback?code=<string>&state=<string>`

Auth: none (this endpoint creates the session).

**Request**

| Query param | Type | Required | Notes |
|---|---|---|---|
| `code` | string | yes unless `error` present | Authorization code from Google |
| `state` | string | yes | Must equal the value in the signed state cookie |
| `error` | string | no | Set by Google when the user denies access, for example `access_denied` |

**Behavior**
1. If `error` is present, fail with `OAUTH_ACCESS_DENIED`.
2. Verify `state` against the state cookie, then clear the cookie. Mismatch or absence fails with `OAUTH_STATE_MISMATCH`.
3. Exchange `code` for tokens at Google. A refresh token must be present, so the start route requests `access_type=offline&prompt=consent`.
4. Upsert the user by Google `sub`. Store tokens encrypted.
5. Run the initial sync: fetch the `INITIAL_SYNC_LIMIT` (default 50) most recent INBOX messages and upsert them, then record the current `historyId` on the user.
6. Register the Gmail watch with `watchInbox()` and store its `expiration` on the user. A watch failure is logged and does not fail sign-in. The next cron renewal retries it.
7. Create the session, set `vibemail_sid`, respond.

**Success response**
- `302 Found`, `Location: <FRONTEND_URL>/` (env-configured), `Set-Cookie: vibemail_sid=...`, empty body.

**Error cases** (JSON `ApiError`, no redirect)

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | `code` or `state` missing and no `error` param |
| `OAUTH_ACCESS_DENIED` | 400 | User declined consent |
| `OAUTH_STATE_MISMATCH` | 400 | State missing, expired, or not equal |
| `OAUTH_EXCHANGE_FAILED` | 502 | Google rejected the code, or returned no refresh token |
| `GMAIL_INSUFFICIENT_SCOPE` | 403 | Granted scopes do not include `gmail.modify` |
| `GMAIL_UPSTREAM_ERROR` | 502 | Initial sync call to Gmail failed |
| `INTERNAL` | 500 | Unexpected failure |

If the initial sync fails after tokens are stored, the endpoint returns `GMAIL_UPSTREAM_ERROR` and does not set the session. Signing in again retries.

---

### 3.2 Message list

`GET /api/v1/messages?limit=<int>&cursor=<string>&unread=<bool>`

Auth: session cookie required.

**Request**

| Query param | Type | Default | Constraints |
|---|---|---|---|
| `limit` | integer | 25 | 1 to 100 |
| `cursor` | string | none | Opaque, from a previous `nextCursor` |
| `unread` | boolean | `false` | When `true`, only messages with `isUnread = true` |

Scope is INBOX only (`labelIds` contains `INBOX`). Order is newest first by `internalDate`, then `id`.

**Behavior**
1. Catch-up sync before reading: the webhook (3.7) keeps storage current in normal operation, and this step covers missed or delayed notifications. Call `listHistory` from the user's stored `historyId`, apply added, deleted, and label changes, and advance `historyId`. If Gmail answers 404 (history expired), fall back to re-listing the latest `INITIAL_SYNC_LIMIT` INBOX messages. Both paths use the same delta-apply function.
2. Read the page from Postgres.

If the sync step fails but stored data exists, the endpoint returns an error rather than silently serving stale data.

**Success response** `200`

```ts
interface ListMessagesResponse {
  messages: Message[];          // shape in 3.6
  nextCursor: string | null;    // null when no more pages
}
```

**Error cases**

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | `limit` out of range, `unread` not boolean, `cursor` malformed |
| `UNAUTHENTICATED` | 401 | No or expired session |
| `GMAIL_TOKEN_REVOKED` | 401 | Google reports `invalid_grant`. The session is destroyed. |
| `GMAIL_RATE_LIMITED` | 429 | Gmail 429 or `rateLimitExceeded`. Includes `Retry-After` when Gmail supplies it. |
| `GMAIL_UPSTREAM_ERROR` | 502 | Gmail 5xx or network failure |
| `INTERNAL` | 500 | Unexpected failure |

---

### 3.3 Message send

`POST /api/v1/messages/send`

Auth: session cookie required. Origin check applies.

**Request body**

```ts
interface SendMessageRequest {
  to: string[];            // 1 to 50 valid RFC 5322 addresses
  cc?: string[];           // 0 to 50
  bcc?: string[];          // 0 to 50
  subject: string;         // 0 to 998 chars, no CR/LF
  text: string;            // plain text body, 1 byte to 1 MB
  threadId?: string;       // Gmail thread to reply into
  inReplyTo?: string;      // RFC Message-ID of the message being replied to
}
```

`threadId` and `inReplyTo` must be supplied together or not at all. Attachments and HTML bodies are out of scope for v1.

**Behavior**
1. Validate the body. Reject header injection (CR/LF in any address or the subject).
2. Build an RFC 2822 message, UTF-8 with RFC 2047 encoded subject. When replying, set `In-Reply-To` and `References` to `inReplyTo`.
3. Call Gmail `users.messages.send` with `{ raw: <base64url>, threadId? }`.
4. Fetch the sent message with `users.messages.get` (`format=full`), upsert it, return it.

**Success response** `201 Created`

```ts
interface SendMessageResponse {
  message: Message;   // shape in 3.6, the stored sent message
}
```

**Error cases**

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Bad addresses, empty `to`, oversized body, CR/LF injection, only one of `threadId`/`inReplyTo` supplied |
| `UNAUTHENTICATED` | 401 | No or expired session |
| `FORBIDDEN_ORIGIN` | 403 | Origin not allowed |
| `GMAIL_TOKEN_REVOKED` | 401 | `invalid_grant` |
| `GMAIL_INSUFFICIENT_SCOPE` | 403 | Gmail 403 `insufficientPermissions` |
| `NOT_FOUND` | 404 | Gmail says `threadId` does not exist |
| `GMAIL_RATE_LIMITED` | 429 | Gmail rate or sending quota exceeded |
| `GMAIL_UPSTREAM_ERROR` | 502 | Gmail 5xx or network failure |
| `INTERNAL` | 500 | Unexpected failure |

No idempotency key in v1. A client retrying after a timeout can send a duplicate.

---

### 3.4 Mark as read

`POST /api/v1/messages/:id/read`

Auth: session cookie required. Origin check applies.

**Request**
- Path param `id`: the VibeMail `id` (UUID) of a stored message. No body.

**Behavior**
1. Look up the message by `id` scoped to the session user. Absent or owned by another user returns `NOT_FOUND`.
2. Gmail first: call `users.messages.modify` with `removeLabelIds: ["UNREAD"]`. This is idempotent in Gmail, so the call is made every time.
3. Only after Gmail succeeds, update the stored row: remove `UNREAD` from `label_ids`, set `is_unread = false`.
4. Return the updated message.

If Gmail fails, the stored row is left unchanged.

**Success response** `200`

```ts
interface MarkReadResponse {
  message: Message;   // shape in 3.6, isUnread is false
}
```

**Error cases**

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | `id` is not a UUID |
| `UNAUTHENTICATED` | 401 | No or expired session |
| `FORBIDDEN_ORIGIN` | 403 | Origin not allowed |
| `NOT_FOUND` | 404 | No such message for this user, or Gmail returns 404 (message deleted remotely, stored row is also removed) |
| `GMAIL_TOKEN_REVOKED` | 401 | `invalid_grant` |
| `GMAIL_RATE_LIMITED` | 429 | Gmail 429 |
| `GMAIL_UPSTREAM_ERROR` | 502 | Gmail 5xx or network failure |
| `INTERNAL` | 500 | Unexpected failure |

---

### 3.5 Error code to HTTP status

| Code | HTTP |
|---|---|
| `VALIDATION_FAILED` | 400 |
| `OAUTH_STATE_MISMATCH` | 400 |
| `OAUTH_ACCESS_DENIED` | 400 |
| `UNAUTHENTICATED` | 401 |
| `GMAIL_TOKEN_REVOKED` | 401 |
| `FORBIDDEN_ORIGIN` | 403 |
| `GMAIL_INSUFFICIENT_SCOPE` | 403 |
| `NOT_FOUND` | 404 |
| `GMAIL_RATE_LIMITED` | 429 |
| `INTERNAL` | 500 |
| `OAUTH_EXCHANGE_FAILED` | 502 |
| `GMAIL_UPSTREAM_ERROR` | 502 |

### 3.6 Message response object

The API `Message` is the stored message (section 4) with these changes: `userId`, `historyId`, `createdAt`, `updatedAt` and `syncedAt` are omitted, address fields are renamed (`fromAddress` becomes `from`, `toAddresses` becomes `to`, `ccAddresses` becomes `cc`), and `internalDate` and `headerDate` are ISO strings.

```ts
interface Message {
  id: string;                 // VibeMail UUID
  gmailId: string;
  threadId: string;
  labelIds: string[];
  isUnread: boolean;
  internalDate: string;       // ISO 8601
  snippet: string;
  sizeEstimate: number;
  from: string | null;
  to: string[];
  cc: string[];
  subject: string | null;
  headerDate: string | null;  // ISO 8601
  rfcMessageId: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  attachments: AttachmentMeta[];
}

interface AttachmentMeta {
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;               // bytes
}
```

### 3.7 Pub/Sub webhook receiver and watch renewal

`POST /api/v1/webhooks/gmail`

Auth: not a session. The caller is Google Pub/Sub, authenticated by the OIDC token it attaches as `Authorization: Bearer <jwt>`. The JWT's signature, `aud` (equal to `PUBSUB_AUDIENCE`), and `email` (equal to `PUBSUB_SERVICE_ACCOUNT`) are all verified.

**Request body** (Pub/Sub push envelope)

```ts
interface PubSubPush {
  message: {
    data: string;          // base64 of JSON { emailAddress: string; historyId: string|number }
    messageId: string;
    publishTime: string;
  };
  subscription: string;
}
```

**Behavior**
1. Verify the bearer token. Failure returns `UNAUTHENTICATED`.
2. Decode `message.data`. Look up the user by `emailAddress`. An unknown user is acknowledged with `204` so Pub/Sub stops retrying.
3. Call `listHistory(user.historyId)`. Fetch each added message with `getMessage`, upsert it, apply label changes and deletions, using the same delta-apply function as the list catch-up.
4. Set the user's `historyId` to the highest value seen (stored, delta, notification). Never move it backwards. Duplicate and out-of-order notifications therefore apply cleanly.
5. If `listHistory` answers 404 (history expired), run the fallback re-list described in 3.2.

**Success response**: `204 No Content`.

**Error cases**

| Code | HTTP | When |
|---|---|---|
| `VALIDATION_FAILED` | 400 | Envelope or `data` is malformed |
| `UNAUTHENTICATED` | 401 | Missing or invalid Pub/Sub token |
| `GMAIL_TOKEN_REVOKED` | 401 | `invalid_grant` for that user. The user's stored tokens are marked invalid. |
| `GMAIL_RATE_LIMITED` | 429 | Gmail 429. Pub/Sub retries with backoff. |
| `GMAIL_UPSTREAM_ERROR` | 502 | Gmail 5xx or network failure. Pub/Sub retries. |
| `INTERNAL` | 500 | Unexpected failure. Pub/Sub retries. |

**Watch renewal**: Gmail watches expire after about 7 days. `GET /api/cron/renew-watch` runs daily as a Vercel Cron job, requires `Authorization: Bearer <CRON_SECRET>`, and calls `watchInbox()` for every user whose watch expires within 48 hours. It is built as part of build unit 4.

---

## 4. Stored message data model

Table `messages` in Supabase Postgres. Gmail source paths refer to the response of `users.messages.get` with `format=full`. Column names are snake_case in Postgres and camelCase in the API.

| Column | Type | Null | Gmail source | Notes |
|---|---|---|---|---|
| `id` | `uuid` PK | no | none (generated) | `gen_random_uuid()` |
| `user_id` | `uuid` FK to `users.id`, `ON DELETE CASCADE` | no | none (session user) | Ownership scope |
| `gmail_id` | `text` | no | `id` | Gmail message ID |
| `thread_id` | `text` | no | `threadId` | |
| `history_id` | `text` | no | `historyId` | Gmail returns a string of digits. Kept as text. |
| `internal_date` | `timestamptz` | no | `internalDate` | Gmail returns epoch milliseconds as a string. Parse to int, then `to_timestamp(ms/1000)`. |
| `label_ids` | `text[]` | no | `labelIds` | Default `{}`. Gmail omits the field when empty. |
| `is_unread` | `boolean` | no | derived from `labelIds` | `true` when `labelIds` contains `UNREAD`. Kept in sync on every write. |
| `snippet` | `text` | no | `snippet` | HTML-entity encoded by Gmail, stored as received. Default `''`. |
| `size_estimate` | `integer` | no | `sizeEstimate` | Bytes |
| `from_address` | `text` | yes | `payload.headers[name="From"].value` | Raw header value, for example `Ada <ada@x.com>` |
| `to_addresses` | `text[]` | no | `payload.headers[name="To"].value` | Split on top-level commas, default `{}` |
| `cc_addresses` | `text[]` | no | `payload.headers[name="Cc"].value` | Same parsing, default `{}` |
| `subject` | `text` | yes | `payload.headers[name="Subject"].value` | Decoded if RFC 2047 encoded |
| `header_date` | `timestamptz` | yes | `payload.headers[name="Date"].value` | Null when absent or unparseable |
| `rfc_message_id` | `text` | yes | `payload.headers[name="Message-ID"].value` | Header name match is case-insensitive. Used for `inReplyTo`. |
| `body_text` | `text` | yes | `payload.body.data` or first `payload.parts[]` (recursive) with `mimeType="text/plain"`, `.body.data` | Base64url decoded, UTF-8. Null when no such part. |
| `body_html` | `text` | yes | same walk for `mimeType="text/html"` | Base64url decoded, UTF-8. Stored raw, sanitized by the consumer before display. |
| `attachments` | `jsonb` | no | every part with non-empty `filename` and `body.attachmentId` | Array of `{ attachmentId, filename, mimeType, size }` from `parts[].body.attachmentId`, `parts[].filename`, `parts[].mimeType`, `parts[].body.size`. Default `[]`. No bytes stored. |
| `created_at` | `timestamptz` | no | none | Default `now()` |
| `updated_at` | `timestamptz` | no | none | Set on every upsert |
| `synced_at` | `timestamptz` | no | none | When this row last matched Gmail |

**Constraints and indexes**
- `UNIQUE (user_id, gmail_id)`, the upsert target (AC-8).
- Index `(user_id, internal_date DESC, id DESC)` for the list query.
- Partial index `(user_id, internal_date DESC) WHERE is_unread` for the unread filter.
- Index `(user_id, thread_id)`.
- Check: `is_unread = ('UNREAD' = ANY(label_ids))`.

**Related records** (not specified field by field here, needed by the contract): `users` holds Google `sub`, email, encrypted access and refresh tokens, token expiry, `history_id`, `watch_expiration`, and a `tokens_invalid` flag. `sessions` holds an opaque session ID hash, `user_id`, and expiry. These are our own tables in Supabase, not Supabase Auth users. The server accesses them with the service role key, and Row Level Security stays on with no public policies.

**Cursor encoding**: `base64url(JSON.stringify({ d: internalDateMs, i: id }))`. Clients must treat it as opaque.

---

## 5. Two-session build sequencing rule

The build is split across two sessions with a hard order, and `build_sequence.md` units 1 to 7 are mapped onto them.

| Session | Owns | Must not touch |
|---|---|---|
| **A: Server logic** | Build units 1 to 6: `MailProvider`, OAuth, sync and read, webhook, send, mark-as-read, Vercel function entry points, the `MessageRepository` and `UserRepository` interfaces, in-memory fakes, and all route and unit tests | Any SQL migration or Supabase repository implementation |
| **B: Schema** | The Supabase migration for section 4 (plus `users` and `sessions`), the Supabase repository implementations, running the shared repository tests against them | Route, mapper, provider, or contract changes |

Build unit 7 (integration tests against live Supabase) runs after both sessions have merged. It belongs to neither session alone.

**The rule: server logic ships and tests pass before schema is reviewed or merged.**

1. Session A completes first. "Ships" means merged to `main` with CI green (AC-9, AC-11) against mocked Gmail and the in-memory repositories.
2. Session B's migration is not opened for review, reviewed, or merged until step 1 is true. Session B may draft locally, but nothing goes to review early.
3. Session A defines the repository interfaces and a shared, implementation-agnostic repository test suite. Session B must pass that same suite unchanged against Supabase (AC-10).
4. If Session B finds the data model needs a change, it stops and raises a contract amendment. The contract is amended first, then Session A's code and tests are updated, then B continues. Section 4 is never changed unilaterally by B.
5. After B merges, wire the Supabase repositories in as the default, then run unit 7, AC-16 and AC-17.

**How the unit verify lines apply under this rule.** Units 2 and 3 verify against Supabase ("tokens store in Supabase", "message objects match the data model"). Under the rule, Session A verifies them against the in-memory repositories, with the same assertions. The Supabase-backed confirmation of those two verify lines happens in unit 7 after Session B merges. A unit is complete for Session A when its in-memory verify passes, and fully confirmed only after unit 7.

---

## 6. Out of scope for v1

- Fetching a single message (`GET /messages/:id`). The list endpoint returns full messages, including bodies.
- Labels other than INBOX, search, drafts, trash, attachment download, HTML or attachment sending.
- Batch mark-as-read, mark-as-unread, send idempotency keys.
- Background sync workers beyond the webhook and the daily watch renewal.
- Multi-device session management and logout (not one of the four endpoints).

## 7. Environment variables

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `FRONTEND_URL`, `ALLOWED_ORIGINS`, `GMAIL_PUBSUB_TOPIC`, `PUBSUB_AUDIENCE`, `PUBSUB_SERVICE_ACCOUNT`, `CRON_SECRET`, `INITIAL_SYNC_LIMIT` (optional, default 50).
