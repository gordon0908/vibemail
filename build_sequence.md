# VibeMail Engine Build Sequence

Atomic build order. Each unit is built and verified before the next begins. The verify line is the single check that confirms the unit is correct.

| # | Unit | Verify |
|---|---|---|
| 1 | Provider abstraction interface | TypeScript compiles clean, and the interface defines all required methods. |
| 2 | Gmail OAuth layer with token persistence listener | The OAuth flow completes, tokens store in Supabase, and refresh works without a token mismatch. |
| 3 | Sync and read layer | Initial sync fetches 50 messages, and the message objects match the data model in `CONTRACT.md` exactly. |
| 4 | Pub/Sub webhook receiver | The webhook receives a notification and fetches the correct delta via history ID. |
| 5 | Send layer | A message sends successfully via the Gmail API on behalf of an authenticated user. |
| 6 | Vercel API function entry points | All four endpoints respond correctly in local preview. |
| 7 | Integration tests | The full test suite passes with no skipped tests against a live Supabase instance. |
