import express from 'express';
import fs from 'fs';
import { db } from '../db/database.js';
import { verifyAuth, requireRole } from '../middleware/authMiddleware.js';
import { upload } from '../middleware/uploadMiddleware.js';
import { uploadToB2 } from '../services/b2Service.js';
import { syncInventoryToExcel } from '../services/excelService.js';

const router = express.Router();

// List Products (supports search, category filter, lowStock filter)
router.get('/', verifyAuth, (req, res) => {
  const { search, category, lowStock } = req.query;
  let sql = 'SELECT * FROM products WHERE 1=1';
  const params = [];

  if (search) {
    sql += ' AND (name LIKE ? OR sku LIKE ? OR barcode LIKE ?)';
    const term = `%${search.trim()}%`;
    params.push(term, term, term);
  }

  if (category && category !== 'All') {
    sql += ' AND category = ?';
    params.push(category);
  }

  if (lowStock === 'true') {
    sql += ' AND stock_qty <= min_stock_alert';
  }

  sql += ' ORDER BY name ASC';

  const products = db.prepare(sql).all(...params);

  // If cashier, we might hide raw cost_price if desired, or keep it depending on permissions
  const safeProducts = products.map(p => {
    if (req.user.role === 'cashier') {
      const { cost_price, ...rest } = p;
      return rest;
    }
    return p;
  });

  res.json({ products: safeProducts });
});

// Barcode / SKU Instant Lookup (for POS Scanner)
router.get('/lookup/:code', verifyAuth, (req, res) => {
  const { code } = req.params;
  const product = db.prepare('SELECT * FROM products WHERE barcode = ? OR sku = ?').get(code.trim(), code.trim());

  if (!product) {
    return res.status(404).json({ error: 'Product not found with this Barcode/SKU.' });
  }

  if (req.user.role === 'cashier') {
    delete product.cost_price;
  }

  res.json({ product });
});

// Get Categories List
router.get('/categories/list', verifyAuth, (req, res) => {
  const categories = db.prepare("SELECT DISTINCT category FROM products WHERE category != '' ORDER BY category ASC").all();
  res.json({ categories: categories.map(c => c.category) });
});

// Get Single Product Details & History
router.get('/:id', verifyAuth, (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) {
    return res.status(404).json({ error: 'Product not found.' });
  }
  res.json({ product });
});

