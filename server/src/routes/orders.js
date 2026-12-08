import express from 'express';
import { db } from '../db/database.js';
import { verifyAuth, requireRole } from '../middleware/authMiddleware.js';
import { appendSaleToExcel } from '../services/excelService.js';

const router = express.Router();

/** Money here is still float (the prototype's schema uses REAL). Round at the
 *  boundary so stored values are at least stable to the paise. The platform
 *  rebuild uses integer paise and does not need this. */
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Generate sequential invoice number based on store settings and date
 */
function generateInvoiceNumber() {
  const settings = db.prepare('SELECT invoice_prefix FROM store_settings WHERE id = 1').get();
  const prefix = (settings && settings.invoice_prefix) ? settings.invoice_prefix : 'INV';
  
  const today = new Date();
  const dateStr = today.toISOString().slice(0, 10).replace(/-/g, ''); // YYYYMMDD
  
  // Find highest invoice number for today
  const pattern = `${prefix}-${dateStr}-%`;
  const latest = db.prepare('SELECT invoice_no FROM sales_orders WHERE invoice_no LIKE ? ORDER BY id DESC LIMIT 1').get(pattern);

  let sequence = 1;
  if (latest && latest.invoice_no) {
    const parts = latest.invoice_no.split('-');
    if (parts.length >= 3) {
      const lastSeq = parseInt(parts[2], 10);
      if (!isNaN(lastSeq)) sequence = lastSeq + 1;
    }
  }

  return `${prefix}-${dateStr}-${String(sequence).padStart(4, '0')}`;
}

