import express from 'express';
import { db } from '../db/database.js';
import { verifyAuth, requireRole } from '../middleware/authMiddleware.js';

const router = express.Router();

// Store Dashboard KPIs & Summary
router.get('/dashboard', verifyAuth, (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  const thisMonthPrefix = today.slice(0, 7); // YYYY-MM

  // 1. Today's metrics
  const todaySales = db.prepare(`
    SELECT 
      COUNT(id) as total_bills,
      COALESCE(SUM(grand_total), 0) as total_revenue,
      COALESCE(SUM(total_cost), 0) as total_cost,
      COALESCE(SUM(gst_amount), 0) as total_gst,
      COALESCE(SUM(discount_amount), 0) as total_discount
    FROM sales_orders 
    WHERE DATE(created_at) = ? AND status = 'COMPLETED'
  `).get(today);

  // 2. Month's metrics
  const monthSales = db.prepare(`
    SELECT 
      COUNT(id) as total_bills,
      COALESCE(SUM(grand_total), 0) as total_revenue,
      COALESCE(SUM(total_cost), 0) as total_cost,
      COALESCE(SUM(gst_amount), 0) as total_gst
    FROM sales_orders 
    WHERE strftime('%Y-%m', created_at) = ? AND status = 'COMPLETED'
  `).get(thisMonthPrefix);

  // 3. Month's Expenses and Other Income
  const monthExpenses = db.prepare(`
    SELECT 
      COALESCE(SUM(CASE WHEN type = 'EXPENSE' THEN amount ELSE 0 END), 0) as total_expense,
      COALESCE(SUM(CASE WHEN type = 'INCOME' THEN amount ELSE 0 END), 0) as other_income
    FROM expenses_incomes
    WHERE strftime('%Y-%m', entry_date) = ?
  `).get(thisMonthPrefix);

  // 4. Payment method distribution (This Month)
  const paymentBreakdown = db.prepare(`
    SELECT payment_mode, COUNT(*) as count, SUM(grand_total) as amount
    FROM sales_orders
    WHERE strftime('%Y-%m', created_at) = ? AND status = 'COMPLETED'
    GROUP BY payment_mode
  `).all(thisMonthPrefix);

  // 5. Stock overview & valuation
  const inventoryStats = db.prepare(`
    SELECT 
      COUNT(id) as total_products,
      COALESCE(SUM(stock_qty), 0) as total_units,
      COALESCE(SUM(stock_qty * cost_price), 0) as total_stock_value_cost,
      COALESCE(SUM(stock_qty * selling_price), 0) as total_stock_value_mrp,
      COUNT(CASE WHEN stock_qty <= min_stock_alert THEN 1 END) as low_stock_count,
      COUNT(CASE WHEN stock_qty <= 0 THEN 1 END) as out_of_stock_count
    FROM products
  `).get();

  // 6. Top 5 selling items this month
  const topProducts = db.prepare(`
    SELECT 
      soi.product_name,
      soi.sku,
      SUM(soi.quantity) as total_qty_sold,
      SUM(soi.total_amount) as total_revenue
    FROM sales_order_items soi
    JOIN sales_orders so ON soi.order_id = so.id
    WHERE strftime('%Y-%m', so.created_at) = ? AND so.status = 'COMPLETED'
    GROUP BY soi.product_id
    ORDER BY total_qty_sold DESC
    LIMIT 5
  `).all(thisMonthPrefix);

  // 7. Low stock products alert list
  const lowStockProducts = db.prepare(`
    SELECT id, name, sku, category, stock_qty, min_stock_alert, unit, selling_price
    FROM products
    WHERE stock_qty <= min_stock_alert
    ORDER BY stock_qty ASC
    LIMIT 10
  `).all();

  // Calculate Net Profit: (Month Revenue - Month COGS) - Month Expenses + Other Income
  const monthGrossProfit = monthSales.total_revenue - monthSales.total_cost;
  const monthNetProfit = monthGrossProfit - monthExpenses.total_expense + monthExpenses.other_income;

  const todayGrossProfit = todaySales.total_revenue - todaySales.total_cost;

  res.json({
    today: {
      ...todaySales,
      gross_profit: req.user.role === 'cashier' ? null : todayGrossProfit,
    },
    month: {
      ...monthSales,
      total_expense: monthExpenses.total_expense,
      other_income: monthExpenses.other_income,
      gross_profit: req.user.role === 'cashier' ? null : monthGrossProfit,
      net_profit: req.user.role === 'cashier' ? null : monthNetProfit,
    },
    paymentBreakdown,
    inventory: {
      ...inventoryStats,
      total_stock_value_cost: req.user.role === 'cashier' ? null : inventoryStats.total_stock_value_cost,
    },
    topProducts,
    lowStockProducts
  });
});

// Sales Trends (Daily aggregation for last 14 or 30 days)
router.get('/sales-trend', verifyAuth, (req, res) => {
  const days = parseInt(req.query.days || '14', 10);

  const trend = db.prepare(`
    SELECT 
      DATE(created_at) as date,
      COUNT(id) as bills_count,
      SUM(grand_total) as revenue,
      SUM(total_cost) as cogs,
      SUM(gst_amount) as gst
    FROM sales_orders
    WHERE created_at >= DATE('now', '-' || ? || ' days') AND status = 'COMPLETED'
    GROUP BY DATE(created_at)
    ORDER BY DATE(created_at) ASC
  `).all(days);

  const safeTrend = trend.map(t => {
    const profit = (t.revenue || 0) - (t.cogs || 0);
    return {
      date: t.date,
      bills_count: t.bills_count,
      revenue: t.revenue,
      profit: req.user.role === 'cashier' ? null : profit,
      gst: t.gst
    };
  });

  res.json({ trend: safeTrend });
});

// GST Tax Filing Summary Report
router.get('/gst-summary', verifyAuth, requireRole('admin', 'manager'), (req, res) => {
  const { month, year } = req.query;
  const targetPrefix = `${year || new Date().getFullYear()}-${String(month || new Date().getMonth() + 1).padStart(2, '0')}`;

  const summary = db.prepare(`
    SELECT 
      COUNT(id) as total_invoices,
      COALESCE(SUM(subtotal), 0) as total_taxable_value,
      COALESCE(SUM(gst_amount), 0) as total_gst,
      COALESCE(SUM(grand_total), 0) as total_invoice_value
    FROM sales_orders
    WHERE strftime('%Y-%m', created_at) = ? AND status = 'COMPLETED'
  `).get(targetPrefix);

  const gstRatesBreakdown = db.prepare(`
    SELECT 
      soi.gst_rate,
      SUM(soi.total_amount) as total_gross,
      SUM(soi.gst_amount) as tax_amount
    FROM sales_order_items soi
    JOIN sales_orders so ON soi.order_id = so.id
    WHERE strftime('%Y-%m', so.created_at) = ? AND so.status = 'COMPLETED'
    GROUP BY soi.gst_rate
    ORDER BY soi.gst_rate ASC
  `).all(targetPrefix);

  res.json({
    period: targetPrefix,
    summary,
    ratesBreakdown: gstRatesBreakdown
  });
});

export default router;