// Create Product (with Image Upload & B2 Cloud Sync)
router.post('/', verifyAuth, requireRole('admin', 'manager'), upload.single('image'), async (req, res) => {
  try {
    const {
      name,
      sku,
      barcode,
      category,
      unit,
      cost_price,
      selling_price,
      gst_rate,
      hsn_code,
      stock_qty,
      min_stock_alert,
    } = req.body;

    if (!name || !sku || selling_price === undefined) {
      return res.status(400).json({ error: 'Product Name, SKU, and Selling Price are required.' });
    }

    const existing = db.prepare('SELECT id FROM products WHERE sku = ?').get(sku.trim());
    if (existing) {
      return res.status(400).json({ error: `SKU '${sku}' already exists.` });
    }

    let imageUrl = '';
    let b2Key = '';

    if (req.file) {
      // Keep the local image URL for reliable display (private B2 won't render direct links)
      imageUrl = `/uploads/${req.file.filename}`;

      // Upload backup copy to Backblaze B2 if configured (kept for cloud backup, not display)
      try {
        const fileBuffer = fs.readFileSync(req.file.path);
        const b2Result = await uploadToB2(fileBuffer, req.file.filename, req.file.mimetype, 'products');
        if (b2Result && b2Result.uploaded) {
          b2Key = b2Result.key;
        }
      } catch (b2Err) {
        console.warn('Backblaze B2 upload skipped/failed, keeping local image:', b2Err.message);
      }
    }

    const insertStmt = db.prepare(`
      INSERT INTO products (
        name, sku, barcode, category, unit, cost_price, selling_price, gst_rate, hsn_code, stock_qty, min_stock_alert, image_url, b2_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const result = insertStmt.run(
      name.trim(),
      sku.trim(),
      barcode ? barcode.trim() : sku.trim(),
      category ? category.trim() : 'General',
      unit ? unit.trim() : 'Pcs',
      parseFloat(cost_price || 0),
      parseFloat(selling_price || 0),
      parseFloat(gst_rate || 0),
      hsn_code ? hsn_code.trim() : '',
      parseFloat(stock_qty || 0),
      parseFloat(min_stock_alert || 5),
      imageUrl,
      b2Key
    );

    const productId = result.lastInsertRowid;

    // Log initial stock
    if (parseFloat(stock_qty) > 0) {
      db.prepare(`
        INSERT INTO stock_logs (product_id, change_qty, stock_after, reason, user_id, notes)
        VALUES (?, ?, ?, 'INITIAL', ?, 'Initial stock creation')
      `).run(productId, parseFloat(stock_qty), parseFloat(stock_qty), req.user.id);
    }

    // Refresh Excel inventory sheet asynchronously
    syncInventoryToExcel();

    const createdProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    res.status(201).json({ message: 'Product created successfully.', product: createdProduct });
  } catch (error) {
    console.error('Create product error:', error);
    res.status(500).json({ error: error.message || 'Failed to create product.' });
  }
});

// Update Product
router.put('/:id', verifyAuth, requireRole('admin', 'manager'), upload.single('image'), async (req, res) => {
  try {
    const { id } = req.params;
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    const {
      name,
      sku,
      barcode,
      category,
      unit,
      cost_price,
      selling_price,
      gst_rate,
      hsn_code,
      min_stock_alert,
    } = req.body;

    let imageUrl = existing.image_url;
    let b2Key = existing.b2_key;

    if (req.file) {
      // Keep the local image URL for reliable display (private B2 won't render direct links)
      imageUrl = `/uploads/${req.file.filename}`;
      try {
        const fileBuffer = fs.readFileSync(req.file.path);
        const b2Result = await uploadToB2(fileBuffer, req.file.filename, req.file.mimetype, 'products');
        if (b2Result && b2Result.uploaded) {
          b2Key = b2Result.key;
        }
      } catch (b2Err) {
        console.warn('Backblaze B2 upload skipped/failed:', b2Err.message);
      }
    }

    db.prepare(`
      UPDATE products SET
        name = ?,
        sku = ?,
        barcode = ?,
        category = ?,
        unit = ?,
        cost_price = ?,
        selling_price = ?,
        gst_rate = ?,
        hsn_code = ?,
        min_stock_alert = ?,
        image_url = ?,
        b2_key = ?,
        updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(
      name !== undefined ? name.trim() : existing.name,
      sku !== undefined ? sku.trim() : existing.sku,
      barcode !== undefined ? barcode.trim() : existing.barcode,
      category !== undefined ? category.trim() : existing.category,
      unit !== undefined ? unit.trim() : existing.unit,
      cost_price !== undefined ? parseFloat(cost_price) : existing.cost_price,
      selling_price !== undefined ? parseFloat(selling_price) : existing.selling_price,
      gst_rate !== undefined ? parseFloat(gst_rate) : existing.gst_rate,
      hsn_code !== undefined ? hsn_code.trim() : existing.hsn_code,
      min_stock_alert !== undefined ? parseFloat(min_stock_alert) : existing.min_stock_alert,
      imageUrl,
      b2Key,
      id
    );

    syncInventoryToExcel();

    const updated = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    res.json({ message: 'Product updated successfully.', product: updated });
  } catch (error) {
    console.error('Update product error:', error);
    res.status(500).json({ error: error.message || 'Failed to update product.' });
  }
});

// Adjust Stock (Restock, Damage, Correction)
router.post('/:id/adjust-stock', verifyAuth, requireRole('admin', 'manager'), (req, res) => {
  const { id } = req.params;
  const { change_qty, reason, notes } = req.body;

  if (change_qty === undefined || isNaN(change_qty)) {
    return res.status(400).json({ error: 'Valid adjustment quantity is required.' });
  }

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!product) {
    return res.status(404).json({ error: 'Product not found.' });
  }

  const qtyChange = parseFloat(change_qty);
  const newStock = Math.max(0, product.stock_qty + qtyChange);

  db.transaction(() => {
    db.prepare('UPDATE products SET stock_qty = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newStock, id);
    db.prepare(`
      INSERT INTO stock_logs (product_id, change_qty, stock_after, reason, user_id, notes)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(id, qtyChange, newStock, reason || 'ADJUSTMENT', req.user.id, notes || '');
  })();

  syncInventoryToExcel();

  res.json({
    message: 'Stock adjusted successfully.',
    product_id: id,
    previous_stock: product.stock_qty,
    new_stock: newStock,
  });
});

// Stock Logs History
router.get('/:id/logs', verifyAuth, (req, res) => {
  const logs = db.prepare(`
    SELECT l.*, u.full_name as user_name
    FROM stock_logs l
    LEFT JOIN users u ON l.user_id = u.id
    WHERE l.product_id = ?
    ORDER BY l.created_at DESC
    LIMIT 50
  `).all(req.params.id);

  res.json({ logs });
});

// Delete Product (Admin only)
router.delete('/:id', verifyAuth, requireRole('admin'), (req, res) => {
  const { id } = req.params;
  const product = db.prepare('SELECT id FROM products WHERE id = ?').get(id);
  if (!product) {
    return res.status(404).json({ error: 'Product not found.' });
  }

  // Remove dependent records within a transaction to avoid FK constraint failures
  db.transaction(() => {
    db.prepare('DELETE FROM sales_order_items WHERE product_id = ?').run(id);
    db.prepare('DELETE FROM stock_logs WHERE product_id = ?').run(id);
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
  })();

  syncInventoryToExcel();
  res.json({ message: 'Product deleted successfully.' });
});

export default router;
