import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { adminCookie, adminPatch, api, confirmOrder, freshClientIp, ORIGIN, placeOrder } from "./helpers";

describe("admin auth", () => {
  it("rejects the wrong password and locks after five failures", async () => {
    freshClientIp();
    for (let i = 1; i <= 5; i++) {
      const response = await api("/api/admin/login", { method: "POST", json: { password: "wrong" } });
      expect(response.status, `attempt ${i}`).toBe(i < 5 ? 401 : 429);
    }
    const blocked = await api("/api/admin/login", { method: "POST", json: { password: "test-admin-password" } });
    expect(blocked.status).toBe(429);
  });

  it("signs in with the right password and sets an HttpOnly session cookie", async () => {
    freshClientIp();
    const response = await api("/api/admin/login", { method: "POST", json: { password: "test-admin-password" } });
    expect(response.status).toBe(200);
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^ghu_admin=\d+\.[a-f0-9]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=43200$/);
    const session = await api("/api/admin/session", { cookie: cookie.split(";")[0] });
    expect(await session.json()).toEqual({ signedIn: true, configured: true });
  });

  it("refuses forged, expired and missing cookies", async () => {
    expect((await api("/api/admin/orders")).status).toBe(401);
    const forged = `ghu_admin=${Date.now() + 100000}.${"a".repeat(64)}`;
    expect((await api("/api/admin/orders", { cookie: forged })).status).toBe(401);
    const good = await adminCookie();
    const [, value] = good.split("=");
    const [, sig] = value.split(".");
    const expired = `ghu_admin=${Date.now() - 1000}.${sig}`;
    expect((await api("/api/admin/orders", { cookie: expired })).status).toBe(401);
    expect((await adminPatch("", { orderNumber: "GSU-000000-AAAAAA", action: "confirm" })).status).toBe(401);
  });

  it("logs out by clearing the cookie", async () => {
    const response = await api("/api/admin/logout", { method: "POST", cookie: await adminCookie() });
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("rejects cross-origin login attempts", async () => {
    const response = await SELF.fetch(`${ORIGIN}/api/admin/login`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify({ password: "test-admin-password" }) });
    expect(response.status).toBe(403);
  });
});

