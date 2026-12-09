# Deploying GiftHub UG (Cloudflare Workers + D1 + R2)

GiftHub UG is a static storefront (`dist/`) served by a small Cloudflare Worker
(`src/worker.ts`) that adds the order backend:

| Piece | Where | Purpose |
|-------|-------|---------|
| Static site | `dist/` (Workers static assets) | Shop, product pages, SEO pages, `/admin`, `/track`, `/receipt` |
| Worker | `src/worker.ts` + `src/routes/*` | `/api/*` order, admin, receipt and payment-proof endpoints |
| D1 database | binding `DB`, name `gifthub-ug-db` | Orders, order timeline, admin login lockout |
| R2 bucket | binding `PAYMENT_PROOFS`, name `gifthub-ug-proofs` | Customer payment screenshots / PDFs |
| Secrets | `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, optional `TELEGRAM_*` | Owner sign-in and notifications |

Every push to `main` runs the tests and, once the secrets below exist, deploys
the Worker (`.github/workflows/deploy.yml`). Pull requests only run the tests.
Until the secrets are set the deploy job prints a notice and skips, so merging
is safe before the one-time setup is done.

## One-time setup

### 1. Cloudflare resources

Install wrangler (`npm i -g wrangler` or use `npx wrangler`), sign in with
`wrangler login`, then from the repo root:

```bash
npx wrangler d1 create gifthub-ug-db
```

Copy the `database_id` it prints: it goes into the `CF_D1_DATABASE_ID` GitHub
secret (step 3). Then create the bucket:

```bash
npx wrangler r2 bucket create gifthub-ug-proofs
```

The migrations are applied automatically by the deploy workflow. To apply them
by hand instead (for example before the first deploy), put the database id into
`wrangler.jsonc` temporarily, or run:

```bash
npx wrangler d1 migrations apply gifthub-ug-db --remote
```

### 2. Worker secrets

After the first successful deploy has created the `gifthub-ug` Worker, set its
runtime secrets (each command prompts for the value):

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

### 3. GitHub repository secrets

Settings → Secrets and variables → Actions → New repository secret:

| Secret | Value |
|--------|-------|
| `CLOUDFLARE_API_TOKEN` | API token created from the "Edit Cloudflare Workers" template, with **D1 Edit** and **Workers R2 Storage Edit** added |
| `CLOUDFLARE_ACCOUNT_ID` | From the Cloudflare dashboard (Workers & Pages → overview, right-hand column) |
| `CF_D1_DATABASE_ID` | The id printed by `wrangler d1 create gifthub-ug-db` |

The workflow substitutes `CF_D1_DATABASE_ID` for the placeholder id in
`wrangler.jsonc` at deploy time, so the real id never needs to be committed.

Then push to `main` (or run the workflow manually). The first deploy publishes
the site at `gifthub-ug.<your-subdomain>.workers.dev`.

### 4. Custom domain (gifthubug.creedmotions.store)

The `creedmotions.store` zone is on Cloudflare. In the Cloudflare dashboard:
Workers & Pages → `gifthub-ug` → Settings → Domains & Routes → **Add custom
domain** → `gifthubug.creedmotions.store`. Cloudflare creates the record for the
Worker itself; remove or disable whatever currently serves that hostname (the
GitHub Pages deployment and its DNS record) once the Worker is live, so the
API routes are reachable. Do this by hand, after checking the workers.dev URL.

### 5. Smoke test after the first deploy

1. Open the site, add a gift, place an order: the bag shows a `GHU-…` reference
   and an "Open my order page" button.
2. Open `/admin`, sign in, confirm the order, save payment details.
3. On the order page, the confirmed total and payment details appear within
   15 seconds; upload a screenshot as payment proof.
4. In `/admin`, approve the payment: a `GHU-R-…` receipt is issued and
   `/receipt?token=…` prints.
5. Mark the order out for delivery and delivered.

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
