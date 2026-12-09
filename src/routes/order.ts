import type { Env } from "../env";
import { amount, clean, fail, json, line, now, phone, phoneKey, readJson, sameOrigin } from "../lib/http";
import {
  PACKAGES, PAYMENT_PREFERENCES, ZONES, addEvent, catalogUnitPrice, getByNumber, getByToken, money, newAccessToken, newOrderNumber,
  publicOrder, trackingPath, zoneFee, zoneNeedsQuote, type OrderItem,
} from "../lib/orders";
import { notifyTelegram } from "../lib/telegram";

type CreateBody = {
  items?: Partial<OrderItem>[];
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  recipientName?: string;
  recipientPhone?: string;
  zone?: string;
  address?: string;
  date?: string;
  notes?: string;
  surprise?: boolean;
  payment?: string;
};

/** POST /api/order — customer checkout. */
export async function createOrder(request: Request, env: Env) {
  if (!sameOrigin(request)) return fail("Request rejected.", 403);
  const body = await readJson<CreateBody>(request);
  if (!body) return fail("The order could not be read. Please try again.");

  const rawItems = Array.isArray(body.items) ? body.items.slice(0, 30) : [];
  if (!rawItems.length) return fail("Your bag is empty. Add at least one gift.");
  const items: OrderItem[] = [];
  for (const raw of rawItems) {
    const item = {
      id: line(raw.id, 80),
      name: line(raw.name, 120),
      package: line(raw.package, 20),
      choice: line(raw.choice, 120),
      message: clean(raw.message, 160).replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ""),
      quantity: Math.min(20, Math.max(1, Math.round(Number(raw.quantity) || 1))),
      unitPrice: amount(raw.unitPrice),
    };
    if (!/^[a-z0-9-]{1,80}$/.test(item.id) || !PACKAGES.includes(item.package as (typeof PACKAGES)[number])) return fail("One of the gifts in your bag is no longer available. Please remove it and try again.");
    const expected = catalogUnitPrice(item);
    if (expected === null) return fail(`"${item.name || item.id}" has changed in our catalogue. Please remove it from your bag and add it again.`);
    if (expected !== item.unitPrice) return fail(`The price of "${item.name || item.id}" has been updated. Please refresh the page and add it to your bag again.`, 409);
    items.push(item);
  }

  const customerName = line(body.customerName, 80), customerPhone = phone(body.customerPhone), customerEmail = line(body.customerEmail, 160);
  const recipientName = line(body.recipientName, 80), recipientPhone = phone(body.recipientPhone);
  const zone = line(body.zone, 40), address = line(body.address, 400), date = clean(body.date, 10), notes = clean(body.notes, 500);
  const payment = line(body.payment, 40);
  if (customerName.length < 2) return fail("Enter your name.");
  if (phoneKey(customerPhone).length < 9) return fail("Enter a valid phone number for yourself.");
  if (customerEmail && !/^\S+@\S+\.\S+$/.test(customerEmail)) return fail("Enter a valid email address or leave it empty.");
  if (recipientName.length < 2) return fail("Enter the recipient's name.");
  if (phoneKey(recipientPhone).length < 9) return fail("Enter a valid phone number for the recipient.");
  if (!ZONES.includes(zone as (typeof ZONES)[number])) return fail("Choose a delivery area.");
  if (address.length < 5) return fail("Enter the delivery address and a landmark.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return fail("Choose a delivery date.");
  if (!PAYMENT_PREFERENCES.includes(payment as (typeof PAYMENT_PREFERENCES)[number])) return fail("Choose a preferred payment method.");

  const itemsTotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const deliveryFee = zoneFee(zone), feeConfirmed = zoneNeedsQuote(zone) ? 0 : 1;
  const orderNumber = newOrderNumber(), accessToken = newAccessToken(), createdAt = now();

  await env.DB.prepare(
    `INSERT INTO orders (order_number, access_token, status, customer_name, customer_phone, customer_email, recipient_name, recipient_phone,
       delivery_zone, delivery_address, delivery_date, delivery_notes, surprise, payment_preference, items_json, items_total,
       confirmed_items_total, delivery_fee, delivery_fee_confirmed, final_total, created_at, updated_at)
     VALUES (?, ?, 'pending_confirmation', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(orderNumber, accessToken, customerName, customerPhone, customerEmail || null, recipientName, recipientPhone, zone, address, date, notes || null,
      body.surprise === true ? 1 : 0, payment, JSON.stringify(items), itemsTotal, itemsTotal, deliveryFee, feeConfirmed, itemsTotal + deliveryFee, createdAt, createdAt)
    .run();
  await addEvent(env, orderNumber, "created", `Order placed online · ${items.length} line${items.length === 1 ? "" : "s"} · ${money(itemsTotal + deliveryFee)}`, "customer");

  const origin = env.SITE_ORIGIN || new URL(request.url).origin;
  await notifyTelegram(env,
    `🎁 NEW GIFTHUB UG ORDER\n${orderNumber}\nFrom: ${customerName} · ${customerPhone}\nTo: ${recipientName} · ${recipientPhone}\n${address}, ${zone}\nDate: ${date}${body.surprise ? " · SURPRISE, contact sender first" : ""}\nPayment preference: ${payment}\nItems: ${items.map((i) => `${i.name} (${i.package}) ×${i.quantity}`).join(", ")}\nGifts: ${money(itemsTotal)} · Delivery: ${feeConfirmed ? money(deliveryFee) : "quote needed"}\nOpen the admin desk: ${origin}/admin`);

  return json({ orderNumber, accessToken, trackingPath: trackingPath(accessToken), itemsTotal, deliveryFee, deliveryFeeConfirmed: Boolean(feeConfirmed), finalTotal: itemsTotal + deliveryFee }, { status: 201 });
}

/** GET /api/order?token= — private order view. */
export async function getOrder(request: Request, env: Env) {
  const token = new URL(request.url).searchParams.get("token") || "";
  if (!/^[a-f0-9]{64}$/.test(token)) return fail("This order link is invalid.", 400);
  const row = await getByToken(env, token);
  return row ? json({ order: publicOrder(row) }) : fail("Order not found.", 404);
}

/** POST /api/order/lookup — order number + phone → private link. */
export async function lookupOrder(request: Request, env: Env) {
  if (!sameOrigin(request)) return fail("Request rejected.", 403);
  const body = await readJson<{ orderNumber?: string; phone?: string }>(request, 5_000);
  const orderNumber = line(body?.orderNumber, 40).toUpperCase().replace(/\s+/g, "");
  const supplied = phone(body?.phone);
  if (!/^GHU-\d{6}-[A-Z0-9]{6}$/.test(orderNumber) || phoneKey(supplied).length < 9) return fail("Enter your order reference (GHU-…) and the phone number used for the order.");
  const row = await getByNumber(env, orderNumber);
  if (!row || (phoneKey(row.customer_phone) !== phoneKey(supplied) && phoneKey(row.recipient_phone) !== phoneKey(supplied))) return fail("Those details do not match an order. Check the reference and phone number.", 404);
  return json({ orderNumber: row.order_number, trackingPath: trackingPath(row.access_token) });
}

/** POST /api/order/cancel — customer cancels before payment starts. */
export async function cancelOrder(request: Request, env: Env) {
  if (!sameOrigin(request)) return fail("Request rejected.", 403);
  const body = await readJson<{ token?: string; reason?: string }>(request, 5_000);
  const token = clean(body?.token, 64);
  if (!/^[a-f0-9]{64}$/.test(token)) return fail("This order link is invalid.");
  const row = await getByToken(env, token);
  if (!row) return fail("Order not found.", 404);
  if (!["pending_confirmation", "confirmed_pending_payment"].includes(row.status)) return fail("This order can no longer be cancelled online. Message us on WhatsApp and we will help.", 409);
  if (row.payment_proof_uploaded_at || row.payment_approved_at) return fail("A payment record exists for this order. Message us on WhatsApp so payment and cancellation are handled safely.", 409);
  const reason = line(body?.reason, 300) || "Cancelled by customer";
  const at = now();
  await env.DB.prepare("UPDATE orders SET status = 'cancelled', cancellation_reason = ?, cancelled_by = 'customer', cancelled_at = ?, updated_at = ? WHERE access_token = ?").bind(reason, at, at, token).run();
  await addEvent(env, row.order_number, "cancelled", reason, "customer");
  await notifyTelegram(env, `❌ ORDER CANCELLED BY CUSTOMER\n${row.order_number}\n${row.customer_name}\nReason: ${reason}`);
  return json({ order: publicOrder((await getByToken(env, token))!) });
}

const MAX_FILE_SIZE = 8 * 1024 * 1024;
const ALLOWED_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
function sniffType(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 5) === "%PDF-") return "application/pdf";
  return "";
}

/** POST /api/order/payment-proof — multipart: token, method, reference, proof. */
export async function uploadPaymentProof(request: Request, env: Env) {
  if (!sameOrigin(request)) return fail("Request rejected.", 403);
  if (Number(request.headers.get("content-length") || 0) > MAX_FILE_SIZE + 100_000) return fail("The payment proof must be 8MB or smaller.", 413);
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return fail("The upload could not be read. Please try again.");
  }
  const token = clean(form.get("token"), 64), method = line(form.get("method"), 60), reference = line(form.get("reference"), 100), file = form.get("proof");
  if (!/^[a-f0-9]{64}$/.test(token)) return fail("This order link is invalid.");
  if (reference.length < 3) return fail("Enter the transaction ID or reference from your payment confirmation.");
  if (!(file instanceof File) || !file.size) return fail("Attach a screenshot or PDF of the payment confirmation.");
  if (file.size > MAX_FILE_SIZE || !ALLOWED_TYPES[file.type]) return fail("Upload a JPG, PNG, WebP or PDF no larger than 8MB.");
  const row = await getByToken(env, token);
  if (!row) return fail("Order not found.", 404);
  if (row.status !== "confirmed_pending_payment") return fail("Payment proof can be added once we have confirmed your order total.", 409);
  if (row.cash_on_delivery_approved) return fail("Cash on delivery is approved for this order, so no transfer proof is needed.", 409);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = sniffType(bytes);
  if (!contentType || contentType !== file.type) return fail("The file does not look like a valid image or PDF.");
  if (!env.PAYMENT_PROOFS) return fail("Payment uploads are temporarily unavailable. Send the confirmation on WhatsApp instead.", 503);
  const key = `orders/${row.order_number}/${crypto.randomUUID()}.${ALLOWED_TYPES[contentType]}`;
  await env.PAYMENT_PROOFS.put(key, bytes, { httpMetadata: { contentType }, customMetadata: { orderNumber: row.order_number } });
  const at = now();
  await env.DB.prepare(
    `UPDATE orders SET payment_submission_method = ?, payment_submission_reference = ?, payment_proof_key = ?, payment_proof_name = ?, payment_proof_type = ?,
       payment_proof_size = ?, payment_proof_uploaded_at = ?, updated_at = ? WHERE access_token = ?`,
  ).bind(method || row.payment_method || row.payment_preference, reference, key, line(file.name, 120) || `payment-proof.${ALLOWED_TYPES[contentType]}`, contentType, file.size, at, at, token).run();
  if (row.payment_proof_key) await env.PAYMENT_PROOFS.delete(row.payment_proof_key).catch(() => {});
  await addEvent(env, row.order_number, "payment_proof", `${method || row.payment_method || "Payment"} · ref ${reference}`, "customer");
  await notifyTelegram(env, `💳 PAYMENT PROOF SUBMITTED\n${row.order_number}\n${row.customer_name}\nMethod: ${method || row.payment_method || "-"}\nReference: ${reference}\nAmount due: ${money(row.final_total)}\nReview it in the admin desk before approving.`);
  return json({ ok: true, uploadedAt: at }, { status: 201 });
}

/** GET /api/receipt?token= */
export async function getReceipt(request: Request, env: Env) {
  const token = new URL(request.url).searchParams.get("token") || "";
  if (!/^[a-f0-9]{64}$/.test(token)) return fail("This receipt link is invalid.");
  const row = await getByToken(env, token);
  if (!row) return fail("Receipt not found.", 404);
  if (!row.receipt_number || !row.payment_approved_at) return fail("A receipt is issued once payment has been approved.", 409);
  const order = publicOrder(row);
  return json({
    receipt: {
      receiptNumber: row.receipt_number,
      issuedAt: row.receipt_issued_at || row.payment_approved_at,
      orderNumber: row.order_number,
      status: row.status,
      customerName: row.customer_name,
      customerPhone: row.customer_phone,
      customerEmail: row.customer_email || "",
      recipientName: row.recipient_name,
      deliveryZone: row.delivery_zone,
      deliveryAddress: row.delivery_address,
      deliveryDate: row.delivery_date,
      items: order.items,
      confirmedItemsTotal: row.confirmed_items_total,
      deliveryFee: row.delivery_fee,
      finalTotal: row.final_total,
      paymentMethod: row.payment_approved_method || row.payment_method || "Confirmed payment",
      paymentReference: row.payment_approved_reference || row.payment_submission_reference || row.order_number,
      paymentAmount: row.payment_approved_amount ?? row.final_total,
      paymentApprovedAt: row.payment_approved_at,
      deliveredAt: row.delivered_at || "",
    },
  });
}