// Create New Sales Order / POS Checkout
router.post('/', verifyAuth, (req, res) => {
  try {
    const {
      customer_name,
      customer_phone,
      customer_gstin,
      items, // array of { product_id, quantity, unit_selling_price, final_unit_price, gst_rate }
      subtotal,
      discount_amount,
      gst_amount,
      grand_total,
      payment_mode, // CASH, ONLINE, CARD, SPLIT
      cash_tendered,
      change_returned,
      online_amount,
      notes
    } = req.body;

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Cart cannot be empty.' });
    }

    const invoiceNo = generateInvoiceNumber();
    let totalCost = 0;

    // Run order creation and inventory deduction in a strict SQLite transaction
    const executeCheckout = db.transaction(() => {
      // 1. Validate items and compute costs
      const processedItems = [];

      for (const item of items) {
        const product = db.prepare('SELECT * FROM products WHERE id = ?').get(item.product_id);
        if (!product) {
          throw new Error(`Product with ID ${item.product_id} no longer exists.`);
        }

        const qty = parseFloat(item.quantity) || 1;
        if (product.stock_qty < qty) {
          throw new Error(`Insufficient stock for "${product.name}". Available: ${product.stock_qty}, Requested: ${qty}`);
        }

        const unitCost = product.cost_price || 0;
        const lineCost = unitCost * qty;
        totalCost += lineCost;

        const unitPrice = parseFloat(item.final_unit_price !== undefined ? item.final_unit_price : item.unit_selling_price || product.selling_price);
        const itemGstRate = parseFloat(item.gst_rate !== undefined ? item.gst_rate : product.gst_rate || 0);
        
        // Calculate item GST amount
        const lineTotalWithoutTax = (unitPrice * qty) / (1 + (itemGstRate / 100));
        const lineTax = (unitPrice * qty) - lineTotalWithoutTax;

        processedItems.push({
          product_id: product.id,
          product_name: product.name,
          sku: product.sku,
          unit_cost_price: unitCost,
          unit_selling_price: product.selling_price,
          final_unit_price: unitPrice,
          quantity: qty,
          gst_rate: itemGstRate,
          gst_amount: lineTax,
          total_amount: unitPrice * qty
        });

        // 2. Deduct product inventory
        const newStock = product.stock_qty - qty;
        db.prepare('UPDATE products SET stock_qty = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newStock, product.id);

        // 3. Record stock log
        db.prepare(`
          INSERT INTO stock_logs (product_id, change_qty, stock_after, reason, ref_id, user_id, notes)
          VALUES (?, ?, ?, 'SALE', ?, ?, ?)
        `).run(product.id, -qty, newStock, invoiceNo, req.user.id, `Sale via Invoice ${invoiceNo}`);
      }

      // 3b. Recompute every amount from the line items the server just validated.
      //
      // The client's figures are a CHECKSUM to compare against, never a value to
      // store. Previously req.body.grand_total was written straight to the database,
      // so a modified client could post 1 rupee for a 10,000 rupee cart and the
      // server would record the sale, deduct the stock and print the invoice.
      const serverGross = processedItems.reduce((n, it) => n + it.total_amount, 0);
      const serverGst = processedItems.reduce((n, it) => n + it.gst_amount, 0);
      const serverDiscount = Math.max(0, parseFloat(discount_amount) || 0);

      if (serverDiscount > serverGross) {
        throw new Error('Discount cannot be greater than the value of the cart.');
      }

      const serverGrand = round2(serverGross - serverDiscount);
      const serverSubtotal = round2(serverGross);
      const claimedGrand = parseFloat(grand_total);

      // A paise of float drift is expected; anything larger means the client and
      // the server disagree about what this sale costs, and we do not guess.
      if (Number.isFinite(claimedGrand) && Math.abs(claimedGrand - serverGrand) > 0.05) {
        const err = new Error(
          `Total mismatch: this device computed ₹${claimedGrand.toFixed(2)} but the ` +
          `server computed ₹${serverGrand.toFixed(2)} from the same items. ` +
          `The sale was not recorded.`
        );
        err.statusCode = 422;
        throw err;
      }

      // 4. Insert into sales_orders
      const insertOrder = db.prepare(`
        INSERT INTO sales_orders (
          invoice_no, user_id, customer_name, customer_phone, customer_gstin,
          subtotal, discount_amount, gst_amount, grand_total, total_cost,
          payment_mode, cash_tendered, change_returned, online_amount, notes, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED')
      `);

      const orderResult = insertOrder.run(
        invoiceNo,
        req.user.id,
        customer_name ? customer_name.trim() : 'Walk-in Customer',
        customer_phone ? customer_phone.trim() : '',
        customer_gstin ? customer_gstin.trim() : '',
        serverSubtotal,
        round2(serverDiscount),
        round2(serverGst),
        serverGrand,
        round2(totalCost || 0),
        payment_mode || 'CASH',
        parseFloat(cash_tendered || 0),
        parseFloat(change_returned || 0),
        parseFloat(online_amount || 0),
        notes ? notes.trim() : ''
      );

      const orderId = orderResult.lastInsertRowid;

      // 5. Insert order items
      const insertItem = db.prepare(`
        INSERT INTO sales_order_items (
          order_id, product_id, product_name, sku,
          unit_cost_price, unit_selling_price, final_unit_price,
          quantity, gst_rate, gst_amount, total_amount
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const pItem of processedItems) {
        insertItem.run(
          orderId,
          pItem.product_id,
          pItem.product_name,
          pItem.sku,
          pItem.unit_cost_price,
          pItem.unit_selling_price,
          pItem.final_unit_price,
          pItem.quantity,
          pItem.gst_rate,
          pItem.gst_amount,
          pItem.total_amount
        );
      }

      return { orderId, invoiceNo, processedItems, totalCost };
    });

    const txResult = executeCheckout();

    // Fetch complete newly created order record
    const createdOrder = db.prepare(`
      SELECT s.*, u.full_name as cashier_name
      FROM sales_orders s
      LEFT JOIN users u ON s.user_id = u.id
      WHERE s.id = ?
    `).get(txResult.orderId);

    // Asynchronously log to Excel files (Sales_Register.xlsx and Itemized_Sales.xlsx)
    appendSaleToExcel(createdOrder, txResult.processedItems, req.user.full_name || 'Cashier');

    // Return complete invoice bundle to frontend
    res.status(201).json({
      message: 'Order completed successfully.',
      order: createdOrder,
      items: txResult.processedItems
    });
  } catch (error) {
    console.error('Order creation error:', error);
    res
      .status(error.statusCode || 400)
      .json({ error: error.message || 'Failed to complete order checkout.' });
  }
});

// Get Order History / Sales Register
router.get('/', verifyAuth, (req, res) => {
  const { startDate, endDate, search, payment_mode, limit = 50, offset = 0 } = req.query;
  let sql = `
    SELECT s.*, u.full_name as cashier_name
    FROM sales_orders s
    LEFT JOIN users u ON s.user_id = u.id
    WHERE 1=1
  `;
  const params = [];

  if (startDate && endDate) {
    sql += ' AND DATE(s.created_at) BETWEEN ? AND ?';
    params.push(startDate, endDate);
  }

  if (payment_mode && payment_mode !== 'ALL') {
    sql += ' AND s.payment_mode = ?';
    params.push(payment_mode);
  }

  if (search) {
    sql += ' AND (s.invoice_no LIKE ? OR s.customer_name LIKE ? OR s.customer_phone LIKE ?)';
    const term = `%${search.trim()}%`;
    params.push(term, term, term);
  }

  sql += ' ORDER BY s.created_at DESC LIMIT ? OFFSET ?';
  params.push(parseInt(limit), parseInt(offset));

  const orders = db.prepare(sql).all(...params);

  // If cashier role, hide internal total_cost
  const safeOrders = orders.map(o => {
    if (req.user.role === 'cashier') {
      const { total_cost, ...rest } = o;
      return rest;
    }
    return o;
  });

  res.json({ orders: safeOrders });
});

// Get Single Order Details & Line Items
router.get('/:id', verifyAuth, (req, res) => {
  const order = db.prepare(`
    SELECT s.*, u.full_name as cashier_name
    FROM sales_orders s
    LEFT JOIN users u ON s.user_id = u.id
    WHERE s.id = ? OR s.invoice_no = ?
  `).get(req.params.id, req.params.id);

  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }

  const items = db.prepare('SELECT * FROM sales_order_items WHERE order_id = ?').all(order.id);

  const safeItems = items.map(item => {
    if (req.user.role === 'cashier') {
      const { unit_cost_price, ...rest } = item;
      return rest;
    }
    return item;
  });

  if (req.user.role === 'cashier') {
    delete order.total_cost;
  }

  res.json({ order, items: safeItems });
});

// Cancel Order / Return (Restores Stock)
router.post('/:id/cancel', verifyAuth, requireRole('admin', 'manager'), (req, res) => {
  const { id } = req.params;
  const { reason } = req.body;

  const order = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(id);
  if (!order) {
    return res.status(404).json({ error: 'Order not found.' });
  }

  if (order.status === 'CANCELLED') {
    return res.status(400).json({ error: 'Order is already cancelled.' });
  }

  const items = db.prepare('SELECT * FROM sales_order_items WHERE order_id = ?').all(id);

  db.transaction(() => {
    // 1. Mark order as CANCELLED
    db.prepare('UPDATE sales_orders SET status = "CANCELLED" WHERE id = ?').run(id);

    // 2. Restore inventory and log
    for (const item of items) {
      const prod = db.prepare('SELECT stock_qty FROM products WHERE id = ?').get(item.product_id);
      if (prod) {
        const restoredStock = prod.stock_qty + item.quantity;
        db.prepare('UPDATE products SET stock_qty = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(restoredStock, item.product_id);
        db.prepare(`
          INSERT INTO stock_logs (product_id, change_qty, stock_after, reason, ref_id, user_id, notes)
          VALUES (?, ?, ?, 'RETURN', ?, ?, ?)
        `).run(item.product_id, item.quantity, restoredStock, order.invoice_no, req.user.id, `Order Cancelled: ${reason || 'Customer Return'}`);
      }
    }
  })();

  res.json({ message: 'Order cancelled and stock restored successfully.' });
});

export default router;
