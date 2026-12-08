import React, { useState, useEffect } from 'react';
import { useStore } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { apiRequest, downloadFile } from '../../api/apiClient';
import {
  Package,
  Plus,
  Search,
  Filter,
  AlertTriangle,
  Edit2,
  Trash2,
  TrendingUp,
  TrendingDown,
  History,
  Upload,
  X,
  Check,
  FileSpreadsheet,
  Cloud,
  Layers,
  ArrowUpDown
} from 'lucide-react';

export default function InventoryManager() {
  const { settings, addToast, refreshKey, triggerRefresh } = useStore();
  const { isAdmin, isManager, isCashier } = useAuth();

  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState(['All']);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchTerm, setSearchTerm] = useState('');
  const [lowStockFilter, setLowStockFilter] = useState(false);
  const [loading, setLoading] = useState(true);

  // Modals
  const [showProductModal, setShowProductModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState(null);
  const [showStockModal, setShowStockModal] = useState(false);
  const [selectedProductForStock, setSelectedProductForStock] = useState(null);
  const [showLogsModal, setShowLogsModal] = useState(false);
  const [selectedProductLogs, setSelectedProductLogs] = useState([]);
  const [logsProductName, setLogsProductName] = useState('');

  // Form State
  const [formData, setFormData] = useState({
    name: '',
    sku: '',
    barcode: '',
    category: 'General',
    unit: 'Pcs',
    cost_price: '',
    selling_price: '',
    gst_rate: 0,
    hsn_code: '',
    stock_qty: '',
    min_stock_alert: 5,
  });
  const [imageFile, setImageFile] = useState(null);
  const [imagePreview, setImagePreview] = useState('');

  // Stock Adjustment Form
  const [stockChangeQty, setStockChangeQty] = useState('');
  const [stockReason, setStockReason] = useState('RESTOCK'); // RESTOCK | DAMAGE | RETURN | ADJUSTMENT
  const [stockNotes, setStockNotes] = useState('');

  const loadProducts = async () => {
    try {
      setLoading(true);
      let query = `?search=${encodeURIComponent(searchTerm)}`;
      if (selectedCategory !== 'All') query += `&category=${encodeURIComponent(selectedCategory)}`;
      if (lowStockFilter) query += `&lowStock=true`;

      const [data, catData] = await Promise.all([
        apiRequest(`/products${query}`),
        apiRequest('/products/categories/list'),
      ]);

      setProducts(data.products || []);
      setCategories(['All', ...(catData.categories || [])]);
    } catch (error) {
      addToast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProducts();
  }, [selectedCategory, lowStockFilter, refreshKey]);

  // Debounced search
  useEffect(() => {
    const handler = setTimeout(() => {
      loadProducts();
    }, 250);
    return () => clearTimeout(handler);
  }, [searchTerm]);

  const handleOpenAddModal = () => {
    setEditingProduct(null);
    setFormData({
      name: '',
      sku: `SKU-${Math.floor(1000 + Math.random() * 9000)}`,
      barcode: '',
      category: 'General',
      unit: 'Pcs',
      cost_price: '',
      selling_price: '',
      gst_rate: 5,
      hsn_code: '',
      stock_qty: '',
      min_stock_alert: 5,
    });
    setImageFile(null);
    setImagePreview('');
    setShowProductModal(true);
  };

  const handleOpenEditModal = (product) => {
    setEditingProduct(product);
    setFormData({
      name: product.name,
      sku: product.sku,
      barcode: product.barcode || '',
      category: product.category,
      unit: product.unit,
      cost_price: product.cost_price || 0,
      selling_price: product.selling_price,
      gst_rate: product.gst_rate,
      hsn_code: product.hsn_code || '',
      stock_qty: product.stock_qty,
      min_stock_alert: product.min_stock_alert,
    });
    setImageFile(null);
    setImagePreview(product.image_url || '');
    setShowProductModal(true);
  };

  const handleImageChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      setImageFile(file);
      setImagePreview(URL.createObjectURL(file));
    }
  };

  const handleSaveProduct = async (e) => {
    e.preventDefault();
    try {
      const data = new FormData();
      Object.keys(formData).forEach((key) => {
        data.append(key, formData[key]);
      });
      if (imageFile) {
        data.append('image', imageFile);
      }

      if (editingProduct) {
        await apiRequest(`/products/${editingProduct.id}`, {
          method: 'PUT',
          body: data,
        });
        addToast(`Product "${formData.name}" updated successfully!`);
      } else {
        await apiRequest('/products', {
          method: 'POST',
          body: data,
        });
        addToast(`Product "${formData.name}" created successfully!`);
      }

      setShowProductModal(false);
      triggerRefresh();
    } catch (error) {
      addToast(error.message, 'error');
    }
  };

  const handleDeleteProduct = async (id, name) => {
    if (window.confirm(`Are you sure you want to delete product "${name}"?`)) {
      try {
        await apiRequest(`/products/${id}`, { method: 'DELETE' });
        addToast(`Product "${name}" deleted.`);
        triggerRefresh();
      } catch (error) {
        addToast(error.message, 'error');
      }
    }
  };

  const handleOpenStockAdjust = (product) => {
    setSelectedProductForStock(product);
    setStockChangeQty('');
    setStockReason('RESTOCK');
    setStockNotes('');
    setShowStockModal(true);
  };

  const handleSaveStockAdjust = async (e) => {
    e.preventDefault();
    if (!stockChangeQty || isNaN(stockChangeQty)) {
      addToast('Please enter a valid quantity', 'error');
      return;
    }

    try {
      const qty = parseFloat(stockChangeQty);
      const adjustment = stockReason === 'DAMAGE' || stockReason === 'RETURN' ? -Math.abs(qty) : qty;

      await apiRequest(`/products/${selectedProductForStock.id}/adjust-stock`, {
        method: 'POST',
        body: JSON.stringify({
          change_qty: adjustment,
          reason: stockReason,
          notes: stockNotes,
        }),
      });

      addToast(`Stock for "${selectedProductForStock.name}" updated!`);
      setShowStockModal(false);
      triggerRefresh();
    } catch (error) {
      addToast(error.message, 'error');
    }
  };

  const handleViewLogs = async (product) => {
    try {
      setLogsProductName(product.name);
      const data = await apiRequest(`/products/${product.id}/logs`);
      setSelectedProductLogs(data.logs || []);
      setShowLogsModal(true);
    } catch (error) {
      addToast(error.message, 'error');
    }
  };

  return (
    <div className="p-4 lg:p-6 space-y-6 max-w-[1600px] mx-auto overflow-y-auto">
      {/* Header & Quick Action Buttons */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <Package className="w-7 h-7 text-emerald-400" />
            Inventory & Catalog Management
          </h2>
          <p className="text-xs text-slate-400">
            Manage product metadata, cost/selling prices, GST rates, stock thresholds, and Excel sync
          </p>
        </div>

        <div className="flex items-center gap-2.5 w-full sm:w-auto">
          {/* Add Product Button */}
          {(isAdmin || isManager) && (
            <button
              onClick={handleOpenAddModal}
              className="flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-bold text-xs sm:text-sm rounded-xl shadow-lg shadow-emerald-500/20 transition-all"
            >
              <Plus className="w-4 h-4 stroke-[3]" /> Add New Product
            </button>
          )}

          {/* Download Inventory Excel Ledger */}
          <button
            onClick={async () => {
              try {
                await downloadFile('/settings/download-file/inventory', 'Inventory_Ledger.xlsx');
                addToast('Inventory Excel ledger downloaded!');
              } catch (error) {
                addToast(error.message, 'error');
              }
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs sm:text-sm font-semibold transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            Export Excel
          </button>
        </div>
      </div>

      {/* Search & Filter Toolbar */}
      <div className="p-4 bg-slate-900/80 backdrop-blur-md rounded-2xl border border-slate-800 flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="relative w-full md:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search by Product Name, SKU, Barcode..."
            className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-emerald-500"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto w-full md:w-auto">
          {/* Category Dropdown/Selector */}
          <select
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
          >
            {categories.map((c) => (
              <option key={c} value={c}>
                {c === 'All' ? 'All Categories' : c}
              </option>
            ))}
          </select>

          {/* Low Stock Filter Toggle */}
          <button
            type="button"
            onClick={() => setLowStockFilter(!lowStockFilter)}
            className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all ${
              lowStockFilter
                ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white'
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Low Stock Only</span>
          </button>
        </div>
      </div>

      {/* Products Table */}
      <div className="bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950/80 text-slate-400 uppercase tracking-wider text-[10px] border-b border-slate-800 font-bold">
              <tr>
                <th className="p-4">Product</th>
                <th className="p-4">SKU / Barcode</th>
                <th className="p-4">Category</th>
                <th className="p-4 text-center">Stock Level</th>
                {!isCashier && <th className="p-4 text-right">Cost Price</th>}
                <th className="p-4 text-right">Selling Price (MRP)</th>
                <th className="p-4 text-center">GST %</th>
                <th className="p-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={8} className="text-center p-8 text-slate-500">
                    Loading products...
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center p-8 text-slate-500">
                    No products found.
                  </td>
                </tr>
              ) : (
                products.map((p) => {
                  const isOutOfStock = p.stock_qty <= 0;
                  const isLowStock = p.stock_qty > 0 && p.stock_qty <= p.min_stock_alert;

                  return (
                    <tr key={p.id} className="hover:bg-slate-800/40 transition-colors">
                      {/* Product Name & Image */}
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-slate-800 overflow-hidden flex items-center justify-center shrink-0 border border-slate-700">
                            {p.image_url ? (
                              <img
                                src={p.image_url}
                                alt={p.name}
                                className="w-full h-full object-cover"
                                onError={(e) => {
                                  e.target.style.display = 'none';
                                }}
                              />
                            ) : (
                              <Package className="w-5 h-5 text-slate-600" />
                            )}
                          </div>
                          <div>
                            <p className="font-bold text-white text-sm">{p.name}</p>
                            <p className="text-[10px] text-slate-400">{p.unit}</p>
                          </div>
                        </div>
                      </td>

                      {/* SKU & Barcode */}
                      <td className="p-4 font-mono">
                        <p className="text-slate-200 font-bold">{p.sku}</p>
                        <p className="text-[10px] text-slate-500">{p.barcode || '-'}</p>
                      </td>

                      {/* Category */}
                      <td className="p-4">
                        <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 font-medium">
                          {p.category}
                        </span>
                      </td>

                      {/* Stock Level */}
                      <td className="p-4 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold ${
                            isOutOfStock
                              ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                              : isLowStock
                              ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                              : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                          }`}
                        >
                          {p.stock_qty} {p.unit}
                        </span>
                      </td>

                      {/* Cost Price */}
                      {!isCashier && (
                        <td className="p-4 text-right font-medium text-slate-400">
                          {settings.currency_symbol}{Number(p.cost_price || 0).toFixed(2)}
                        </td>
                      )}

                      {/* Selling Price */}
                      <td className="p-4 text-right font-bold text-emerald-400 text-sm">
                        {settings.currency_symbol}{Number(p.selling_price).toFixed(2)}
                      </td>

                      {/* GST */}
                      <td className="p-4 text-center">
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono">
                          {p.gst_rate}%
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="p-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {/* Stock adjust */}
                          {(isAdmin || isManager) && (
                            <button
                              onClick={() => handleOpenStockAdjust(p)}
                              title="Quick Stock Adjust"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-emerald-500/20 text-slate-300 hover:text-emerald-400 transition-colors"
                            >
                              <ArrowUpDown className="w-4 h-4" />
                            </button>
                          )}

                          {/* Audit Logs */}
                          <button
                            onClick={() => handleViewLogs(p)}
                            title="Stock Movement Logs"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors"
                          >
                            <History className="w-4 h-4" />
                          </button>

                          {/* Edit */}
                          {(isAdmin || isManager) && (
                            <button
                              onClick={() => handleOpenEditModal(p)}
                              title="Edit Product"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-sky-500/20 text-slate-300 hover:text-sky-400 transition-colors"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                          )}

                          {/* Delete (Admin only) */}
                          {isAdmin && (
                            <button
                              onClick={() => handleDeleteProduct(p.id, p.name)}
                              title="Delete Product"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-400 transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Product Modal */}
      {showProductModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md overflow-y-auto">
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-slate-800 flex items-center justify-between">
              <h3 className="font-extrabold text-lg text-white">
                {editingProduct ? 'Edit Product' : 'Add New Product to Inventory'}
              </h3>
              <button
                onClick={() => setShowProductModal(false)}
                className="p-2 text-slate-400 hover:text-white rounded-xl"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="p-6 overflow-y-auto space-y-4 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Product Name */}
                <div className="sm:col-span-2">
                  <label className="text-xs font-bold text-slate-300 block mb-1">Product Name *</label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="e.g. Organic Almond Milk 1L"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* SKU */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">SKU / Code *</label>
                  <input
                    type="text"
                    required
                    value={formData.sku}
                    onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                    placeholder="ALM-101"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500 font-mono"
                  />
                </div>

                {/* Barcode */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">Barcode (EAN / UPC)</label>
                  <input
                    type="text"
                    value={formData.barcode}
                    onChange={(e) => setFormData({ ...formData, barcode: e.target.value })}
                    placeholder="8901234001"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500 font-mono"
                  />
                </div>

                {/* Category */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">Category</label>
                  <input
                    type="text"
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                    placeholder="Beverages, Grocery, Bakery..."
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* Unit */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">Unit</label>
                  <select
                    value={formData.unit}
                    onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    {['Pcs', 'Kg', 'Gm', 'Ltr', 'Ml', 'Box', 'Pack', 'Bottle', 'Dozen'].map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Cost Price */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">
                    Cost Price ({settings.currency_symbol})
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={formData.cost_price}
                    onChange={(e) => setFormData({ ...formData, cost_price: e.target.value })}
                    placeholder="0.00"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* Selling Price */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">
                    Selling Price / MRP ({settings.currency_symbol}) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    required
                    min="0"
                    value={formData.selling_price}
                    onChange={(e) => setFormData({ ...formData, selling_price: e.target.value })}
                    placeholder="0.00"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-emerald-400 font-bold focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* GST Rate */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">GST Rate (%)</label>
                  <select
                    value={formData.gst_rate}
                    onChange={(e) => setFormData({ ...formData, gst_rate: e.target.value })}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  >
                    {[0, 5, 12, 18, 28].map((rate) => (
                      <option key={rate} value={rate}>
                        {rate}% GST
                      </option>
                    ))}
                  </select>
                </div>

                {/* HSN Code */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">HSN / SAC Code</label>
                  <input
                    type="text"
                    value={formData.hsn_code}
                    onChange={(e) => setFormData({ ...formData, hsn_code: e.target.value })}
                    placeholder="e.g. 0901, 1905"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* Initial Stock Qty (only on create) */}
                {!editingProduct && (
                  <div>
                    <label className="text-xs font-bold text-slate-300 block mb-1">Initial Stock Quantity</label>
                    <input
                      type="number"
                      step="any"
                      min="0"
                      value={formData.stock_qty}
                      onChange={(e) => setFormData({ ...formData, stock_qty: e.target.value })}
                      placeholder="e.g. 50"
                      className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                )}

                {/* Min Stock Alert */}
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">Low Stock Warning Threshold</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={formData.min_stock_alert}
                    onChange={(e) => setFormData({ ...formData, min_stock_alert: e.target.value })}
                    placeholder="5"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>

                {/* Product Image Upload */}
                <div className="sm:col-span-2">
                  <label className="text-xs font-bold text-slate-300 block mb-1">
                    Product Image (Local Cache)
                  </label>
                  <div className="flex items-center gap-4">
                    {imagePreview && (
                      <div className="w-16 h-16 rounded-xl bg-slate-800 border border-slate-700 overflow-hidden shrink-0">
                        <img src={imagePreview} alt="Preview" className="w-full h-full object-cover" />
                      </div>
                    )}
                    <label className="flex-1 flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-700 hover:border-emerald-500/60 rounded-2xl cursor-pointer bg-slate-800/40 hover:bg-slate-800 transition-colors">
                      <Upload className="w-6 h-6 text-slate-400 mb-1" />
                      <span className="text-xs text-slate-300 font-medium">Click to select image</span>
                      <span className="text-[10px] text-slate-500">PNG, JPG, WebP up to 10MB</span>
                      <input type="file" accept="image/*" onChange={handleImageChange} className="hidden" />
                    </label>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-800 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowProductModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 font-semibold text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-6 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs shadow-lg shadow-emerald-500/20"
                >
                  {editingProduct ? 'Update Product' : 'Save Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {showStockModal && selectedProductForStock && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl p-6">
            <div className="flex justify-between items-center mb-4">
              <div>
                <h3 className="font-extrabold text-base text-white">Stock Adjustment</h3>
                <p className="text-xs text-slate-400">{selectedProductForStock.name}</p>
              </div>
              <button onClick={() => setShowStockModal(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStockAdjust} className="space-y-4">
              <div className="p-3 bg-slate-800 rounded-xl border border-slate-700 flex justify-between">
                <span className="text-xs text-slate-400">Current Stock:</span>
                <span className="text-xs font-bold text-white">
                  {selectedProductForStock.stock_qty} {selectedProductForStock.unit}
                </span>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Action / Reason</label>
                <select
                  value={stockReason}
                  onChange={(e) => setStockReason(e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="RESTOCK">Restock (Received New Stock +)</option>
                  <option value="DAMAGE">Damaged / Expired Goods (-)</option>
                  <option value="RETURN">Customer Return (+)</option>
                  <option value="ADJUSTMENT">Stock Audit Correction (Manual Adjust)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Quantity</label>
                <input
                  type="number"
                  step="any"
                  required
                  value={stockChangeQty}
                  onChange={(e) => setStockChangeQty(e.target.value)}
                  placeholder="e.g. 10"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Remarks / Note</label>
                <input
                  type="text"
                  value={stockNotes}
                  onChange={(e) => setStockNotes(e.target.value)}
                  placeholder="e.g. Vendor delivery PO#4021"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowStockModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold"
                >
                  Save Adjustment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock Audit Logs History Modal */}
      {showLogsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md">
          <div className="w-full max-w-xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl p-6 flex flex-col max-h-[85vh]">
            <div className="flex justify-between items-center mb-4">
              <div>
                <h3 className="font-extrabold text-base text-white">Stock Movement History</h3>
                <p className="text-xs text-slate-400">{logsProductName}</p>
              </div>
              <button onClick={() => setShowLogsModal(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {selectedProductLogs.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">No historical movement logs.</p>
              ) : (
                selectedProductLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-3 bg-slate-800/60 rounded-xl border border-slate-700/60 flex items-center justify-between text-xs"
                  >
                    <div>
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold mr-2 ${
                          log.change_qty > 0 ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
                        }`}
                      >
                        {log.reason}
                      </span>
                      <span className="text-slate-300">{log.notes || 'Movement recorded'}</span>
                      <p className="text-[10px] text-slate-500 mt-1">
                        {new Date(log.created_at).toLocaleString()} • By {log.user_name || 'Staff'}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className={`font-bold ${log.change_qty > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {log.change_qty > 0 ? `+${log.change_qty}` : log.change_qty}
                      </p>
                      <p className="text-[10px] text-slate-400">Balance: {log.stock_after}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
