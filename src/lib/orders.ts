import type { Env } from "../env";
import catalog from "../catalog.json";
import { line, now } from "./http";

export const STATUSES = [
  "pending_confirmation",
  "confirmed_pending_payment",
  "payment_approved",
  "out_for_delivery",
  "delivered",
  "cancelled",
] as const;
export type Status = (typeof STATUSES)[number];
export const OPEN_STATUSES: Status[] = ["pending_confirmation", "confirmed_pending_payment", "payment_approved", "out_for_delivery"];

export const PACKAGES = Object.keys(catalog.packageExtras) as (keyof typeof catalog.packageExtras)[];
export const ZONES = Object.keys(catalog.deliveryFees) as (keyof typeof catalog.deliveryFees)[];
export const PAYMENT_PREFERENCES = ["MTN Mobile Money", "Airtel Money", "Bank transfer", "Approved cash on delivery"] as const;
export const PAYMENT_METHODS = ["MTN Mobile Money", "Airtel Money", "Bank transfer", "Cash on delivery", "Cash in store", "Other"] as const;

export type OrderItem = {
  id: string;
  name: string;
  package: string;
  choice: string;
  message: string;
  quantity: number;
  unitPrice: number;
};

export type OrderRow = {
  id: number;
  order_number: string;
  access_token: string;
  status: Status;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  recipient_name: string;
  recipient_phone: string;
  delivery_zone: string;
  delivery_address: string;
  delivery_date: string;
  delivery_notes: string | null;
  surprise: number;
  payment_preference: string;
  items_json: string;
  items_total: number;
  confirmed_items_total: number;
  delivery_fee: number;
  delivery_fee_confirmed: number;
  final_total: number;
  delivery_eta: string | null;
  admin_note: string | null;
  internal_note: string | null;
  payment_method: string | null;
  payment_account_name: string | null;
  payment_account_number: string | null;
  payment_reference: string | null;
  payment_instructions_note: string | null;
  payment_details_channel: string | null;
  payment_details_sent_at: string | null;
  payment_submission_method: string | null;
  payment_submission_reference: string | null;
  payment_proof_key: string | null;
  payment_proof_name: string | null;
  payment_proof_type: string | null;
  payment_proof_size: number | null;
  payment_proof_uploaded_at: string | null;
  payment_approved_at: string | null;
  payment_approved_method: string | null;
  payment_approved_reference: string | null;
  payment_approved_amount: number | null;
  cash_on_delivery_approved: number;
  receipt_number: string | null;
  receipt_issued_at: string | null;
  cancellation_reason: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
  dispatched_at: string | null;
  delivered_at: string | null;
  created_at: string;
  updated_at: string;
};

export type OrderEvent = { type: string; detail: string | null; actor: string; createdAt: string };

/** Price an item from the catalogue. Returns null when the product, package or choice is unknown. */
export function catalogUnitPrice(item: { id: string; package: string; choice: string }): number | null {
  const product = catalog.products.find((p) => p.id === item.id);
  if (!product) return null;
  const extra = (catalog.packageExtras as Record<string, number>)[item.package];
  if (extra === undefined) return null;
  const choicePrices = (product as { choicePrices?: Record<string, number> }).choicePrices;
  if (choicePrices) {
    const base = choicePrices[item.choice];
    if (base === undefined) return null;
    return base + extra;
  }
  if (product.options.length && !product.options.includes(item.choice)) return null;
  return product.price + extra;
}

export const zoneFee = (zone: string) => (catalog.deliveryFees as Record<string, number>)[zone] ?? 0;
export const zoneNeedsQuote = (zone: string) => zone === "Other area";

