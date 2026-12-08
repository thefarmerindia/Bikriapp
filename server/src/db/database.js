import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import bcrypt from 'bcryptjs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from the root project directory (two levels up from src/db/)
dotenv.config({ path: path.join(__dirname, '../../../.env') });
dotenv.config({ path: path.join(__dirname, '../../.env'), override: true });


const dataDir = path.join(__dirname, '../../data');
const excelDir = path.join(dataDir, 'excel_ledgers');
const uploadsDir = path.join(dataDir, 'uploads');

if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
if (!fs.existsSync(excelDir)) fs.mkdirSync(excelDir, { recursive: true });
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const dbPath = path.join(dataDir, 'pos_store.db');
const db = new Database(dbPath);

// Enable WAL mode for high concurrency & durability
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'cashier', -- 'admin', 'manager', 'cashier'
      pin TEXT NOT NULL DEFAULT '0000',
      active INTEGER NOT NULL DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      sku TEXT UNIQUE NOT NULL,
      barcode TEXT,
      category TEXT NOT NULL DEFAULT 'General',
      unit TEXT NOT NULL DEFAULT 'Pcs',
      cost_price REAL NOT NULL DEFAULT 0.0,
      selling_price REAL NOT NULL DEFAULT 0.0,
      gst_rate REAL NOT NULL DEFAULT 0.0, -- e.g. 0, 5, 12, 18, 28 (%)
      hsn_code TEXT DEFAULT '',
      stock_qty REAL NOT NULL DEFAULT 0.0,
      min_stock_alert REAL NOT NULL DEFAULT 5.0,
      image_url TEXT DEFAULT '',
      b2_key TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sales_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT UNIQUE NOT NULL,
      user_id INTEGER,
      customer_name TEXT DEFAULT 'Walk-in Customer',
      customer_phone TEXT DEFAULT '',
      customer_gstin TEXT DEFAULT '',
      subtotal REAL NOT NULL DEFAULT 0.0,
      discount_amount REAL NOT NULL DEFAULT 0.0,
      gst_amount REAL NOT NULL DEFAULT 0.0,
      grand_total REAL NOT NULL DEFAULT 0.0,
      total_cost REAL NOT NULL DEFAULT 0.0,
      payment_mode TEXT NOT NULL DEFAULT 'CASH', -- 'CASH', 'ONLINE', 'CARD', 'SPLIT'
      cash_tendered REAL DEFAULT 0.0,
      change_returned REAL DEFAULT 0.0,
      online_amount REAL DEFAULT 0.0,
      notes TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'COMPLETED', -- 'COMPLETED', 'CANCELLED'
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users (id)
    );

    CREATE TABLE IF NOT EXISTS sales_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      product_name TEXT NOT NULL,
      sku TEXT NOT NULL,
      unit_cost_price REAL NOT NULL DEFAULT 0.0,
      unit_selling_price REAL NOT NULL DEFAULT 0.0,
      final_unit_price REAL NOT NULL DEFAULT 0.0,
      quantity REAL NOT NULL DEFAULT 1.0,
      gst_rate REAL NOT NULL DEFAULT 0.0,
      gst_amount REAL NOT NULL DEFAULT 0.0,
      total_amount REAL NOT NULL DEFAULT 0.0,
      FOREIGN KEY (order_id) REFERENCES sales_orders (id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products (id)
    );

    CREATE TABLE IF NOT EXISTS expenses_incomes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL, -- 'EXPENSE', 'INCOME'
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_mode TEXT NOT NULL DEFAULT 'CASH',
      description TEXT DEFAULT '',
      receipt_image_url TEXT DEFAULT '',
      user_id INTEGER,
      entry_date DATE DEFAULT (DATE('now')),
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users (id)
    );

    CREATE TABLE IF NOT EXISTS stock_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL,
      change_qty REAL NOT NULL,
      stock_after REAL NOT NULL,
      reason TEXT NOT NULL, -- 'SALE', 'RESTOCK', 'ADJUSTMENT', 'DAMAGE', 'RETURN', 'INITIAL'
      ref_id TEXT DEFAULT '',
      user_id INTEGER,
      notes TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (product_id) REFERENCES products (id),
      FOREIGN KEY (user_id) REFERENCES users (id)
    );

    CREATE TABLE IF NOT EXISTS store_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      store_name TEXT NOT NULL DEFAULT 'Retail Pro Store',
      tagline TEXT DEFAULT 'Quality Products & Quick Service',
      address TEXT DEFAULT '123 Market Street, Main City',
      phone TEXT DEFAULT '+91 9876543210',
      email TEXT DEFAULT 'store@example.com',
      gstin TEXT DEFAULT '27AAAAA0000A1Z5',
      currency_symbol TEXT DEFAULT '₹',
      invoice_prefix TEXT DEFAULT 'INV',
      thermal_width TEXT DEFAULT '80mm',
      b2_bucket TEXT DEFAULT '',
      b2_endpoint TEXT DEFAULT '',
      b2_key_id TEXT DEFAULT '',
      b2_app_key TEXT DEFAULT '',
      b2_enabled INTEGER DEFAULT 0,
      auto_backup_enabled INTEGER DEFAULT 1,
      logo_url TEXT DEFAULT '',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  // Migrations for existing databases (tables created before a column was added)
  const settingsColumns = db.prepare('PRAGMA table_info(store_settings)').all().map(c => c.name);
  if (!settingsColumns.includes('logo_url')) {
    db.exec('ALTER TABLE store_settings ADD COLUMN logo_url TEXT DEFAULT \'\'');
  }

  // Ensure default store settings exist
  const existingSettings = db.prepare('SELECT id FROM store_settings WHERE id = 1').get();
  if (!existingSettings) {
    // Auto-read B2 credentials from environment variables
    const b2KeyId  = process.env.B2_KEY_ID  || '';
    const b2AppKey = process.env.B2_APP_KEY  || '';
    const b2Enabled = (b2KeyId && b2AppKey) ? 1 : 0;
    // Default endpoint; will be auto-corrected by setup-b2 script or Settings UI
    const b2Endpoint = process.env.B2_ENDPOINT || 's3.us-west-004.backblazeb2.com';
    const b2Bucket   = process.env.B2_BUCKET   || '';

    db.prepare(`
      INSERT INTO store_settings (id, store_name, tagline, address, phone, email, gstin, currency_symbol, invoice_prefix, thermal_width, b2_key_id, b2_app_key, b2_endpoint, b2_bucket, b2_enabled)
      VALUES (1, 'Apex SuperStore', 'Your Trusted Daily Mart', 'Shop 42, Downtown Commercial Complex', '+91 98765 43210', 'apex.store@example.com', '27AABCU9603R1ZM', '₹', 'APX', '80mm', ?, ?, ?, ?, ?)
    `).run(b2KeyId, b2AppKey, b2Endpoint, b2Bucket, b2Enabled);

    if (b2Enabled) {
      console.log('🌩️  Backblaze B2 credentials loaded from environment variables.');
    }
  } else {
    // If existing settings have no B2 key but env has one, auto-update
    const s = existingSettings;
    const b2KeyId  = process.env.B2_KEY_ID  || '';
    const b2AppKey = process.env.B2_APP_KEY  || '';
    if (b2KeyId && b2AppKey) {
      const currentSettings = db.prepare('SELECT b2_key_id, b2_app_key FROM store_settings WHERE id = 1').get();
      if (!currentSettings.b2_key_id || currentSettings.b2_key_id !== b2KeyId) {
        const b2Endpoint = process.env.B2_ENDPOINT || 's3.us-west-004.backblazeb2.com';
        const b2Bucket   = process.env.B2_BUCKET   || currentSettings.b2_bucket || '';
        db.prepare(`
          UPDATE store_settings SET b2_key_id = ?, b2_app_key = ?, b2_endpoint = CASE WHEN b2_endpoint = '' THEN ? ELSE b2_endpoint END, b2_bucket = CASE WHEN b2_bucket = '' THEN ? ELSE b2_bucket END, b2_enabled = 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1
        `).run(b2KeyId, b2AppKey, b2Endpoint, b2Bucket);
        console.log('🌩️  Backblaze B2 credentials updated from environment variables.');
      }
    }
  }


  // Seed default admin and cashier if none exist
  const adminExists = db.prepare('SELECT id FROM users WHERE username = ?').get('admin');
  if (!adminExists) {
    const adminHash = bcrypt.hashSync('admin123', 10);
    db.prepare(`
      INSERT INTO users (username, password_hash, full_name, role, pin)
      VALUES (?, ?, ?, ?, ?)
    `).run('admin', adminHash, 'Store Administrator', 'admin', '1234');
  }

  const cashierExists = db.prepare('SELECT id FROM users WHERE username = ?').get('cashier');
  if (!cashierExists) {
    const cashierHash = bcrypt.hashSync('cashier123', 10);
    db.prepare(`
      INSERT INTO users (username, password_hash, full_name, role, pin)
      VALUES (?, ?, ?, ?, ?)
    `).run('cashier', cashierHash, 'Front Cashier', 'cashier', '0000');
  }

  // Seed initial sample inventory items if table is empty
  const productCount = db.prepare('SELECT COUNT(*) as count FROM products').get().count;
  if (productCount === 0) {
    const sampleProducts = [
      { name: 'Organic Almond Milk 1L', sku: 'ALM-101', barcode: '8901234001', category: 'Beverages', unit: 'Pcs', cost_price: 180, selling_price: 240, gst_rate: 5, stock_qty: 35, min_stock_alert: 10 },
      { name: 'Premium Arabica Coffee Beans 500g', sku: 'COF-202', barcode: '8901234002', category: 'Beverages', unit: 'Pcs', cost_price: 350, selling_price: 520, gst_rate: 18, stock_qty: 24, min_stock_alert: 8 },
      { name: 'Whole Wheat Bread 400g', sku: 'BRD-303', barcode: '8901234003', category: 'Bakery', unit: 'Pcs', cost_price: 32, selling_price: 45, gst_rate: 0, stock_qty: 18, min_stock_alert: 10 },
      { name: 'Cold Pressed Coconut Oil 500ml', sku: 'OIL-404', barcode: '8901234004', category: 'Grocery', unit: 'Pcs', cost_price: 160, selling_price: 220, gst_rate: 5, stock_qty: 40, min_stock_alert: 12 },
      { name: 'Dark Chocolate Bar 70% 100g', sku: 'CHO-505', barcode: '8901234005', category: 'Confectionery', unit: 'Pcs', cost_price: 85, selling_price: 130, gst_rate: 18, stock_qty: 50, min_stock_alert: 15 },
      { name: 'Green Tea Bags 25s Pack', sku: 'TEA-606', barcode: '8901234006', category: 'Beverages', unit: 'Box', cost_price: 110, selling_price: 165, gst_rate: 5, stock_qty: 28, min_stock_alert: 10 },
      { name: 'Handcrafted Olive Oil Soap', sku: 'SOP-707', barcode: '8901234007', category: 'Personal Care', unit: 'Pcs', cost_price: 55, selling_price: 95, gst_rate: 18, stock_qty: 15, min_stock_alert: 5 },
      { name: 'Cashew Nuts Grade W240 250g', sku: 'NUT-808', barcode: '8901234008', category: 'Dry Fruits', unit: 'Pcs', cost_price: 210, selling_price: 290, gst_rate: 12, stock_qty: 20, min_stock_alert: 6 }
    ];

    const insertProduct = db.prepare(`
      INSERT INTO products (name, sku, barcode, category, unit, cost_price, selling_price, gst_rate, stock_qty, min_stock_alert)
      VALUES (@name, @sku, @barcode, @category, @unit, @cost_price, @selling_price, @gst_rate, @stock_qty, @min_stock_alert)
    `);

    const insertLog = db.prepare(`
      INSERT INTO stock_logs (product_id, change_qty, stock_after, reason, notes)
      VALUES (?, ?, ?, 'INITIAL', 'Initial stock seed')
    `);

    db.transaction(() => {
      for (const p of sampleProducts) {
        const info = insertProduct.run(p);
        insertLog.run(info.lastInsertRowid, p.stock_qty, p.stock_qty);
      }
    })();
  }
}

export { db, excelDir, uploadsDir, dataDir };
