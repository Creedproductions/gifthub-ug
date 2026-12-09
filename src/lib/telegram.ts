import type { Env } from "../env";

export async function notifyTelegram(env: Env, message: string) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  try {
    const stamp = new Intl.DateTimeFormat("en-UG", { timeZone: "Africa/Kampala", dateStyle: "medium", timeStyle: "short" }).format(new Date());
    const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: `🕒 ${stamp} · Kampala\n${message}`.slice(0, 3900), disable_web_page_preview: true }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
