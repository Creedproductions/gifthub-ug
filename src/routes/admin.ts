import type { Env } from "../env";
import {
  adminClientKey, adminConfigured, clearAdminCookie, clearLoginFailures, createAdminCookie, isAdminRequest, loginBlocked, recordLoginFailure, validAdminPassword,
} from "../lib/admin-auth";
import { PRIVATE_HEADERS, amount, clean, fail, json, line, now, readJson, sameOrigin } from "../lib/http";
import {
  OPEN_STATUSES, PAYMENT_METHODS, STATUSES, addEvent, adminOrder, getByNumber, listEvents, money, newReceiptNumber, statusLabel, type OrderRow, type Status,
} from "../lib/orders";
import { notifyTelegram } from "../lib/telegram";

export async function login(request: Request, env: Env) {
  if (!sameOrigin(request)) return fail("Request rejected.", 403);
  if (!adminConfigured(env)) return fail("The admin desk is not configured yet. Set the ADMIN_PASSWORD and ADMIN_SESSION_SECRET secrets (see DEPLOYMENT.md).", 503);
  const key = await adminClientKey(env, request);
  if (await loginBlocked(env, key)) return fail("Too many sign-in attempts. Try again in 30 minutes.", 429, { headers: { "retry-after": "1800" } });
  const body = await readJson<{ password?: string }>(request, 5_000);
  if (!(await validAdminPassword(env, String(body?.password || "")))) {
    const blocked = await recordLoginFailure(env, key);
    return fail(blocked ? "Too many sign-in attempts. Try again in 30 minutes." : "Incorrect password.", blocked ? 429 : 401);
  }
  await clearLoginFailures(env, key);
  return json({ ok: true }, { headers: { "set-cookie": await createAdminCookie(env, request) } });
}

export async function logout(request: Request) {
  if (!sameOrigin(request)) return fail("Request rejected.", 403);
  return json({ ok: true }, { headers: { "set-cookie": clearAdminCookie(request) } });
}

export async function session(request: Request, env: Env) {
  return json({ signedIn: await isAdminRequest(env, request), configured: adminConfigured(env) });
}

const unauthorized = () => fail("Administrator sign-in required.", 401);

export async function listOrders(request: Request, env: Env) {
  if (!(await isAdminRequest(env, request))) return unauthorized();
  const url = new URL(request.url);
  const status = clean(url.searchParams.get("status"), 40);
  const query = line(url.searchParams.get("q"), 60);
  const where: string[] = [], binds: unknown[] = [];
  if (status === "open") where.push(`status IN (${OPEN_STATUSES.map(() => "?").join(",")})`), binds.push(...OPEN_STATUSES);
  else if (STATUSES.includes(status as Status)) where.push("status = ?"), binds.push(status);
  if (query) {
    where.push("(order_number LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR recipient_name LIKE ? OR recipient_phone LIKE ? OR receipt_number LIKE ?)");
    const like = `%${query}%`;
    binds.push(like, like, like, like, like, like);
  }
  const sql = `SELECT * FROM orders ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY updated_at DESC LIMIT 300`;
  const { results } = await env.DB.prepare(sql).bind(...binds).all<OrderRow>();
  const counts = await env.DB.prepare("SELECT status, COUNT(*) AS n FROM orders GROUP BY status").all<{ status: string; n: number }>();
  return json({ orders: results.map((row) => adminOrder(row)), statuses: STATUSES, counts: Object.fromEntries(counts.results.map((c) => [c.status, c.n])) });
}

export async function getOrderDetail(request: Request, env: Env) {
  if (!(await isAdminRequest(env, request))) return unauthorized();
  const orderNumber = clean(new URL(request.url).searchParams.get("order"), 40).toUpperCase();
  const row = await getByNumber(env, orderNumber);
  if (!row) return fail("Order not found.", 404);
  return json({ order: adminOrder(row, await listEvents(env, orderNumber)) });
}

type Body = {
  orderNumber?: string;
  action?: string;
  confirmedItemsTotal?: number;
  deliveryFee?: number;
  deliveryEta?: string;
  adminNote?: string;
  internalNote?: string;
  paymentMethod?: string;
  accountName?: string;
  accountNumber?: string;
  reference?: string;
  instructionsNote?: string;
  channel?: string;
  approvedMethod?: string;
  approvedReference?: string;
  approvedAmount?: number;
  reason?: string;
};

const is = (row: OrderRow, ...statuses: Status[]) => statuses.includes(row.status);