const datePart = (d = new Date()) =>
  `${String(d.getUTCFullYear()).slice(-2)}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function randomCode(length: number) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
}
export const newOrderNumber = () => `GHU-${datePart()}-${randomCode(6)}`;
export const newReceiptNumber = () => `GHU-R-${datePart()}-${randomCode(6)}`;
export const newAccessToken = () => crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");

export const trackingPath = (token: string) => `/track?token=${encodeURIComponent(token)}`;
export const receiptPath = (row: OrderRow) => (row.receipt_number ? `/receipt?token=${encodeURIComponent(row.access_token)}` : "");

export function parseItems(row: OrderRow): OrderItem[] {
  try {
    const items = JSON.parse(row.items_json);
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

export const getByToken = (env: Env, token: string) =>
  env.DB.prepare("SELECT * FROM orders WHERE access_token = ? LIMIT 1").bind(token).first<OrderRow>();
export const getByNumber = (env: Env, orderNumber: string) =>
  env.DB.prepare("SELECT * FROM orders WHERE order_number = ? LIMIT 1").bind(orderNumber).first<OrderRow>();

export async function addEvent(env: Env, orderNumber: string, type: string, detail: string | null, actor: "customer" | "admin" | "system") {
  await env.DB.prepare("INSERT INTO order_events (order_number, type, detail, actor, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(orderNumber, type, detail ? line(detail, 600) : null, actor, now())
    .run();
}
export async function listEvents(env: Env, orderNumber: string): Promise<OrderEvent[]> {
  const { results } = await env.DB.prepare("SELECT type, detail, actor, created_at FROM order_events WHERE order_number = ? ORDER BY created_at ASC, id ASC LIMIT 100")
    .bind(orderNumber)
    .all<{ type: string; detail: string | null; actor: string; created_at: string }>();
  return results.map((e) => ({ type: e.type, detail: e.detail, actor: e.actor, createdAt: e.created_at }));
}

/** Everything the customer may see on the tracking page. Never includes internal notes or the proof storage key. */
export function publicOrder(row: OrderRow) {
  const paymentDetailsVisible = Boolean(row.payment_details_sent_at) && row.status === "confirmed_pending_payment" && !row.cash_on_delivery_approved;
  return {
    orderNumber: row.order_number,
    status: row.status,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerEmail: row.customer_email || "",
    recipientName: row.recipient_name,
    recipientPhone: row.recipient_phone,
    deliveryZone: row.delivery_zone,
    deliveryAddress: row.delivery_address,
    deliveryDate: row.delivery_date,
    deliveryNotes: row.delivery_notes || "",
    surprise: Boolean(row.surprise),
    paymentPreference: row.payment_preference,
    items: parseItems(row),
    itemsTotal: row.items_total,
    confirmedItemsTotal: row.confirmed_items_total,
    deliveryFee: row.delivery_fee,
    deliveryFeeConfirmed: Boolean(row.delivery_fee_confirmed),
    finalTotal: row.final_total,
    deliveryEta: row.delivery_eta || "",
    adminNote: row.admin_note || "",
    paymentDetails: paymentDetailsVisible
      ? {
          method: row.payment_method || "",
          accountName: row.payment_account_name || "",
          accountNumber: row.payment_account_number || "",
          reference: row.payment_reference || row.order_number,
          note: row.payment_instructions_note || "",
          sentAt: row.payment_details_sent_at,
        }
      : null,
    paymentSubmission: row.payment_proof_uploaded_at
      ? { method: row.payment_submission_method || "", reference: row.payment_submission_reference || "", uploadedAt: row.payment_proof_uploaded_at, fileName: row.payment_proof_name || "" }
      : null,
    cashOnDeliveryApproved: Boolean(row.cash_on_delivery_approved),
    paymentApprovedAt: row.payment_approved_at || "",
    receiptNumber: row.receipt_number || "",
    receiptPath: receiptPath(row),
    cancellationReason: row.cancellation_reason || "",
    cancelledBy: row.cancelled_by || "",
    dispatchedAt: row.dispatched_at || "",
    deliveredAt: row.delivered_at || "",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Full admin view: every column except the raw access token and storage key, plus derived paths. */
export function adminOrder(row: OrderRow, events: OrderEvent[] = []) {
  const { access_token: _token, payment_proof_key, items_json: _items, ...rest } = row;
  return {
    ...rest,
    surprise: Boolean(row.surprise),
    delivery_fee_confirmed: Boolean(row.delivery_fee_confirmed),
    cash_on_delivery_approved: Boolean(row.cash_on_delivery_approved),
    items: parseItems(row),
    hasPaymentProof: Boolean(payment_proof_key),
    trackingPath: trackingPath(row.access_token),
    receiptPath: receiptPath(row),
    events,
  };
}

export const money = (n: number) => `UGX ${Number(n || 0).toLocaleString("en-UG")}`;
export const statusLabel = (status: string) => status.replaceAll("_", " ").replace(/\b\w/g, (c) => c.toUpperCase());
