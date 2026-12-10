# Deploying Gift Store UG (Cloudflare Workers + D1 + R2)

Gift Store UG is a static storefront (`dist/`) served by a small Cloudflare Worker
(`src/worker.ts`) that adds the order backend:

| Piece | Where | Purpose |
|-------|-------|---------|
| Static site | `dist/` (Workers static assets) | Shop, product pages, SEO pages, `/admin`, `/track`, `/receipt` |
| Worker | `src/worker.ts` + `src/routes/*` | `/api/*` order, admin, receipt and payment-proof endpoints |
| D1 database | binding `DB`, name `gifthub-ug-db` | Orders, order timeline, admin login lockout |
| R2 bucket | binding `PAYMENT_PROOFS`, name `gifthub-ug-proofs` | Customer payment screenshots / PDFs |
| Secrets | `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, optional `TELEGRAM_*` | Owner sign-in and notifications |

**How it deploys today.** The `gifthub-ug` Worker is deployed by **Cloudflare
Workers Builds**, the Git integration connected to this repository in the
Cloudflare dashboard (Workers & Pages → gifthub-ug → Settings → Build). It
already serves `giftstoreug.creedmotions.store`: every push to `main` runs the
build and `npx wrangler deploy` with this repo's `wrangler.jsonc`. GitHub
Actions (`.github/workflows/ci.yml`) only runs the tests; it never deploys, so
there is exactly one deploy path.

**Why the Workers Build is failing on the `order-desk` branch.** `wrangler.jsonc`
now binds a D1 database (`gifthub-ug-db`) and an R2 bucket (`gifthub-ug-proofs`)
that do not exist on the account yet, and the D1 `database_id` is a placeholder.
The bundle itself is fine (`npx wrangler deploy --dry-run` passes locally and in
CI); the deploy step is what fails. A failed build never replaces the live
deployment, so the storefront stays up, but **the order backend cannot go live
until the steps below are done**. Do them before merging; after the resources
exist, re-run the build from the dashboard or push a new commit.

## One-time setup (before merging)

### 1. Create the Cloudflare resources

Sign in with `npx wrangler login` if needed, then from the repo root:

```bash
npx wrangler d1 create gifthub-ug-db
```

```bash
npx wrangler r2 bucket create gifthub-ug-proofs
```

### 2. Put the real database id in `wrangler.jsonc` and commit it

`wrangler d1 create` prints a `database_id`. Replace the placeholder
`00000000-0000-4000-8000-000000000000` in `wrangler.jsonc` with it, then
commit and push on the `order-desk` branch (a D1 id is not a secret). Apply the
schema once by hand so the first deploy already has its tables:

```bash
npm run db:migrate:remote
```

### 3. Let Workers Builds run migrations on every deploy (recommended)

In the dashboard: Workers & Pages → gifthub-ug → Settings → Build → **Deploy
command**, set it to:

```text
npm run deploy
```

That script runs `wrangler d1 migrations apply gifthub-ug-db --remote` and then
`wrangler deploy`, so future schema changes in `migrations/` apply themselves.
If the build's token is not allowed to run D1 migrations, leave the deploy
command as `npx wrangler deploy` and run `npm run db:migrate:remote` yourself
whenever a new migration is added.

### 4. Worker secrets

Set these on the Worker (dashboard: Settings → Variables and Secrets, or the
commands below; each prompts for the value):

```bash
npx wrangler secret put ADMIN_PASSWORD --name gifthub-ug
```

```bash
npx wrangler secret put ADMIN_SESSION_SECRET --name gifthub-ug
```

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN --name gifthub-ug
```

```bash
npx wrangler secret put TELEGRAM_CHAT_ID --name gifthub-ug
```

- `ADMIN_PASSWORD`: the owner's sign-in password for `/admin`.
- `ADMIN_SESSION_SECRET`: any random string of 32+ characters (for example
  `openssl rand -hex 32`). It signs the admin session cookie; changing it signs
  everyone out.
