import ExcelJS from 'exceljs';
import path from 'path';
import fs from 'fs';
import { excelDir, db } from '../db/database.js';

// Define master ledger file paths
const SALES_REGISTER_FILE = path.join(excelDir, 'Sales_Register.xlsx');
const ITEMIZED_SALES_FILE = path.join(excelDir, 'Itemized_Sales.xlsx');
const EXPENSES_INCOME_FILE = path.join(excelDir, 'Expenses_And_Income.xlsx');
const INVENTORY_LEDGER_FILE = path.join(excelDir, 'Inventory_Ledger.xlsx');

/**
 * Helper to apply styling to header row
 */
function styleHeaderRow(row, bgColor = '1E293B', fontColor = 'FFFFFF') {
  row.font = { bold: true, color: { argb: fontColor }, size: 11, name: 'Calibri' };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: bgColor }
  };
  row.alignment = { vertical: 'middle', horizontal: 'center' };
  row.height = 28;
}

/**
 * Initializes or loads an Excel workbook
 */
async function getOrCreateWorkbook(filePath, defaultSheetName, columns, headerColor = '1E293B') {
  const workbook = new ExcelJS.Workbook();
  if (fs.existsSync(filePath)) {
    await workbook.xlsx.readFile(filePath);
    return workbook;
  }

  workbook.creator = 'RetailMaster POS';
  workbook.lastModifiedBy = 'RetailMaster POS';
  workbook.created = new Date();
  workbook.modified = new Date();

  const sheet = workbook.addWorksheet(defaultSheetName, {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  sheet.columns = columns;
  const headerRow = sheet.getRow(1);
  styleHeaderRow(headerRow, headerColor);

  await workbook.xlsx.writeFile(filePath);
  return workbook;
}

/**
 * Appends a sale transaction to Sales_Register.xlsx & Itemized_Sales.xlsx
 */
export async function appendSaleToExcel(order, items, cashierName = 'Staff') {
  try {
    const dateObj = new Date(order.created_at || Date.now());
    const formattedDate = dateObj.toISOString().split('T')[0];
    const formattedTime = dateObj.toTimeString().split(' ')[0];

    // 1. Append to Sales_Register.xlsx
    const salesColumns = [
      { header: 'Invoice No', key: 'invoice_no', width: 16 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Time', key: 'time', width: 12 },
      { header: 'Cashier', key: 'cashier', width: 18 },
      { header: 'Customer Name', key: 'customer_name', width: 22 },
      { header: 'Phone', key: 'customer_phone', width: 16 },
      { header: 'Subtotal (₹)', key: 'subtotal', width: 14 },
      { header: 'Discount (₹)', key: 'discount_amount', width: 14 },
      { header: 'GST Total (₹)', key: 'gst_amount', width: 14 },
      { header: 'Grand Total (₹)', key: 'grand_total', width: 16 },
      { header: 'Total Cost (₹)', key: 'total_cost', width: 14 },
      { header: 'Gross Profit (₹)', key: 'gross_profit', width: 16 },
      { header: 'Profit %', key: 'profit_margin', width: 12 },
      { header: 'Payment Mode', key: 'payment_mode', width: 16 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Notes', key: 'notes', width: 24 }
    ];

    const salesWorkbook = await getOrCreateWorkbook(SALES_REGISTER_FILE, 'Sales Register', salesColumns, '15803D');
    const salesSheet = salesWorkbook.getWorksheet('Sales Register') || salesWorkbook.worksheets[0];

    const grossProfit = (order.grand_total || 0) - (order.total_cost || 0);
    const profitMargin = order.grand_total > 0 ? ((grossProfit / order.grand_total) * 100).toFixed(2) + '%' : '0%';

    const newSaleRow = salesSheet.addRow({
      invoice_no: order.invoice_no,
      date: formattedDate,
      time: formattedTime,
      cashier: cashierName,
      customer_name: order.customer_name || 'Walk-in',
      customer_phone: order.customer_phone || '-',
      subtotal: Number(order.subtotal || 0).toFixed(2),
      discount_amount: Number(order.discount_amount || 0).toFixed(2),
      gst_amount: Number(order.gst_amount || 0).toFixed(2),
      grand_total: Number(order.grand_total || 0).toFixed(2),
      total_cost: Number(order.total_cost || 0).toFixed(2),
      gross_profit: Number(grossProfit).toFixed(2),
      profit_margin: profitMargin,
      payment_mode: order.payment_mode || 'CASH',
      status: order.status || 'COMPLETED',
      notes: order.notes || ''
    });

    newSaleRow.alignment = { vertical: 'middle' };
    await salesWorkbook.xlsx.writeFile(SALES_REGISTER_FILE);

    // 2. Append to Itemized_Sales.xlsx
    const itemColumns = [
      { header: 'Invoice No', key: 'invoice_no', width: 16 },
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Time', key: 'time', width: 12 },
      { header: 'SKU', key: 'sku', width: 16 },
      { header: 'Product Name', key: 'product_name', width: 28 },
      { header: 'Qty Sold', key: 'quantity', width: 12 },
      { header: 'Unit Cost (₹)', key: 'unit_cost_price', width: 14 },
      { header: 'Unit Sold Price (₹)', key: 'final_unit_price', width: 18 },
      { header: 'GST %', key: 'gst_rate', width: 10 },
      { header: 'GST Amount (₹)', key: 'gst_amount', width: 14 },
      { header: 'Line Total (₹)', key: 'total_amount', width: 16 },
      { header: 'Line Profit (₹)', key: 'line_profit', width: 14 }
    ];

    const itemsWorkbook = await getOrCreateWorkbook(ITEMIZED_SALES_FILE, 'Itemized Sales', itemColumns, '1D4ED8');
    const itemsSheet = itemsWorkbook.getWorksheet('Itemized Sales') || itemsWorkbook.worksheets[0];

    for (const item of items) {
      const lineCost = (item.unit_cost_price || 0) * (item.quantity || 1);
      const lineProfit = (item.total_amount || 0) - lineCost;

      const itemRow = itemsSheet.addRow({
        invoice_no: order.invoice_no,
        date: formattedDate,
        time: formattedTime,
        sku: item.sku || '-',
        product_name: item.product_name,
        quantity: item.quantity,
        unit_cost_price: Number(item.unit_cost_price || 0).toFixed(2),
        final_unit_price: Number(item.final_unit_price || 0).toFixed(2),
        gst_rate: `${item.gst_rate || 0}%`,
        gst_amount: Number(item.gst_amount || 0).toFixed(2),
        total_amount: Number(item.total_amount || 0).toFixed(2),
        line_profit: Number(lineProfit).toFixed(2)
      });
      itemRow.alignment = { vertical: 'middle' };
    }

    await itemsWorkbook.xlsx.writeFile(ITEMIZED_SALES_FILE);

    // 3. Keep Inventory Ledger fresh
    await syncInventoryToExcel();

    return { success: true };
  } catch (error) {
    console.error('Excel appendSale error:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Appends an Expense or Income record to Expenses_And_Income.xlsx
 */
export async function appendExpenseToExcel(record, cashierName = 'Staff') {
  try {
    const expenseColumns = [
      { header: 'Entry ID', key: 'id', width: 12 },
      { header: 'Date', key: 'entry_date', width: 14 },
      { header: 'Type', key: 'type', width: 14 },
      { header: 'Category', key: 'category', width: 20 },
      { header: 'Amount (₹)', key: 'amount', width: 16 },
      { header: 'Payment Mode', key: 'payment_mode', width: 16 },
      { header: 'Description', key: 'description', width: 30 },
      { header: 'Logged By', key: 'user_name', width: 18 }
    ];

    const workbook = await getOrCreateWorkbook(EXPENSES_INCOME_FILE, 'Expenses & Income', expenseColumns, 'B91C1C');
    const sheet = workbook.getWorksheet('Expenses & Income') || workbook.worksheets[0];

    const row = sheet.addRow({
      id: record.id,
      entry_date: record.entry_date || new Date().toISOString().split('T')[0],
      type: record.type,
      category: record.category,
      amount: Number(record.amount).toFixed(2),
      payment_mode: record.payment_mode || 'CASH',
      description: record.description || '-',
      user_name: cashierName
    });

    row.alignment = { vertical: 'middle' };
    await workbook.xlsx.writeFile(EXPENSES_INCOME_FILE);
    return { success: true };
  } catch (error) {
    console.error('Excel appendExpense error:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Syncs full current inventory snapshot to Inventory_Ledger.xlsx
 */
export async function syncInventoryToExcel() {
  try {
    const products = db.prepare(`
      SELECT id, name, sku, barcode, category, unit, cost_price, selling_price, gst_rate, stock_qty, min_stock_alert, updated_at
      FROM products
      ORDER BY name ASC
    `).all();

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'RetailMaster POS';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Current Inventory', {
      views: [{ state: 'frozen', ySplit: 1 }]
    });

    sheet.columns = [
      { header: 'ID', key: 'id', width: 8 },
      { header: 'Product Name', key: 'name', width: 30 },
      { header: 'SKU', key: 'sku', width: 16 },
      { header: 'Barcode', key: 'barcode', width: 16 },
      { header: 'Category', key: 'category', width: 18 },
      { header: 'Unit', key: 'unit', width: 10 },
      { header: 'Stock Qty', key: 'stock_qty', width: 14 },
      { header: 'Unit Cost Price (₹)', key: 'cost_price', width: 18 },
      { header: 'Unit Selling Price (₹)', key: 'selling_price', width: 18 },
      { header: 'GST Rate', key: 'gst_rate', width: 12 },
      { header: 'Stock Value at Cost (₹)', key: 'val_cost', width: 22 },
      { header: 'Stock Value at MRP (₹)', key: 'val_mrp', width: 22 },
      { header: 'Stock Status', key: 'status', width: 16 },
      { header: 'Last Updated', key: 'updated_at', width: 20 }
    ];

    styleHeaderRow(sheet.getRow(1), '4338CA');

    for (const p of products) {
      const isLowStock = p.stock_qty <= p.min_stock_alert;
      const status = p.stock_qty <= 0 ? 'OUT OF STOCK' : (isLowStock ? 'LOW STOCK' : 'IN STOCK');
      const valCost = (p.stock_qty * p.cost_price).toFixed(2);
      const valMrp = (p.stock_qty * p.selling_price).toFixed(2);

      const row = sheet.addRow({
        id: p.id,
        name: p.name,
        sku: p.sku,
        barcode: p.barcode || '-',
        category: p.category,
        unit: p.unit,
        stock_qty: p.stock_qty,
        cost_price: Number(p.cost_price).toFixed(2),
        selling_price: Number(p.selling_price).toFixed(2),
        gst_rate: `${p.gst_rate}%`,
        val_cost: valCost,
        val_mrp: valMrp,
        status: status,
        updated_at: p.updated_at
      });

      if (isLowStock) {
        row.getCell('status').fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FEE2E2' }
        };
        row.getCell('status').font = { color: { argb: 'DC2626' }, bold: true };
      }
    }

    await workbook.xlsx.writeFile(INVENTORY_LEDGER_FILE);
    return { success: true };
  } catch (error) {
    console.error('Excel syncInventory error:', error);
    return { success: false, error: error.message };
  }
}

/**
 * Builds and returns a master combined multi-tab workbook for full store report
 */
export async function generateMasterStoreWorkbook(startDate = null, endDate = null) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'RetailMaster POS';

  // 1. Sales Register Sheet
  let salesQuery = `
    SELECT s.*, u.full_name as cashier_name 
    FROM sales_orders s 
    LEFT JOIN users u ON s.user_id = u.id 
  `;
  const params = [];
  if (startDate && endDate) {
    salesQuery += ` WHERE DATE(s.created_at) BETWEEN ? AND ? `;
    params.push(startDate, endDate);
  }
  salesQuery += ` ORDER BY s.created_at DESC `;

  const sales = db.prepare(salesQuery).all(...params);
  const salesSheet = workbook.addWorksheet('Sales Summary', { views: [{ state: 'frozen', ySplit: 1 }] });
  salesSheet.columns = [
    { header: 'Invoice No', key: 'invoice_no', width: 16 },
    { header: 'Date', key: 'date', width: 14 },
    { header: 'Cashier', key: 'cashier', width: 18 },
    { header: 'Customer', key: 'customer', width: 20 },
    { header: 'Subtotal (₹)', key: 'subtotal', width: 14 },
    { header: 'Discount (₹)', key: 'discount', width: 14 },
    { header: 'GST (₹)', key: 'gst', width: 14 },
    { header: 'Grand Total (₹)', key: 'total', width: 16 },
    { header: 'Total Cost (₹)', key: 'cost', width: 14 },
    { header: 'Gross Profit (₹)', key: 'profit', width: 16 },
    { header: 'Payment Mode', key: 'payment_mode', width: 16 }
  ];
  styleHeaderRow(salesSheet.getRow(1), '15803D');

  for (const s of sales) {
    const profit = (s.grand_total || 0) - (s.total_cost || 0);
    salesSheet.addRow({
      invoice_no: s.invoice_no,
      date: s.created_at,
      cashier: s.cashier_name || 'Staff',
      customer: s.customer_name || 'Walk-in',
      subtotal: s.subtotal,
      discount: s.discount_amount,
      gst: s.gst_amount,
      total: s.grand_total,
      cost: s.total_cost,
      profit: profit,
      payment_mode: s.payment_mode
    });
  }

  // 2. Expenses Sheet
  let expQuery = `
    SELECT e.*, u.full_name as user_name 
    FROM expenses_incomes e 
    LEFT JOIN users u ON e.user_id = u.id 
  `;
  const expParams = [];
  if (startDate && endDate) {
    expQuery += ` WHERE DATE(e.entry_date) BETWEEN ? AND ? `;
    expParams.push(startDate, endDate);
  }
  expQuery += ` ORDER BY e.entry_date DESC `;
  const expenses = db.prepare(expQuery).all(...expParams);
  const expSheet = workbook.addWorksheet('Expenses & Income', { views: [{ state: 'frozen', ySplit: 1 }] });
  expSheet.columns = [
    { header: 'Date', key: 'date', width: 14 },
    { header: 'Type', key: 'type', width: 14 },
    { header: 'Category', key: 'category', width: 20 },
    { header: 'Amount (₹)', key: 'amount', width: 16 },
    { header: 'Payment Mode', key: 'mode', width: 16 },
    { header: 'Description', key: 'desc', width: 30 },
    { header: 'Logged By', key: 'user', width: 18 }
  ];
  styleHeaderRow(expSheet.getRow(1), 'B91C1C');

  for (const e of expenses) {
    expSheet.addRow({
      date: e.entry_date,
      type: e.type,
      category: e.category,
      amount: e.amount,
      mode: e.payment_mode,
      desc: e.description,
      user: e.user_name || 'Staff'
    });
  }

  return workbook;
}
