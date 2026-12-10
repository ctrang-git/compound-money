# PLAID_PLAN.md

## Goal

Package my existing Compound Money app (budgeting, spending, net worth, investments, goals, trips) so anyone can deploy their own private copy, paste in their own Plaid API keys, and use it on their phone, with little technical experience. (workflow_id: wf_a8e54180824a0ec2)

## Scope

- Products:
  - **transactions** in `products`: spending, budgets, transfers, daily cash and card balances (SELECT-001, SELECT-005).
  - **investments** in `additional_consented_products`: holdings for the Investments tab and net worth; billed on first `/investments/holdings/get`, called only for logins that have investment accounts (INV-015, LIAB-007, CONV-002).
  - **liabilities** in `additional_consented_products`: card APRs, minimum payments, due dates, student loans and mortgages; `/liabilities/get` called only for logins with a card or loan (LIAB-007, LIAB-008).
- Rejected: **balance** (real-time, billed per call, 30/hr cap; cached balances from `/accounts/get` are enough, BAL-001/002). **recurring_transactions** named as the add-later candidate for a bills/subscriptions view (TXN-016), not included. **Auth/transfer/identity** never requested: the app is read-only.
- Changed from Compound: investments moved from `required_if_supported_products` to `additional_consented_products` (no forced grant at OAuth banks, no billing until used), and liabilities added. `/transactions/refresh` (a paid add-on, GUIDE-016) is no longer called, since a new user's Plaid team may not be entitled to it.
- Platform: mobile-first web PWA (React/TypeScript, Vite) with one Node function on Vercel (Build Output API) and Postgres (Neon via the Deploy button; PGlite locally). Link via the CDN script (WEB-010).
- Environment: sandbox until acceptance passes. Each deployment's environment follows its keys: detected once per key pair (a Sandbox secret only works on sandbox.plaid.com), remembered, and overridable with `PLAID_ENV` (GUIDE-004, WEB-005).
- Geography: US only (`country_codes: ['US']`).

## Human tasks

Each person who deploys does the first group in their own Plaid Dashboard; README.md (Steps 1 and 6) walks them through it.

| Task | Why it matters | Where | State |
|------|----------------|-------|-------|
| Create a Plaid account and copy client_id + Sandbox secret into Vercel | No keys, no Link | https://dashboard.plaid.com/developers/keys | needs_human (each deployer) |
| Request Production access; complete company profile and security questionnaire | Real banks need Production; Chase and other OAuth banks are absent from Link without the profile and questionnaire (OAUTH-008, TASK-006, TASK-009) | https://dashboard.plaid.com | needs_human (each deployer), cannot_verify through tools |
| Confirm Transactions, Investments, Liabilities are enabled in Production | A product missing from production returns INVALID_PRODUCT (TASK-007) | https://dashboard.plaid.com/settings/team/products | needs_human (each deployer) |
| Add `https://<their-app>/money/oauth` to Allowed redirect URIs | OAuth banks in mobile browsers and the home-screen app need it (OAUTH-001, CONV-004). The app falls back to no redirect and shows the exact URI when it's missing | https://dashboard.plaid.com/developers/api | needs_human (each deployer) |
| Webhooks | Item and product webhooks go in each link token's `webhook` field (WEBHOOK-002), so no Dashboard webhook is needed | — | not_applicable (TASK-003) |
| Maintainer's test client: Production has transactions, investments, liabilities for US | Lets the maintainer test Production | dashboard_get_state 12/10/2026 | verified |
| Maintainer's client: add the redirect URI of the test deployment once it exists | Phone OAuth for that copy | https://dashboard.plaid.com/developers/api | needs_human |
| Put Sandbox keys in `.env` for local testing (`plaid keys write --env sandbox --gitignore`) | Local end-to-end run against real Sandbox | Plaid CLI (TASK-010) | needs_human |

## Implementation checklist

