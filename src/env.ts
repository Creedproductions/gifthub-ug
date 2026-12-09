export interface Env {
  DB: D1Database;
  PAYMENT_PROOFS?: R2Bucket;
  ASSETS: Fetcher;
  SITE_ORIGIN?: string;
  WHATSAPP_NUMBER?: string;
  ADMIN_PASSWORD?: string;
  ADMIN_SESSION_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
}
