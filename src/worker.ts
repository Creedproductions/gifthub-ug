import type { Env } from "./env";
import { fail } from "./lib/http";
import * as admin from "./routes/admin";
import * as order from "./routes/order";

type Handler = (request: Request, env: Env) => Promise<Response> | Response;
const routes: Record<string, Partial<Record<string, Handler>>> = {
  "/api/order": { POST: order.createOrder, GET: order.getOrder },
  "/api/order/lookup": { POST: order.lookupOrder },
  "/api/order/cancel": { POST: order.cancelOrder },
  "/api/order/payment-proof": { POST: order.uploadPaymentProof },
  "/api/receipt": { GET: order.getReceipt },
  "/api/admin/login": { POST: admin.login },
  "/api/admin/logout": { POST: admin.logout },
  "/api/admin/session": { GET: admin.session },
  "/api/admin/orders": { GET: admin.listOrders, PATCH: admin.updateOrder },
  "/api/admin/order": { GET: admin.getOrderDetail },
  "/api/admin/payment-proof": { GET: admin.paymentProof },
};

const NO_INDEX_PATHS = new Set(["/admin", "/track", "/receipt"]);
/** Former hostnames: permanently redirected to the canonical site so old links and search results keep working. */
const LEGACY_HOSTS = new Set(["gifthubug.creedmotions.store", "www.gifthubug.creedmotions.store"]);

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (LEGACY_HOSTS.has(url.hostname)) {
      const target = new URL(url.pathname + url.search, env.SITE_ORIGIN || "https://giftstoreug.creedmotions.store");
      return Response.redirect(target.toString(), 301);
    }
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (path.startsWith("/api/")) {
      const route = routes[path];
      if (!route) return fail("Not found.", 404);
      const handler = route[request.method];
      if (!handler) return fail("Method not allowed.", 405, { headers: { allow: Object.keys(route).join(", ") } });
      try {
        return await handler(request, env);
      } catch (error) {
        console.error(path, error instanceof Error ? error.message : error);
        return fail("Something went wrong on our side. Please try again.", 500);
      }
    }
    const response = await env.ASSETS.fetch(request);
    if (NO_INDEX_PATHS.has(path) && response.ok) {
      const headers = new Headers(response.headers);
      headers.set("x-robots-tag", "noindex, nofollow");
      headers.set("cache-control", "private, no-store, max-age=0");
      headers.set("referrer-policy", "no-referrer");
      return new Response(response.body, { status: response.status, headers });
    }
    return response;
  },
} satisfies ExportedHandler<Env>;
