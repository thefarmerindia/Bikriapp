import React, { useState, useEffect } from 'react';
import { useStore } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { apiRequest, downloadFile } from '../../api/apiClient';
import {
  Wallet,
  Plus,
  ArrowUpRight,
  ArrowDownLeft,
  Calendar,
  Trash2,
  FileSpreadsheet,
  Banknote,
  QrCode,
  CreditCard,
  Layers,
  X,
  Paperclip
} from 'lucide-react';

export default function ExpenseTracker() {
  const { settings, addToast, refreshKey, triggerRefresh } = useStore();
  const { isAdmin } = useAuth();

  const [records, setRecords] = useState([]);
  const [categories, setCategories] = useState({ expenseCategories: [], incomeCategories: [] });
  const [typeFilter, setTypeFilter] = useState('ALL'); // ALL | EXPENSE | INCOME
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [loading, setLoading] = useState(true);

  // Modal State
  const [showModal, setShowModal] = useState(false);
  const [receiptFile, setReceiptFile] = useState(null);
  const [receiptPreview, setReceiptPreview] = useState('');
  const [formData, setFormData] = useState({
    type: 'EXPENSE',
    category: 'Tea & Refreshments',
    amount: '',
    payment_mode: 'CASH',
    description: '',
    entry_date: new Date().toISOString().split('T')[0],
  });

  const loadData = async () => {
    try {
      setLoading(true);
      let query = `?type=${typeFilter}`;
      if (startDate && endDate) query += `&startDate=${startDate}&endDate=${endDate}`;

      const [recordsData, catData] = await Promise.all([
        apiRequest(`/expenses${query}`),
        apiRequest('/expenses/categories'),
      ]);

      setRecords(recordsData.records || []);
      setCategories(catData || { expenseCategories: [], incomeCategories: [] });
    } catch (error) {
      addToast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [typeFilter, startDate, endDate, refreshKey]);

  const handleOpenModal = (defaultType = 'EXPENSE') => {
    setFormData({
      type: defaultType,
      category: defaultType === 'EXPENSE' ? 'Tea & Refreshments' : 'Scrap / Carton Box Sale',
      amount: '',
      payment_mode: 'CASH',
      description: '',
      entry_date: new Date().toISOString().split('T')[0],
    });
    setReceiptFile(null);
    setReceiptPreview('');
    setShowModal(true);
  };

  const handleReceiptChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      setReceiptFile(file);
      setReceiptPreview(URL.createObjectURL(file));
    }
  };

  const handleSaveRecord = async (e) => {
    e.preventDefault();
    if (!formData.amount || isNaN(formData.amount)) {
      addToast('Please enter a valid amount', 'error');
      return;
    }

    try {
      const data = new FormData();
      Object.keys(formData).forEach((key) => {
        data.append(key, formData[key]);
      });
      if (receiptFile) {
        data.append('receipt_image', receiptFile);
      }

      await apiRequest('/expenses', {
        method: 'POST',
        body: data,
      });

      addToast(`${formData.type === 'EXPENSE' ? 'Expense' : 'Income'} of ${settings.currency_symbol}${formData.amount} logged!`);
      setShowModal(false);
      triggerRefresh();
    } catch (error) {
      addToast(error.message, 'error');
    }
  };

  const handleDelete = async (id) => {
    if (window.confirm('Delete this entry?')) {
      try {
        await apiRequest(`/expenses/${id}`, { method: 'DELETE' });
        addToast('Entry removed.');
        triggerRefresh();
      } catch (error) {
        addToast(error.message, 'error');
      }
    }
  };

  // Compute summaries
  const totalExpense = records
    .filter((r) => r.type === 'EXPENSE')
    .reduce((sum, r) => sum + parseFloat(r.amount || 0), 0);

  const totalIncome = records
    .filter((r) => r.type === 'INCOME')
    .reduce((sum, r) => sum + parseFloat(r.amount || 0), 0);

  return (
    <div className="p-4 lg:p-6 space-y-6 max-w-[1600px] mx-auto overflow-y-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <Wallet className="w-7 h-7 text-emerald-400" />
            Expenses & Income Bookkeeping
          </h2>
          <p className="text-xs text-slate-400">
            Log daily operational shop costs, petty cash, tea/snacks, wages, and extra store earnings
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => handleOpenModal('EXPENSE')}
            className="flex items-center gap-1.5 px-4 py-2.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 rounded-xl text-xs sm:text-sm font-bold transition-all"
          >
            <ArrowUpRight className="w-4 h-4" /> Log Expense
          </button>

          <button
            onClick={() => handleOpenModal('INCOME')}
            className="flex items-center gap-1.5 px-4 py-2.5 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/40 rounded-xl text-xs sm:text-sm font-bold transition-all"
          >
            <ArrowDownLeft className="w-4 h-4" /> Log Other Income
          </button>

          <button
            onClick={async () => {
              try {
                await downloadFile('/settings/download-file/expenses', 'Expenses_And_Income.xlsx');
                addToast('Expenses & Income Excel ledger downloaded!');
              } catch (error) {
                addToast(error.message, 'error');
              }
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs sm:text-sm font-semibold transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            Excel Export
          </button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-rose-400">Total Expenses Logged</p>
            <h3 className="text-2xl font-black text-white mt-1">
              {settings.currency_symbol}{totalExpense.toFixed(2)}
            </h3>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-rose-500/10 text-rose-400 flex items-center justify-center">
            <ArrowUpRight className="w-6 h-6" />
          </div>
        </div>

        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">Other Store Income</p>
            <h3 className="text-2xl font-black text-white mt-1">
              {settings.currency_symbol}{totalIncome.toFixed(2)}
            </h3>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
            <ArrowDownLeft className="w-6 h-6" />
          </div>
        </div>

        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-amber-400">Net Operational Cost</p>
            <h3 className="text-2xl font-black text-white mt-1">
              {settings.currency_symbol}{(totalExpense - totalIncome).toFixed(2)}
            </h3>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-amber-500/10 text-amber-400 flex items-center justify-center">
            <Wallet className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="p-4 bg-slate-900/80 backdrop-blur-md rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-3">
        {/* Type Filter */}
        <div className="flex items-center gap-1.5">
          {['ALL', 'EXPENSE', 'INCOME'].map((t) => (
            <button
              key={t}
              onClick={() => setTypeFilter(t)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                typeFilter === t
                  ? 'bg-emerald-500 text-slate-950 font-bold'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {t === 'ALL' ? 'All Entries' : t === 'EXPENSE' ? 'Expenses' : 'Other Income'}
            </button>
          ))}
        </div>

        {/* Date Range */}
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <Calendar className="w-4 h-4 text-slate-400" />
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-200 focus:outline-none"
          />
          <span className="text-slate-500">to</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="bg-slate-800 border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-slate-200 focus:outline-none"
          />
        </div>
      </div>

      {/* Records Table */}
      <div className="bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950/80 text-slate-400 uppercase tracking-wider text-[10px] border-b border-slate-800 font-bold">
              <tr>
                <th className="p-4">Date</th>
                <th className="p-4">Type</th>
                <th className="p-4">Category</th>
                <th className="p-4">Description / Notes</th>
                <th className="p-4">Receipt</th>
                <th className="p-4">Payment Mode</th>
                <th className="p-4">Logged By</th>
                <th className="p-4 text-right">Amount</th>
                {isAdmin && <th className="p-4 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={9} className="text-center p-8 text-slate-500">
                    Loading bookkeeping records...
                  </td>
                </tr>
              ) : records.length === 0 ? (
                <tr>
                  <td colSpan={9} className="text-center p-8 text-slate-500">
                    No expense or income records logged yet.
                  </td>
                </tr>
              ) : (
                records.map((r) => {
                  const isExpense = r.type === 'EXPENSE';
                  return (
                    <tr key={r.id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="p-4 text-slate-400 font-mono">{r.entry_date}</td>
                      <td className="p-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            isExpense
                              ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                              : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                          }`}
                        >
                          {isExpense ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownLeft className="w-3 h-3" />}
                          {r.type}
                        </span>
                      </td>
                      <td className="p-4 font-semibold text-white">{r.category}</td>
                      <td className="p-4 text-slate-400 max-w-xs truncate">{r.description || '-'}</td>
                      <td className="p-4">
                        {r.receipt_image_url ? (
                          <a
                            href={r.receipt_image_url}
                            target="_blank"
                            rel="noreferrer"
                            title="View receipt"
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-sky-500/20 text-sky-400 hover:text-sky-300 text-[10px] font-bold transition-colors"
                          >
                            <Paperclip className="w-3 h-3" /> View
                          </a>
                        ) : (
                          <span className="text-slate-600 text-[10px]">-</span>
                        )}
                      </td>
                      <td className="p-4">
                        <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 font-mono text-[10px]">
                          {r.payment_mode}
                        </span>
                      </td>
                      <td className="p-4 text-slate-400">{r.user_name || 'Staff'}</td>
                      <td className={`p-4 text-right font-black text-sm ${isExpense ? 'text-rose-400' : 'text-emerald-400'}`}>
                        {isExpense ? '-' : '+'}{settings.currency_symbol}{Number(r.amount).toFixed(2)}
                      </td>
                      {isAdmin && (
                        <td className="p-4 text-right">
                          <button
                            onClick={() => handleDelete(r.id)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-400 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Record Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl p-6">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-extrabold text-base text-white">
                Log {formData.type === 'EXPENSE' ? 'Store Expense' : 'Other Store Income'}
              </h3>
              <button onClick={() => setShowModal(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRecord} className="space-y-4">
              {/* Type Switcher */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-800 rounded-xl">
                <button
                  type="button"
                  onClick={() =>
                    setFormData({
                      ...formData,
                      type: 'EXPENSE',
                      category: categories.expenseCategories[0] || 'Tea & Refreshments',
                    })
                  }
                  className={`py-1.5 text-xs font-bold rounded-lg transition-all ${
                    formData.type === 'EXPENSE' ? 'bg-rose-500 text-white shadow-md' : 'text-slate-400'
                  }`}
                >
                  Store Expense (-)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setFormData({
                      ...formData,
                      type: 'INCOME',
                      category: categories.incomeCategories[0] || 'Scrap / Carton Box Sale',
                    })
                  }
                  className={`py-1.5 text-xs font-bold rounded-lg transition-all ${
                    formData.type === 'INCOME' ? 'bg-emerald-500 text-slate-950 shadow-md' : 'text-slate-400'
                  }`}
                >
                  Other Income (+)
                </button>
              </div>

              {/* Date */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={formData.entry_date}
                  onChange={(e) => setFormData({ ...formData, entry_date: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white"
                />
              </div>

              {/* Category */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Category</label>
                <select
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  {(formData.type === 'EXPENSE'
                    ? categories.expenseCategories
                    : categories.incomeCategories
                  ).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              {/* Amount */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">
                  Amount ({settings.currency_symbol}) *
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  min="0"
                  value={formData.amount}
                  onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                  placeholder="0.00"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-base font-bold text-emerald-400"
                />
              </div>

              {/* Payment Mode */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Payment Mode</label>
                <select
                  value={formData.payment_mode}
                  onChange={(e) => setFormData({ ...formData, payment_mode: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="CASH">Cash (Petty Cash Drawer)</option>
                  <option value="ONLINE">UPI / Bank Transfer</option>
                  <option value="CARD">Debit / Credit Card</option>
                </select>
              </div>

              {/* Receipt Photo Upload */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Receipt / Bill Photo (Optional)</label>
                <div className="flex items-center gap-3">
                  {receiptPreview && (
                    <div className="w-14 h-14 rounded-xl bg-slate-800 border border-slate-700 overflow-hidden shrink-0">
                      <img src={receiptPreview} alt="Receipt preview" className="w-full h-full object-cover" />
                    </div>
                  )}
                  <label className="flex-1 flex flex-col items-center justify-center p-3 border-2 border-dashed border-slate-700 hover:border-sky-500/60 rounded-2xl cursor-pointer bg-slate-800/40 hover:bg-slate-800 transition-colors">
                    <Paperclip className="w-5 h-5 text-slate-400 mb-1" />
                    <span className="text-[10px] text-slate-300 font-medium">{receiptFile ? receiptFile.name : 'Click to attach receipt photo'}</span>
                    <span className="text-[9px] text-slate-500">PNG, JPG, WebP up to 10MB — syncs to B2</span>
                    <input type="file" accept="image/*" onChange={handleReceiptChange} className="hidden" />
                  </label>
                </div>
              </div>

              {/* Description */}
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Description / Remarks</label>
                <input
                  type="text"
                  value={formData.description}
                  onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                  placeholder="e.g. 10 cups of tea for staff & customer"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-6 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-bold"
                >
                  Save Entry
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