/** PATCH /api/admin/orders — one `action` per call so every change is auditable. */
export async function updateOrder(request: Request, env: Env) {
  if (!sameOrigin(request)) return fail("Request rejected.", 403);
  if (!(await isAdminRequest(env, request))) return unauthorized();
  const body = await readJson<Body>(request, 20_000);
  if (!body) return fail("The update could not be read.");
  const orderNumber = clean(body.orderNumber, 40).toUpperCase(), action = clean(body.action, 30);
  const row = await getByNumber(env, orderNumber);
  if (!row) return fail("Order not found.", 404);
  const at = now();
  const set = (sql: string, ...binds: unknown[]) => env.DB.prepare(`UPDATE orders SET ${sql}, updated_at = ? WHERE order_number = ?`).bind(...binds, at, orderNumber).run();
  const done = async (telegram?: string) => {
    if (telegram) await notifyTelegram(env, telegram);
    return json({ order: adminOrder((await getByNumber(env, orderNumber))!, await listEvents(env, orderNumber)) });
  };

  switch (action) {
    case "confirm": {
      // Confirm or revise the totals. Allowed until payment is approved.
      if (!is(row, "pending_confirmation", "confirmed_pending_payment")) return fail(`Totals are locked once payment is approved (order is ${statusLabel(row.status)}).`, 409);
      const confirmedItemsTotal = amount(body.confirmedItemsTotal, row.confirmed_items_total || row.items_total);
      const deliveryFee = amount(body.deliveryFee, row.delivery_fee);
      const deliveryEta = line(body.deliveryEta, 180) || row.delivery_eta || "";
      const adminNote = line(body.adminNote, 600);
      const finalTotal = confirmedItemsTotal + deliveryFee;
      if (finalTotal <= 0) return fail("Enter the confirmed gift total and delivery fee before confirming.");
      const revised = row.status === "confirmed_pending_payment";
      await set("status = 'confirmed_pending_payment', confirmed_items_total = ?, delivery_fee = ?, delivery_fee_confirmed = 1, final_total = ?, delivery_eta = ?, admin_note = ?",
        confirmedItemsTotal, deliveryFee, finalTotal, deliveryEta || null, adminNote || row.admin_note || null);
      await addEvent(env, orderNumber, revised ? "revised" : "confirmed", `Gifts ${money(confirmedItemsTotal)} + delivery ${money(deliveryFee)} = ${money(finalTotal)}${deliveryEta ? ` · ${deliveryEta}` : ""}`, "admin");
      return done(`✅ ORDER ${revised ? "REVISED" : "CONFIRMED"}\n${orderNumber}\n${row.customer_name}\nFinal total: ${money(finalTotal)}`);
    }
    case "payment_details": {
      if (!is(row, "confirmed_pending_payment")) return fail("Confirm the order total first, then send payment details.", 409);
      const method = line(body.paymentMethod, 60);
      if (!PAYMENT_METHODS.includes(method as (typeof PAYMENT_METHODS)[number])) return fail("Choose the payment method the customer should use.");
      const accountName = line(body.accountName, 120), accountNumber = line(body.accountNumber, 120);
      const reference = line(body.reference, 60) || orderNumber, note = line(body.instructionsNote, 600);
      const channel = ["order_page", "whatsapp", "both"].includes(String(body.channel)) ? String(body.channel) : "order_page";
      const cod = method === "Cash on delivery" || method === "Cash in store";
      if (!cod && accountNumber.length < 3) return fail("Enter the account or Mobile Money number the customer should pay to.");
      await set("payment_method = ?, payment_account_name = ?, payment_account_number = ?, payment_reference = ?, payment_instructions_note = ?, payment_details_channel = ?, payment_details_sent_at = ?, cash_on_delivery_approved = ?",
        method, accountName || null, accountNumber || null, reference, note || null, channel, at, cod ? 1 : 0);
      await addEvent(env, orderNumber, "payment_details", `${method}${accountNumber ? ` · ${accountName ? `${accountName} ` : ""}${accountNumber}` : ""} · ref ${reference} · via ${channel.replace("_", " ")}`, "admin");
      return done();
    }
    case "approve_payment": {
      if (row.payment_approved_at) return fail("Payment is already approved for this order.", 409);
      if (!is(row, "confirmed_pending_payment", "out_for_delivery", "delivered")) return fail("Confirm the order total before approving a payment.", 409);
      const approvedMethod = line(body.approvedMethod, 60) || row.payment_submission_method || row.payment_method || "";
      if (!approvedMethod) return fail("Enter the payment method you verified.");
      const approvedReference = line(body.approvedReference, 100) || row.payment_submission_reference || "";
      if (approvedReference.length < 3) return fail("Enter the transaction ID or reference you verified.");
      const approvedAmount = amount(body.approvedAmount, row.final_total);
      if (approvedAmount <= 0) return fail("Enter the amount received.");
      if (row.final_total <= 0) return fail("Confirm the order total before approving a payment.", 409);
      const receiptNumber = newReceiptNumber();
      const nextStatus: Status = row.status === "confirmed_pending_payment" ? "payment_approved" : row.status;
      await set("status = ?, payment_approved_at = ?, payment_approved_method = ?, payment_approved_reference = ?, payment_approved_amount = ?, receipt_number = ?, receipt_issued_at = ?",
        nextStatus, at, approvedMethod, approvedReference, approvedAmount, receiptNumber, at);
      await addEvent(env, orderNumber, "payment_approved", `${approvedMethod} · ref ${approvedReference} · ${money(approvedAmount)} · receipt ${receiptNumber}`, "admin");
      return done(`💚 PAYMENT APPROVED\n${orderNumber}\n${row.customer_name}\n${approvedMethod} · ${money(approvedAmount)}\nReceipt ${receiptNumber}`);
    }
    case "dispatch": {
      const codReady = row.status === "confirmed_pending_payment" && row.cash_on_delivery_approved;
      if (!is(row, "payment_approved") && !codReady) return fail("Approve the payment (or set cash on delivery) before dispatching.", 409);
      await set("status = 'out_for_delivery', dispatched_at = ?, admin_note = ?", at, line(body.adminNote, 600) || row.admin_note || null);
      await addEvent(env, orderNumber, "dispatched", line(body.adminNote, 600) || null, "admin");
      return done();
    }
    case "deliver": {
      const codReady = row.status === "confirmed_pending_payment" && row.cash_on_delivery_approved;
      if (!is(row, "payment_approved", "out_for_delivery") && !codReady) return fail("Approve the payment (or set cash on delivery) before marking delivery.", 409);
      await set("status = 'delivered', delivered_at = ?, dispatched_at = COALESCE(dispatched_at, ?), admin_note = ?", at, at, line(body.adminNote, 600) || row.admin_note || null);
      await addEvent(env, orderNumber, "delivered", line(body.adminNote, 600) || null, "admin");
      return done(`📦 DELIVERED\n${orderNumber}\n${row.recipient_name} · ${row.delivery_zone}`);
    }
    case "cancel": {
      if (is(row, "cancelled", "delivered")) return fail(`A ${statusLabel(row.status).toLowerCase()} order cannot be cancelled.`, 409);
      const reason = line(body.reason, 300);
      if (reason.length < 3) return fail("Enter the cancellation reason. It is shown to the customer.");
      await set("status = 'cancelled', cancellation_reason = ?, cancelled_by = 'admin', cancelled_at = ?", reason, at);
      await addEvent(env, orderNumber, "cancelled", reason, "admin");
      return done(`❌ ORDER CANCELLED\n${orderNumber}\n${row.customer_name}\nReason: ${reason}`);
    }
    case "note": {
      const adminNote = "adminNote" in body ? line(body.adminNote, 600) : row.admin_note, internalNote = "internalNote" in body ? line(body.internalNote, 1000) : row.internal_note;
      await set("admin_note = ?, internal_note = ?", adminNote || null, internalNote || null);
      await addEvent(env, orderNumber, "note", adminNote ? `Customer note: ${adminNote}` : "Notes updated", "admin");
      return done();
    }
    default:
      return fail("Unknown action.");
  }
}

/** GET /api/admin/payment-proof?order= — streams the uploaded proof from R2. */
export async function paymentProof(request: Request, env: Env) {
  if (!(await isAdminRequest(env, request))) return unauthorized();
  const orderNumber = clean(new URL(request.url).searchParams.get("order"), 40).toUpperCase();
  const row = await getByNumber(env, orderNumber);
  if (!row?.payment_proof_key || !env.PAYMENT_PROOFS) return fail("Payment proof not found.", 404);
  const object = await env.PAYMENT_PROOFS.get(row.payment_proof_key);
  if (!object) return fail("Payment proof not found.", 404);
  const safeName = (row.payment_proof_name || "payment-proof").replace(/[^a-zA-Z0-9._-]/g, "-").slice(0, 120);
  return new Response(object.body, {
    headers: {
      ...PRIVATE_HEADERS,
      "content-type": row.payment_proof_type || "application/octet-stream",
      "content-length": String(row.payment_proof_size || object.size),
      "content-disposition": `inline; filename="${safeName}"`,
      "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'",
    },
  });
}
