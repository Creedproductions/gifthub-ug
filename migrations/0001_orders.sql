CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL UNIQUE,
  access_token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending_confirmation',
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT,
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  delivery_zone TEXT NOT NULL,
  delivery_address TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  delivery_notes TEXT,
  surprise INTEGER NOT NULL DEFAULT 0,
  payment_preference TEXT NOT NULL,
  items_json TEXT NOT NULL,
  items_total INTEGER NOT NULL DEFAULT 0,
  confirmed_items_total INTEGER NOT NULL DEFAULT 0,
  delivery_fee INTEGER NOT NULL DEFAULT 0,
  delivery_fee_confirmed INTEGER NOT NULL DEFAULT 0,
  final_total INTEGER NOT NULL DEFAULT 0,
  delivery_eta TEXT,
  admin_note TEXT,
  internal_note TEXT,
  payment_method TEXT,
  payment_account_name TEXT,
  payment_account_number TEXT,
  payment_reference TEXT,
  payment_instructions_note TEXT,
  payment_details_channel TEXT,
  payment_details_sent_at TEXT,
  payment_submission_method TEXT,
  payment_submission_reference TEXT,
  payment_proof_key TEXT,
  payment_proof_name TEXT,
  payment_proof_type TEXT,
  payment_proof_size INTEGER,
  payment_proof_uploaded_at TEXT,
  payment_approved_at TEXT,
  payment_approved_method TEXT,
  payment_approved_reference TEXT,
  payment_approved_amount INTEGER,
  cash_on_delivery_approved INTEGER NOT NULL DEFAULT 0,
  receipt_number TEXT UNIQUE,
  receipt_issued_at TEXT,
  cancellation_reason TEXT,
  cancelled_by TEXT,
  cancelled_at TEXT,
  dispatched_at TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_orders_status_updated ON orders (status, updated_at);
CREATE INDEX IF NOT EXISTS idx_orders_customer_phone ON orders (customer_phone);

CREATE TABLE IF NOT EXISTS order_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_number TEXT NOT NULL,
  type TEXT NOT NULL,
  detail TEXT,
  actor TEXT NOT NULL DEFAULT 'system',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_order_events_order ON order_events (order_number, created_at);

CREATE TABLE IF NOT EXISTS admin_login_attempts (
  key TEXT PRIMARY KEY,
  failures INTEGER NOT NULL DEFAULT 0,
  window_started_at INTEGER NOT NULL,
  blocked_until INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