- `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID`: optional. When both are set, new
  orders, payment proofs, approvals, deliveries and cancellations are posted to
  that chat. Leave them unset to disable notifications.

Until `ADMIN_PASSWORD` and `ADMIN_SESSION_SECRET` are set, `/admin` shows a
"not configured" message and the login endpoint returns 503. The storefront and
customer order pages work regardless.

### 5. Merge and check

Merge the PR. Workers Builds deploys `main`; the build must show green in the
dashboard and on the commit. Then smoke test:

1. Open the site, add a gift, place an order: the bag shows a `GSU-…` reference
   and an "Open my order page" button.
2. Open `/admin`, sign in, confirm the order, save payment details.
3. On the order page, the confirmed total and payment details appear within
   15 seconds; upload a screenshot as payment proof.
4. In `/admin`, approve the payment: a `GSU-R-…` receipt is issued and
   `/receipt?token=…` prints.
5. Mark the order out for delivery and delivered.

Domains: `giftstoreug.creedmotions.store` (canonical) and the former
`gifthubug.creedmotions.store` are both Workers custom domains of this Worker,
declared under `routes` in `wrangler.jsonc`. A zone-level Cloudflare Redirect
Rule ("gifthubug to giftstoreug", expression `http.host eq
"gifthubug.creedmotions.store"`, 301 to the same path on the new host, query
string preserved) already redirects the old host today, on http and https; the
Worker also answers the old host with the same redirect once merged, as a
fallback if the rule is ever removed. Google Search Console (Creed Productions
account) has `giftstoreug.creedmotions.store` as a verified Domain property with
`/sitemap.xml` submitted, and a Change of Address from the old property was
confirmed on 2026-12-10. The zone's nameservers are already
Cloudflare's, so Namecheap only holds the registration and needs no change.
The old GitHub Pages workflow was removed because nothing served from it.

### If you would rather deploy from GitHub Actions

Disconnect the Git integration first (Settings → Build → Disconnect), otherwise
two systems deploy the same Worker. Then add a deploy job to
`.github/workflows/ci.yml` that runs `npm run deploy` with
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets (token template
"Edit Cloudflare Workers" plus D1 Edit and R2 Edit).

## Day to day

- **Products / prices** live in `dist/app.js`. After editing them run
  `node scripts/extract-catalog.mjs` and commit `src/catalog.json`: the Worker
  verifies every checkout price against it and the test suite fails if the two
  drift.
- **Schema changes**: add a new numbered file in `migrations/`; the workflow
  applies pending migrations before each deploy. Never edit an applied migration.
- **Local development**: copy `.dev.vars.example` to `.dev.vars`, then

```bash
npm install
```

```bash
npm run db:migrate:local
```

```bash
npm run dev
```

  opens the full site with a local D1/R2 at http://localhost:8787. `npm test`
  runs the API, admin and catalogue tests inside the Workers runtime.
- **Rotating the admin password**: run `wrangler secret put ADMIN_PASSWORD`
  again. Five wrong attempts from one IP block sign-in for 30 minutes.
- **Payment proofs** are private objects in R2; only a signed-in owner can open
  them through `/api/admin/payment-proof?order=…`.

## Order lifecycle

```
pending_confirmation → confirmed_pending_payment → payment_approved → out_for_delivery → delivered
                    ↘ cancelled (by customer before payment starts, or by the owner with a reason)
```

- **Confirm** sets the confirmed gift total, delivery fee and delivery window.
- **Payment details** records the method, account and reference the customer
  must use; they appear on the customer's order page and in a ready-made
  WhatsApp message. Choosing *Cash on delivery* lets the order be dispatched
  before payment.
- **Approve payment** locks the totals, stores the verified method, reference
  and amount, and issues the receipt.
- Every action is written to `order_events` and shown in the desk timeline.
