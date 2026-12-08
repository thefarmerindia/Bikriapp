import express from 'express';
import fs from 'fs';
import { db } from '../db/database.js';
import { verifyAuth, requireRole } from '../middleware/authMiddleware.js';
import { upload } from '../middleware/uploadMiddleware.js';
import { uploadToB2 } from '../services/b2Service.js';
import { appendExpenseToExcel } from '../services/excelService.js';

const router = express.Router();

// Get Expenses & Incomes
router.get('/', verifyAuth, (req, res) => {
  const { type, startDate, endDate, category } = req.query;
  let sql = `
    SELECT e.*, u.full_name as user_name
    FROM expenses_incomes e
    LEFT JOIN users u ON e.user_id = u.id
    WHERE 1=1
  `;
  const params = [];

  if (type && type !== 'ALL') {
    sql += ' AND e.type = ?';
    params.push(type);
  }

  if (category && category !== 'ALL') {
    sql += ' AND e.category = ?';
    params.push(category);
  }

  if (startDate && endDate) {
    sql += ' AND DATE(e.entry_date) BETWEEN ? AND ?';
    params.push(startDate, endDate);
  }

  sql += ' ORDER BY e.entry_date DESC, e.created_at DESC';

  const records = db.prepare(sql).all(...params);
  res.json({ records });
});

// Add Expense / Income Record
router.post('/', verifyAuth, upload.single('receipt_image'), async (req, res) => {
  const { type, category, amount, payment_mode, description, entry_date } = req.body;

  if (!type || !category || amount === undefined || isNaN(amount)) {
    return res.status(400).json({ error: 'Type (EXPENSE/INCOME), Category, and valid Amount are required.' });
  }

  const recordType = type.toUpperCase() === 'INCOME' ? 'INCOME' : 'EXPENSE';
  const validDate = entry_date || new Date().toISOString().split('T')[0];

  let receiptImageUrl = '';

  if (req.file) {
    receiptImageUrl = `/uploads/${req.file.filename}`;
    try {
      const fileBuffer = fs.readFileSync(req.file.path);
      const b2Result = await uploadToB2(fileBuffer, req.file.filename, req.file.mimetype, 'receipts');
      if (b2Result && b2Result.uploaded) {
        receiptImageUrl = b2Result.url;
      }
    } catch (b2Err) {
      console.warn('B2 receipt upload skipped, keeping local copy:', b2Err.message);
    }
  }

  const insert = db.prepare(`
    INSERT INTO expenses_incomes (type, category, amount, payment_mode, description, receipt_image_url, user_id, entry_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = insert.run(
    recordType,
    category.trim(),
    parseFloat(amount),
    payment_mode || 'CASH',
    description ? description.trim() : '',
    receiptImageUrl,
    req.user.id,
    validDate
  );

  const created = db.prepare(`
    SELECT e.*, u.full_name as user_name
    FROM expenses_incomes e
    LEFT JOIN users u ON e.user_id = u.id
    WHERE e.id = ?
  `).get(info.lastInsertRowid);

  // Append to Excel file
  appendExpenseToExcel(created, req.user.full_name || 'Staff');

  res.status(201).json({ message: 'Record added successfully.', record: created });
});

// Delete Record (Admin only)
router.delete('/:id', verifyAuth, requireRole('admin'), (req, res) => {
  const { id } = req.params;
  db.prepare('DELETE FROM expenses_incomes WHERE id = ?').run(id);
  res.json({ message: 'Entry deleted successfully.' });
});

// Get Standard Expense Categories
router.get('/categories', verifyAuth, (req, res) => {
  const expenseCategories = [
    'Rent & Maintenance',
    'Electricity & Water',
    'Staff Wages / Salary',
    'Tea & Refreshments',
    'Packaging Materials',
    'Transport & Logistics',
    'Store Repair & Upkeep',
    'Marketing & Ads',
    'Taxes & Bank Charges',
    'Miscellaneous Expense'
  ];

  const incomeCategories = [
    'Packaging / Bag Charges',
    'Delivery Fees',
    'Scrap / Carton Box Sale',
    'Discount from Vendor',
    'Other Miscellaneous Income'
  ];

  res.json({ expenseCategories, incomeCategories });
});

export default router;
