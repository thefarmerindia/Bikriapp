import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { initDatabase, uploadsDir, excelDir } from './db/database.js';
import { syncInventoryToExcel } from './services/excelService.js';
import { startAutoBackupScheduler } from './services/backupScheduler.js';

// Route imports
import authRoutes from './routes/auth.js';
import productRoutes from './routes/products.js';
import orderRoutes from './routes/orders.js';
import expenseRoutes from './routes/expenses.js';
import analyticsRoutes from './routes/analytics.js';
import settingsRoutes from './routes/settings.js';

dotenv.config({ path: new URL('../../.env', import.meta.url).pathname });
dotenv.config({ path: new URL('../.env', import.meta.url).pathname, override: true });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5050;

// Enable CORS and JSON parsing
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Serve static uploaded assets & generated Excel files
app.use('/uploads', express.static(uploadsDir));
app.use('/excel_ledgers', express.static(excelDir));

// Initialize SQLite database
initDatabase();

// Sync initial inventory ledger on start
syncInventoryToExcel().catch(err => console.error('Initial inventory sync error:', err.message));

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/settings', settingsRoutes);

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
    service: 'RetailMaster POS & Inventory Engine',
    version: '1.0.0'
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Server error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error occurred.'
  });
});

app.listen(PORT, () => {
  console.log(`=================================================`);
  console.log(`🚀 RetailMaster POS Server running on http://localhost:${PORT}`);
  console.log(`📦 Database & Excel Engine Initialized Successfully`);
  console.log(`=================================================`);
  startAutoBackupScheduler();
});
