# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this project is

VibeMail is a data liberation sync engine. It extracts a user's Gmail data through OAuth 2, stores it in Supabase, and exposes it through a REST API at `/api/v1`, deployed as Vercel serverless functions.

## Status

Pre-implementation. The repo holds a scaffold of empty directories, `package.json`, `tsconfig.json`, and two planning documents. There is no source code, no real test runner, and no lint or build script yet. Do not invent commands: `npm test` is still the npm placeholder that exits 1.

- `CONTRACT.md` defines endpoint shapes, typed errors, the stored `messages` data model with Gmail field sources, and acceptance criteria. Amend it in its own commit when behavior changes.
- `build_sequence.md` is the atomic build order, units 1 to 7, with one verify line per unit. Finish and verify a unit before starting the next.

## Stack

- Node 24
- TypeScript, strict mode
- Google APIs (`googleapis`)
- Supabase JS client (`@supabase/supabase-js`)
- Jest with Supertest
- Vercel (serverless functions)

## Architecture

`api/**` holds thin Vercel function entry points that parse, authenticate and shape responses. All logic lives in `src/**`.

- `src/providers/` holds the `MailProvider` interface and the Gmail implementation. Only `src/providers/gmail` may import `googleapis`.
- `src/db/` holds the repository interfaces, in-memory fakes, and Supabase implementations.
- `src/sync/` holds one delta-apply function shared by the initial sync, any catch-up sync, and the Pub/Sub webhook. The stored `historyId` only moves forward.
- `src/webhook/` and `src/cron/` hold the Pub/Sub receiver and Gmail watch renewal (watches expire after about 7 days).
- Google tokens stay encrypted in Supabase and never reach the client. Supabase is used as a plain database through the service role key, not as an auth provider.

## Two-session architecture

| Session | Branch | Owns |
|---|---|---|
| Server logic | `main` | Source (`src/`) and the API function entry points (`api/`) |
| Schema | `schema` | `migrations/` and `types/` folders |

### Sequencing rule

The schema session cannot be merged until the server logic tests pass. The server logic ships first, then the schema is reviewed and merged. Details are in section 5 of `CONTRACT.md`.

## Never do

- Never use `any` as a TypeScript type.
- Never poll the Gmail API for new messages. Use Pub/Sub push webhooks.
- Never store OAuth tokens in plain text.
- Never make Gmail API calls without the Gmail API's OAuth 2 client, which handles token refresh automatically.
- Never write to the `src/db` folder from the schema session.
- Never merge the schema session before `npm test` exits zero.
- Never hard code credentials.

## Coding conventions

- All errors use the `CONTRACT.md` error envelope shape: `{ "error": { "code", "message", "details?" } }`.
- All list endpoints use cursor-based pagination.
- `/api/v1` is the base path on all client endpoints.
- All endpoints use JWT bearer token authentication, except the OAuth callback.
- The Pub/Sub webhook endpoint lives at `/webhook/gmail`, not under `/api/v1`.

## Conflicts between these rules and CONTRACT.md

The rules above are the newer decisions. `CONTRACT.md` v1.1 has not been updated to match, so these need resolving there:

- **Auth:** the contract uses a server-side session cookie, and the callback ends with a cookie and a redirect. The rules above say JWT bearer on every endpoint except the callback. The callback therefore needs a defined way to hand the JWT to the client.
- **Webhook path:** the contract says `/api/v1/webhooks/gmail`. The rule says `/webhook/gmail`, which matches the scaffold's `api/webhook`.
- **Polling:** the contract's list endpoint runs a catch-up `history.list` call on every request. That may count as polling under the "never poll" rule. Decide whether to drop it or keep it as a fallback for missed notifications only.
- **Schema session scope:** the contract gives the schema session the Supabase repository implementations, which live in `src/db`. The rules say the schema session never writes to `src/db`. So who writes the Supabase repositories, and when?
- **Folders:** the scaffold has `src/types/` and no `migrations/`. The schema session owns a `types/` folder, so decide where it lives, since `src/` belongs to the server session.
- **Scaffold extras:** `src/providers/imap/` is not in the contract.

## Other known problems

- `.gitignore` contains `node-modules` instead of `node_modules`, so `node_modules/` currently shows as untracked.
- `tsconfig.json` sets `rootDir` to `./src` but also includes `api/**/*`, which makes `tsc` fail once `api/` has files.
- `.env` uses `GOOGLE_PUBSUB_VERIFICATION_TOKEN` and `JWT_SECRET`. The contract names different variables and an OIDC-verified webhook. The JWT secret fits the new JWT rule better than the old cookie design.
- `.env` is gitignored. Never read its values into chat or commit it.