- [x] `/link/token/create`: transactions + consented investments/liabilities, 730 days, redirect_uri and webhook on every call incl. update mode, update mode with `account_selection_enabled` (shared/plaid.ts `linkTokenBody`; LIAB-007, TXN-009, OAUTH-005, ITEM-003)
- [x] Redirect URI not allowlisted → retry without it and tell the owner the URI to add (server/router.ts)
- [x] Link pre-initialized on screen load, opened on tap (CONV-003, WEB-001); OAuth return page resumes with the same token + receivedRedirectUri (OAUTH-003/004, WEB-004)
- [x] onEvent/onExit forwarded to `/api/plaid/link-event` with link_session_id; onExit distinguishes abandonment from errors (CONV-014/015, WEB-003, WEB-007)
- [x] `/item/public_token/exchange` immediately; access_token AES-GCM encrypted with a key derived from APP_SECRET, never returned or logged (GUIDE-002, GUIDE-006, GUIDE-013/015, DATA-001)
- [x] Duplicate institution refused before exchange (ITEM-001, ITEM-011)
- [x] `/accounts/get` as the account list (TXN-012); `/transactions/sync` with count 500, buffered pages, restart from the starting cursor on mutation, cursor saved after rows (TXN-001/002/007/011, DATA-007)
- [x] added/modified upsert, removed tombstoned, pending→posted carries the owner's edits via pending_transaction_id (TXN-004)
- [x] PFC v2 pinned via `options.personal_finance_category_version` (TXN-006); default categories map PFC primaries/detailed to the owner's categories; unknown → Needs review
- [x] First sync right after exchange (TXN-003); webhooks drive later syncs: SYNC_UPDATES_AVAILABLE, HOLDINGS/INVESTMENTS_TRANSACTIONS/LIABILITIES DEFAULT_UPDATE (WEBHOOK-005, INV-006, LIAB-004)
- [x] Webhook verification: ES256 only, key by kid from `/webhook_verification_key/get`, 5-minute max age, SHA-256 of raw body, constant-time compare; 401 on failure, 5xx on transient errors (WEBHOOK-003/004/007)
- [x] ITEM webhooks: ERROR, PENDING_DISCONNECT/EXPIRATION (reconnect prompt), LOGIN_REPAIRED, USER_PERMISSION_REVOKED, NEW_ACCOUNTS_AVAILABLE (WEBHOOK-006, OAUTH-009)
- [x] Daily cron reconcile for missed webhooks, only logins not synced in 20 h (WEBHOOK-007); no polling loops (PITFALL-005)
- [x] Retries with capped exponential backoff + jitter for INSTITUTION_DOWN/NOT_RESPONDING, PRODUCT_NOT_READY, RATE_LIMIT_EXCEEDED; never for user-action errors (ITEM-004, ITEM-013); logins synced one at a time (ITEM-013, ITEM-014)
- [x] Errors branch on error_code; display_message shown when present; request_id logged and shown (ITEM-002, DATA-006)
- [x] Disconnect calls `/item/remove` before deleting (ITEM-005)
- [x] Institution name/logo/colour from `/institutions/get_by_id` with optional metadata, refreshed every 30 days (GUIDE-017)
- [x] Holdings joined to securities in the same response; lots merged (INV-001, INV-010)
- [x] Liabilities: per-field nullable, APR chosen by apr_type (LIAB-002, LIAB-003)
- [ ] Recurring Transactions (bills/subscriptions view): add later, needs 180+ days and entitlement (TXN-016/017)

## Acceptance

- Round 1 (12/10/2026): FAIL, 11 of 15 passed. Open: CHECK-007 (no deployment yet, so no redirect URI registered), CHECK-008 (exercised only against a faked Plaid; real Sandbox not run), CHECK-009 (human tasks still needs_human), CHECK-015 (not yet shown on two real Sandbox personas through a real deploy). All four close with one real deploy through the Deploy button using Sandbox keys.

## Maintenance

This integration is maintained with the Plaid MCP; this file is its durable state. Agents working in this repository: consult build_guidance before modifying any Plaid-touching code, and re-run build_check_acceptance before reporting such a change as working. The acceptance above applies only to the code as it was verified — later changes invalidate it.

## How to test

### Link a Sandbox bank

1. `cp .env.example .env`, then `plaid keys write --env sandbox --gitignore`; set APP_PASSWORD and APP_SECRET.
2. `npm install && npm run dev`, open http://localhost:5173, enter APP_PASSWORD.
3. Net worth → **Add a bank account** → First Platypus Bank → `user_good` / `pass_good`.
4. Expect: checking, savings, credit card, loans and investment accounts on Net worth; card rows show APR and due date; Spending shows categorized rows; Investments shows holdings.

### Reconnect (update mode)

1. With a Sandbox login linked, force a broken login (`/sandbox/item/reset_login`) or wait for the webhook.
2. Net worth shows "needs you to sign in again" → **Reconnect** → `user_good` / `pass_good`.
3. Expect the notice to clear and a sync to run; no second bank appears.

### Disconnect

1. Net worth → ⚙︎ → **Remove** on the bank → **Disconnect**.
2. Expect its accounts and transactions gone; categories and goals stay.

### Automated

`npm test` runs unit tests plus `tests/server.test.ts`: sign-in, link token shape, exchange + encryption, sync of transactions/holdings/liabilities, categorizing, pending→posted carry-over, webhook rejection and item webhooks, duplicate refusal, trips/goals, removal.

## Decisions made

- Packaging: one private deployment per person via a Vercel Deploy button with a Neon database; phone-first PWA. Chosen by the maintainer (12/10/2026) over a local desktop app and over mirroring Compound's Supabase stack.
- Setup is one pasted prompt (SETUP-PROMPT.md) driving an agent, and only two values: PLAID_CLIENT_ID and PLAID_SECRET. The environment is detected from the keys with the free /institutions/get (GUIDE-004 still holds: one source, the keys); the password is chosen in the app; the token-encryption secret is generated and kept in the database. Decided by the maintainer 12/10/2026.
- No AI categorizer: rules + Plaid categories, rest to Needs review. Chosen by the maintainer.
- Bank data: transactions, investments, liabilities. Confirmed by the maintainer.
- Route paths `/api/plaid/*`, `/api/money`, OAuth return `/money/oauth`: kept from Compound (GUIDE-020); maintainer to confirm with the packaging.

## Open questions

- Where the public GitHub repository lives (the Deploy button needs its URL).