describe("admin order desk", () => {
  it("lists orders with counts and filters", async () => {
    const cookie = await adminCookie();
    const { orderNumber } = await placeOrder();
    await placeOrder({ customerName: "Second Person", customerPhone: "0700111222" });
    let response = await api("/api/admin/orders", { cookie });
    expect(response.status).toBe(200);
    const list = (await response.json()) as { orders: Record<string, unknown>[]; counts: Record<string, number> };
    expect(list.orders.length).toBe(2);
    expect(list.counts.pending_confirmation).toBe(2);
    expect(list.orders[0]).not.toHaveProperty("access_token");
    expect(list.orders[0]).toHaveProperty("trackingPath");
    response = await api(`/api/admin/orders?q=${orderNumber}`, { cookie });
    expect(((await response.json()) as { orders: unknown[] }).orders.length).toBe(1);
    response = await api(`/api/admin/orders?status=delivered`, { cookie });
    expect(((await response.json()) as { orders: unknown[] }).orders.length).toBe(0);
  });

  it("walks an order through confirm → payment details → proof → approve → dispatch → deliver", async () => {
    const cookie = await adminCookie();
    const { orderNumber, accessToken } = await placeOrder({ zone: "Other area" });

    // Nothing can be approved before confirmation.
    expect((await adminPatch(cookie, { orderNumber, action: "approve_payment", approvedReference: "ABC123" })).status).toBe(409);
    expect((await adminPatch(cookie, { orderNumber, action: "payment_details", paymentMethod: "MTN Mobile Money", accountNumber: "0771956299" })).status).toBe(409);

    const confirmed = await confirmOrder(cookie, orderNumber, { confirmedItemsTotal: 250000, deliveryFee: 35000, adminNote: "Extra delivery fee for Jinja." });
    expect(confirmed.response.status).toBe(200);
    expect(confirmed.body.order).toMatchObject({ status: "confirmed_pending_payment", confirmed_items_total: 250000, delivery_fee: 35000, delivery_fee_confirmed: true, final_total: 285000, admin_note: "Extra delivery fee for Jinja." });

    // Customer sees the confirmed total but no payment details yet.
    let customer = (await (await api(`/api/order?token=${accessToken}`)).json()) as { order: Record<string, unknown> };
    expect(customer.order).toMatchObject({ status: "confirmed_pending_payment", finalTotal: 285000, paymentDetails: null });

    // Send payment details.
    let response = await adminPatch(cookie, { orderNumber, action: "payment_details", paymentMethod: "MTN Mobile Money", accountName: "Gift Store UG", accountNumber: "0771 956 299", channel: "both", instructionsNote: "Send the screenshot after paying." });
    expect(response.status).toBe(200);
    customer = (await (await api(`/api/order?token=${accessToken}`)).json()) as { order: Record<string, unknown> };
    expect(customer.order.paymentDetails).toMatchObject({ method: "MTN Mobile Money", accountName: "Gift Store UG", accountNumber: "0771 956 299", reference: orderNumber, note: "Send the screenshot after paying." });

    // Customer uploads proof.
    const form = new FormData();
    form.set("token", accessToken);
    form.set("method", "MTN Mobile Money");
    form.set("reference", "MP251210.1234.A56789");
    form.set("proof", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])], "momo.png", { type: "image/png" }));
    response = await SELF.fetch(`${ORIGIN}/api/order/payment-proof`, { method: "POST", headers: { origin: ORIGIN }, body: form });
    expect(response.status).toBe(201);
    const proofKey = (await env.DB.prepare("SELECT payment_proof_key FROM orders WHERE order_number = ?").bind(orderNumber).first<{ payment_proof_key: string }>())!.payment_proof_key;
    expect(await env.PAYMENT_PROOFS!.head(proofKey)).not.toBeNull();

    // Admin can view the proof, the customer cannot cancel any more.
    response = await api(`/api/admin/payment-proof?order=${orderNumber}`, { cookie });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect((await api(`/api/admin/payment-proof?order=${orderNumber}`)).status).toBe(401);
    expect((await api("/api/order/cancel", { method: "POST", json: { token: accessToken } })).status).toBe(409);

    // Approve payment → receipt issued.
    response = await adminPatch(cookie, { orderNumber, action: "approve_payment", approvedMethod: "MTN Mobile Money", approvedReference: "MP251210.1234.A56789", approvedAmount: 285000 });
    expect(response.status).toBe(200);
    const approved = ((await response.json()) as { order: Record<string, unknown> }).order;
    expect(approved.status).toBe("payment_approved");
    expect(approved.receipt_number).toMatch(/^GSU-R-\d{6}-[A-Z0-9]{6}$/);
    expect(approved.receiptPath).toBe(`/receipt?token=${accessToken}`);

    // Totals are locked after approval.
    expect((await adminPatch(cookie, { orderNumber, action: "confirm", confirmedItemsTotal: 1 })).status).toBe(409);
    expect((await adminPatch(cookie, { orderNumber, action: "approve_payment", approvedReference: "AGAIN" })).status).toBe(409);

    // Receipt is available to the customer.
    response = await api(`/api/receipt?token=${accessToken}`);
    expect(response.status).toBe(200);
    const { receipt } = (await response.json()) as { receipt: Record<string, unknown> };
    expect(receipt).toMatchObject({ receiptNumber: approved.receipt_number, orderNumber, finalTotal: 285000, paymentMethod: "MTN Mobile Money", paymentReference: "MP251210.1234.A56789", paymentAmount: 285000 });

    // Dispatch and deliver.
    response = await adminPatch(cookie, { orderNumber, action: "dispatch", adminNote: "Rider Joseph is on the way." });
    expect(((await response.json()) as { order: Record<string, unknown> }).order.status).toBe("out_for_delivery");
    response = await adminPatch(cookie, { orderNumber, action: "deliver" });
    const delivered = ((await response.json()) as { order: Record<string, unknown>; events: unknown }).order;
    expect(delivered.status).toBe("delivered");
    expect(delivered.delivered_at).toBeTruthy();
    expect((delivered.events as { type: string }[]).map((e) => e.type)).toEqual(["created", "confirmed", "payment_details", "payment_proof", "payment_approved", "dispatched", "delivered"]);
    expect((await adminPatch(cookie, { orderNumber, action: "cancel", reason: "Too late" })).status).toBe(409);
  });

  it("supports cash on delivery: dispatch before payment, receipt after cash is received", async () => {
    const cookie = await adminCookie();
    const { orderNumber, accessToken } = await placeOrder({ payment: "Approved cash on delivery" });
    await confirmOrder(cookie, orderNumber);
    expect((await adminPatch(cookie, { orderNumber, action: "dispatch" })).status).toBe(409);
    let response = await adminPatch(cookie, { orderNumber, action: "payment_details", paymentMethod: "Cash on delivery", instructionsNote: "Have UGX 258,000 ready for the rider." });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { order: Record<string, unknown> }).order.cash_on_delivery_approved).toBe(true);
    response = await adminPatch(cookie, { orderNumber, action: "dispatch" });
    expect(response.status).toBe(200);
    response = await adminPatch(cookie, { orderNumber, action: "deliver" });
    expect(((await response.json()) as { order: Record<string, unknown> }).order.status).toBe("delivered");
    expect((await api(`/api/receipt?token=${accessToken}`)).status).toBe(409);
    response = await adminPatch(cookie, { orderNumber, action: "approve_payment", approvedMethod: "Cash on delivery", approvedReference: "Cash to rider", approvedAmount: 258000 });
    expect(response.status).toBe(200);
    const order = ((await response.json()) as { order: Record<string, unknown> }).order;
    expect(order.status).toBe("delivered");
    expect(order.receipt_number).toBeTruthy();
    expect((await api(`/api/receipt?token=${accessToken}`)).status).toBe(200);
  });

  it("cancels with a reason the customer can read", async () => {
    const cookie = await adminCookie();
    const { orderNumber, accessToken } = await placeOrder();
    expect((await adminPatch(cookie, { orderNumber, action: "cancel", reason: "" })).status).toBe(400);
    const response = await adminPatch(cookie, { orderNumber, action: "cancel", reason: "Cake flavour unavailable on that date" });
    expect(response.status).toBe(200);
    const customer = (await (await api(`/api/order?token=${accessToken}`)).json()) as { order: Record<string, unknown> };
    expect(customer.order).toMatchObject({ status: "cancelled", cancellationReason: "Cake flavour unavailable on that date", cancelledBy: "admin" });
  });

  it("returns a detail view with the event timeline and rejects unknown actions", async () => {
    const cookie = await adminCookie();
    const { orderNumber } = await placeOrder();
    await adminPatch(cookie, { orderNumber, action: "note", internalNote: "Regular customer", adminNote: "We will call you at 10am." });
    const response = await api(`/api/admin/order?order=${orderNumber}`, { cookie });
    const { order } = (await response.json()) as { order: Record<string, unknown> };
    expect(order).toMatchObject({ internal_note: "Regular customer", admin_note: "We will call you at 10am." });
    expect((order.events as unknown[]).length).toBe(2);
    expect((await adminPatch(cookie, { orderNumber, action: "explode" })).status).toBe(400);
    expect((await adminPatch(cookie, { orderNumber: "GSU-000000-ZZZZZZ", action: "confirm" })).status).toBe(404);
  });
});
