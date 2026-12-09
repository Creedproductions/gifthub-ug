import { SELF } from "cloudflare:test";

export const ORIGIN = "http://example.com";

/** Each test gets its own client IP so the admin login lockout never leaks between tests. */
export let clientIp = "10.0.0.1";
export const useClientIp = (ip: string) => (clientIp = ip);
export const freshClientIp = () => useClientIp(`10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`);

export const api = (path: string, init: RequestInit & { json?: unknown; cookie?: string } = {}) => {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", clientIp);
  if (init.json !== undefined) headers.set("content-type", "application/json");
  if (init.method && init.method !== "GET") headers.set("origin", ORIGIN);
  if (init.cookie) headers.set("cookie", init.cookie);
  return SELF.fetch(`${ORIGIN}${path}`, { ...init, headers, body: init.json !== undefined ? JSON.stringify(init.json) : init.body });
};

export const validOrder = () => ({
  items: [
    { id: "birthday-bliss", name: "Birthday Bliss", package: "Signature", choice: "Chocolate", message: "Happy birthday!", quantity: 1, unitPrice: 85000 + 35000 },
    { id: "birthday-cupcake-box", name: "Birthday Cupcake Parade", package: "Simple", choice: "Vanilla", message: "", quantity: 2, unitPrice: 65000 },
  ],
  customerName: "Amina Test",
  customerPhone: "0771 000 111",
  customerEmail: "amina@example.com",
  recipientName: "Brian Test",
  recipientPhone: "+256700000222",
  zone: "Central Kampala",
  address: "Plot 12, Kampala Road, next to the pharmacy",
  date: "2026-12-24",
  notes: "Deliver after 2pm",
  surprise: true,
  payment: "MTN Mobile Money",
});

export async function placeOrder(overrides: Record<string, unknown> = {}) {
  const response = await api("/api/order", { method: "POST", json: { ...validOrder(), ...overrides } });
  const body = (await response.json()) as { orderNumber: string; accessToken: string; trackingPath: string; error?: string };
  return { response, ...body };
}

export async function adminCookie() {
  freshClientIp();
  const response = await api("/api/admin/login", { method: "POST", json: { password: "test-admin-password" } });
  if (response.status !== 200) throw new Error(`login failed: ${response.status}`);
  return response.headers.get("set-cookie")!.split(";")[0];
}

export const adminPatch = (cookie: string, json: Record<string, unknown>) => api("/api/admin/orders", { method: "PATCH", cookie, json });

export async function confirmOrder(cookie: string, orderNumber: string, extra: Record<string, unknown> = {}) {
  const response = await adminPatch(cookie, { orderNumber, action: "confirm", confirmedItemsTotal: 250000, deliveryFee: 8000, deliveryEta: "Tomorrow 2–5pm", ...extra });
  return { response, body: (await response.json()) as { order: Record<string, unknown>; error?: string } };
}
