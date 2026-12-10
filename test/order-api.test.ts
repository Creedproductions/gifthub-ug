import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { api, ORIGIN, placeOrder, validOrder } from "./helpers";

describe("POST /api/order", () => {
  it("saves a valid order and returns a GSU reference and private link", async () => {
    const { response, orderNumber, accessToken, trackingPath } = await placeOrder();
    expect(response.status).toBe(201);
    expect(orderNumber).toMatch(/^GSU-\d{6}-[A-Z0-9]{6}$/);
    expect(accessToken).toMatch(/^[a-f0-9]{64}$/);
    expect(trackingPath).toBe(`/track?token=${accessToken}`);

    const row = await env.DB.prepare("SELECT * FROM orders WHERE order_number = ?").bind(orderNumber).first<Record<string, unknown>>();
    expect(row).toMatchObject({
      status: "pending_confirmation",
      customer_name: "Amina Test",
      customer_phone: "0771000111",
      recipient_phone: "+256700000222",
      delivery_zone: "Central Kampala",
      surprise: 1,
      payment_preference: "MTN Mobile Money",
      items_total: 120000 + 130000,
      delivery_fee: 8000,
      delivery_fee_confirmed: 1,
      final_total: 258000,
    });
    const items = JSON.parse(String(row!.items_json));
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ id: "birthday-bliss", package: "Signature", choice: "Chocolate", message: "Happy birthday!", quantity: 1 });
  });

  it("leaves the delivery fee unconfirmed for 'Other area'", async () => {
    const { response, orderNumber } = await placeOrder({ zone: "Other area" });
    expect(response.status).toBe(201);
    const row = await env.DB.prepare("SELECT delivery_fee, delivery_fee_confirmed FROM orders WHERE order_number = ?").bind(orderNumber).first();
    expect(row).toEqual({ delivery_fee: 0, delivery_fee_confirmed: 0 });
  });

  it("rejects tampered prices and unknown products", async () => {
    const order = validOrder();
    order.items[0].unitPrice = 1000;
    let response = await api("/api/order", { method: "POST", json: order });
    expect(response.status).toBe(409);
    expect(((await response.json()) as { error: string }).error).toMatch(/price/i);

    const bogus = validOrder();
    bogus.items = [{ ...bogus.items[0], id: "not-a-product" }];
    response = await api("/api/order", { method: "POST", json: bogus });
    expect(response.status).toBe(400);

    const badChoice = validOrder();
    badChoice.items = [{ ...badChoice.items[0], choice: "Pistachio" }];
    response = await api("/api/order", { method: "POST", json: badChoice });
    expect(response.status).toBe(400);
  });

  it("validates required customer, recipient and delivery fields", async () => {
    for (const [field, value, pattern] of [
      ["customerName", "", /your name/i],
      ["customerPhone", "123", /phone/i],
      ["recipientName", "", /recipient/i],
      ["zone", "Mars", /delivery area/i],
      ["address", "x", /address/i],
      ["date", "tomorrow", /date/i],
      ["payment", "Bitcoin", /payment method/i],
      ["items", [], /bag is empty/i],
    ] as const) {
      const response = await api("/api/order", { method: "POST", json: { ...validOrder(), [field]: value } });
      expect(response.status, field).toBe(400);
      expect(((await response.json()) as { error: string }).error, field).toMatch(pattern);
    }
  });

  it("rejects cross-origin submissions", async () => {
    const response = await SELF.fetch(`${ORIGIN}/api/order`, { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: JSON.stringify(validOrder()) });
    expect(response.status).toBe(403);
  });
});

describe("customer order access", () => {
  it("returns the public order by token and hides internals", async () => {
    const { accessToken, orderNumber } = await placeOrder();
    const response = await api(`/api/order?token=${accessToken}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const { order } = (await response.json()) as { order: Record<string, unknown> };
    expect(order.orderNumber).toBe(orderNumber);
    expect(order.status).toBe("pending_confirmation");
    expect(order.paymentDetails).toBeNull();
    expect(order).not.toHaveProperty("internal_note");
    expect(order).not.toHaveProperty("accessToken");
    expect((await api(`/api/order?token=${"0".repeat(64)}`)).status).toBe(404);
    expect((await api(`/api/order?token=short`)).status).toBe(400);
  });

  it("looks up an order by reference and either phone number", async () => {
    const { orderNumber, trackingPath } = await placeOrder();
    let response = await api("/api/order/lookup", { method: "POST", json: { orderNumber: orderNumber.toLowerCase(), phone: "0700 000 222" } });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { trackingPath: string }).trackingPath).toBe(trackingPath);
    response = await api("/api/order/lookup", { method: "POST", json: { orderNumber, phone: "0771000111" } });
    expect(response.status).toBe(200);
    response = await api("/api/order/lookup", { method: "POST", json: { orderNumber, phone: "0799999999" } });
    expect(response.status).toBe(404);
  });

  it("lets the customer cancel only before payment starts", async () => {
    const { accessToken } = await placeOrder();
    let response = await api("/api/order/cancel", { method: "POST", json: { token: accessToken, reason: "Changed my mind" } });
    expect(response.status).toBe(200);
    const { order } = (await response.json()) as { order: Record<string, unknown> };
    expect(order).toMatchObject({ status: "cancelled", cancellationReason: "Changed my mind", cancelledBy: "customer" });
    response = await api("/api/order/cancel", { method: "POST", json: { token: accessToken } });
    expect(response.status).toBe(409);
  });

  it("refuses payment proof before the order is confirmed", async () => {
    const { accessToken } = await placeOrder();
    const form = new FormData();
    form.set("token", accessToken);
    form.set("reference", "MP123456");
    form.set("proof", new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "proof.png", { type: "image/png" }));
    const response = await SELF.fetch(`${ORIGIN}/api/order/payment-proof`, { method: "POST", headers: { origin: ORIGIN }, body: form });
    expect(response.status).toBe(409);
  });

  it("serves no receipt before payment is approved", async () => {
    const { accessToken } = await placeOrder();
    expect((await api(`/api/receipt?token=${accessToken}`)).status).toBe(409);
  });
});

describe("static site", () => {
  it("still serves the storefront and marks private pages noindex", async () => {
    const home = await SELF.fetch(`${ORIGIN}/`);
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("Gift Store UG");
    for (const path of ["/admin", "/track", "/receipt"]) {
      const response = await SELF.fetch(`${ORIGIN}${path}`);
      expect(response.status, path).toBe(200);
      expect(response.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
    }
    expect((await SELF.fetch(`${ORIGIN}/api/nope`)).status).toBe(404);
    expect((await SELF.fetch(`${ORIGIN}/api/order`, { method: "DELETE" })).status).toBe(405);
  });
});

describe("legacy hostname", () => {
  it("redirects gifthubug.creedmotions.store permanently to the new host, keeping path and query", async () => {
    const response = await SELF.fetch("https://gifthubug.creedmotions.store/track?token=abc", { redirect: "manual" });
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe("http://example.com/track?token=abc");
  });
});
