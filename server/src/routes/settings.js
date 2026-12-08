import express from 'express';
import path from 'path';
import fs from 'fs';
import { db, excelDir } from '../db/database.js';
import { verifyAuth, requireRole } from '../middleware/authMiddleware.js';
import { upload } from '../middleware/uploadMiddleware.js';
import { testB2Connection, backupStoreToB2, uploadToB2 } from '../services/b2Service.js';
import { generateMasterStoreWorkbook } from '../services/excelService.js';

const router = express.Router();

// Get Store & B2 Settings
router.get('/', verifyAuth, (req, res) => {
  const settings = db.prepare('SELECT * FROM store_settings WHERE id = 1').get();
  if (!settings) {
    return res.status(404).json({ error: 'Settings not found.' });
  }

  // Mask B2 App Key for security if non-admin or for safe UI preview
  const safeSettings = {
    ...settings,
    b2_app_key_masked: settings.b2_app_key ? '••••••••' + settings.b2_app_key.slice(-4) : '',
  };

  res.json({ settings: safeSettings });
});

// Update Store & B2 Settings (Admin only)
router.put('/', verifyAuth, requireRole('admin'), upload.single('logo'), async (req, res) => {
  const {
    store_name,
    tagline,
    address,
    phone,
    email,
    gstin,
    currency_symbol,
    invoice_prefix,
    thermal_width,
    b2_bucket,
    b2_endpoint,
    b2_key_id,
    b2_app_key,
    b2_enabled,
    auto_backup_enabled
  } = req.body;

  const current = db.prepare('SELECT * FROM store_settings WHERE id = 1').get();
  
  // If app key is sent as blank or unchanged masked value, retain current
  let finalAppKey = current.b2_app_key;
  if (b2_app_key && !b2_app_key.includes('••••')) {
    finalAppKey = b2_app_key.trim();
  }

  // If a new logo file was uploaded, store it locally (and mirror to B2 as backup)
  let logoUrl = current.logo_url || '';
  if (req.file) {
    logoUrl = `/uploads/${req.file.filename}`;
    try {
      const fileBuffer = fs.readFileSync(req.file.path);
      const b2Result = await uploadToB2(fileBuffer, req.file.filename, req.file.mimetype, 'logos');
      if (!b2Result || !b2Result.uploaded) {
        console.warn('B2 logo backup skipped:', b2Result && b2Result.error);
      }
    } catch (b2Err) {
      console.warn('B2 logo upload failed (local kept):', b2Err.message);
    }
  }

  db.prepare(`
    UPDATE store_settings SET
      store_name = ?,
      tagline = ?,
      address = ?,
      phone = ?,
      email = ?,
      gstin = ?,
      currency_symbol = ?,
      invoice_prefix = ?,
      thermal_width = ?,
      b2_bucket = ?,
      b2_endpoint = ?,
      b2_key_id = ?,
      b2_app_key = ?,
      b2_enabled = ?,
      auto_backup_enabled = ?,
      logo_url = ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = 1
  `).run(
    store_name || current.store_name,
    tagline !== undefined ? tagline : current.tagline,
    address !== undefined ? address : current.address,
    phone !== undefined ? phone : current.phone,
    email !== undefined ? email : current.email,
    gstin !== undefined ? gstin : current.gstin,
    currency_symbol || current.currency_symbol,
    invoice_prefix || current.invoice_prefix,
    thermal_width || current.thermal_width,
    b2_bucket !== undefined ? String(b2_bucket).trim() : current.b2_bucket,
    b2_endpoint !== undefined ? String(b2_endpoint).trim() : current.b2_endpoint,
    b2_key_id !== undefined ? String(b2_key_id).trim() : current.b2_key_id,
    finalAppKey,
    b2_enabled !== undefined ? (String(b2_enabled) === 'true' || b2_enabled === 1 || b2_enabled === '1' ? 1 : 0) : current.b2_enabled,
    auto_backup_enabled !== undefined ? (String(auto_backup_enabled) === 'true' || auto_backup_enabled === 1 || auto_backup_enabled === '1' ? 1 : 0) : current.auto_backup_enabled,
    logoUrl
  );

  res.json({ message: 'Settings saved successfully.', logo_url: logoUrl });
});

// Test Backblaze B2 Connection
router.post('/test-b2', verifyAuth, requireRole('admin'), async (req, res) => {
  const result = await testB2Connection(req.body);
  if (!result.success) {
    return res.status(400).json(result);
  }
  res.json(result);
});

// Trigger Instant Backup to Backblaze B2
router.post('/backup-b2', verifyAuth, requireRole('admin', 'manager'), async (req, res) => {
  const result = await backupStoreToB2();
  if (!result.success) {
    return res.status(500).json(result);
  }
  res.json(result);
});

// Download Combined Master Excel Report
router.get('/export-excel', verifyAuth, requireRole('admin', 'manager'), async (req, res) => {
  try {
    const { startDate, endDate } = req.query;
    const workbook = await generateMasterStoreWorkbook(startDate, endDate);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Store_Master_Report_${Date.now()}.xlsx"`);

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error('Export excel error:', error);
    res.status(500).json({ error: 'Failed to generate Excel report.' });
  }
});

// Download Individual Excel Ledger File
router.get('/download-file/:type', verifyAuth, requireRole('admin', 'manager'), (req, res) => {
  const { type } = req.params;
  const fileMap = {
    sales: 'Sales_Register.xlsx',
    items: 'Itemized_Sales.xlsx',
    inventory: 'Inventory_Ledger.xlsx',
    expenses: 'Expenses_And_Income.xlsx'
  };

  const filename = fileMap[type];
  if (!filename) {
    return res.status(400).json({ error: 'Invalid file type requested.' });
  }

  const filePath = path.join(excelDir, filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ error: `File ${filename} has not been generated yet.` });
  }

  res.download(filePath, filename);
});

export default router;
