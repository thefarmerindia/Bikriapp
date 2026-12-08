import React, { useState, useEffect } from 'react';
import { useStore } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { apiRequest, downloadFile } from '../../api/apiClient';
import {
  Receipt,
  Search,
  Calendar,
  Eye,
  RotateCcw,
  FileSpreadsheet,
  Banknote,
  QrCode,
  CreditCard,
  Layers,
  CheckCircle2,
  XCircle,
  Filter
} from 'lucide-react';
import ReceiptModal from '../Invoice/ReceiptModal';

export default function BillingHistory() {
  const { settings, addToast, refreshKey, triggerRefresh } = useStore();
  const { isAdmin, isManager, isCashier } = useAuth();

  const [orders, setOrders] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [paymentFilter, setPaymentFilter] = useState('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [loading, setLoading] = useState(true);

  // Selected Order for Receipt Modal
  const [selectedOrder, setSelectedOrder] = useState(null);
  const [selectedItems, setSelectedItems] = useState([]);

  const loadOrders = async () => {
    try {
      setLoading(true);
      let query = `?search=${encodeURIComponent(searchTerm)}&payment_mode=${paymentFilter}`;
      if (startDate && endDate) {
        query += `&startDate=${startDate}&endDate=${endDate}`;
      }

      const data = await apiRequest(`/orders${query}`);
      setOrders(data.orders || []);
    } catch (error) {
      addToast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOrders();
  }, [paymentFilter, startDate, endDate, refreshKey]);

  useEffect(() => {
    const handler = setTimeout(() => {
      loadOrders();
    }, 250);
    return () => clearTimeout(handler);
  }, [searchTerm]);

  const handleViewInvoice = async (orderId) => {
    try {
      const data = await apiRequest(`/orders/${orderId}`);
      setSelectedOrder(data.order);
      setSelectedItems(data.items);
    } catch (error) {
      addToast(error.message, 'error');
    }
  };

  const handleCancelOrder = async (order) => {
    const reason = window.prompt(`Are you sure you want to cancel invoice #${order.invoice_no}? Please enter reason:`);
    if (reason !== null) {
      try {
        await apiRequest(`/orders/${order.id}/cancel`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        addToast(`Order #${order.invoice_no} cancelled & inventory restored.`);
        triggerRefresh();
      } catch (error) {
        addToast(error.message, 'error');
      }
    }
  };

  return (
    <div className="p-4 lg:p-6 space-y-6 max-w-[1600px] mx-auto overflow-y-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <Receipt className="w-7 h-7 text-emerald-400" />
            Sales Register & Invoices
          </h2>
          <p className="text-xs text-slate-400">
            View transaction history, reprint invoices, refund/cancel sales, and download Excel registers
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Download Sales Register Excel */}
          <button
            onClick={async () => {
              try {
                await downloadFile('/settings/download-file/sales', 'Sales_Register.xlsx');
                addToast('Sales Register Excel downloaded!');
              } catch (error) {
                addToast(error.message, 'error');
              }
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-xl text-xs sm:text-sm font-semibold transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
            Download Sales Excel
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="p-4 bg-slate-900/80 backdrop-blur-md rounded-2xl border border-slate-800 flex flex-wrap items-center justify-between gap-3">
        {/* Search */}
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search Invoice # or Customer..."
            className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-10 pr-4 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
          />
        </div>

        {/* Payment Mode Filter */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {['ALL', 'CASH', 'ONLINE', 'CARD', 'SPLIT'].map((mode) => (
            <button
              key={mode}
              onClick={() => setPaymentFilter(mode)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                paymentFilter === mode
                  ? 'bg-emerald-500 text-slate-950 font-bold'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {mode === 'ALL' ? 'All Modes' : mode}
            </button>
          ))}
        </div>

        {/* Date Range Picker */}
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

      {/* Orders Table */}
      <div className="bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-300">
            <thead className="bg-slate-950/80 text-slate-400 uppercase tracking-wider text-[10px] border-b border-slate-800 font-bold">
              <tr>
                <th className="p-4">Invoice No</th>
                <th className="p-4">Date & Time</th>
                <th className="p-4">Customer</th>
                <th className="p-4">Cashier</th>
                <th className="p-4">Payment</th>
                <th className="p-4 text-right">Taxable</th>
                <th className="p-4 text-right">GST Total</th>
                <th className="p-4 text-right">Grand Total</th>
                <th className="p-4 text-center">Status</th>
                <th className="p-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={10} className="text-center p-8 text-slate-500">
                    Loading sales records...
                  </td>
                </tr>
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={10} className="text-center p-8 text-slate-500">
                    No sales invoices found matching criteria.
                  </td>
                </tr>
              ) : (
                orders.map((o) => {
                  const isCancelled = o.status === 'CANCELLED';

                  return (
                    <tr
                      key={o.id}
                      className={`hover:bg-slate-800/40 transition-colors ${
                        isCancelled ? 'opacity-60 bg-rose-950/10' : ''
                      }`}
                    >
                      {/* Invoice No */}
                      <td className="p-4 font-mono font-bold text-white">
                        #{o.invoice_no}
                      </td>

                      {/* Date & Time */}
                      <td className="p-4 text-slate-400">
                        {new Date(o.created_at).toLocaleString()}
                      </td>

                      {/* Customer */}
                      <td className="p-4">
                        <p className="font-semibold text-slate-200">{o.customer_name || 'Walk-in'}</p>
                        <p className="text-[10px] text-slate-500">{o.customer_phone || '-'}</p>
                      </td>

                      {/* Cashier */}
                      <td className="p-4 text-slate-300">
                        {o.cashier_name || 'Staff'}
                      </td>

                      {/* Payment Mode */}
                      <td className="p-4">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 font-semibold text-slate-300">
                          {o.payment_mode === 'CASH' && <Banknote className="w-3.5 h-3.5 text-emerald-400" />}
                          {o.payment_mode === 'ONLINE' && <QrCode className="w-3.5 h-3.5 text-sky-400" />}
                          {o.payment_mode === 'CARD' && <CreditCard className="w-3.5 h-3.5 text-indigo-400" />}
                          {o.payment_mode === 'SPLIT' && <Layers className="w-3.5 h-3.5 text-amber-400" />}
                          <span>{o.payment_mode}</span>
                        </span>
                      </td>

                      {/* Subtotal */}
                      <td className="p-4 text-right font-medium text-slate-400">
                        {settings.currency_symbol}{Number(o.subtotal).toFixed(2)}
                      </td>

                      {/* GST */}
                      <td className="p-4 text-right text-slate-400 font-medium">
                        {settings.currency_symbol}{Number(o.gst_amount).toFixed(2)}
                      </td>

                      {/* Grand Total */}
                      <td className="p-4 text-right font-black text-emerald-400 text-sm">
                        {settings.currency_symbol}{Number(o.grand_total).toFixed(2)}
                      </td>

                      {/* Status */}
                      <td className="p-4 text-center">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                            isCancelled
                              ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                              : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                          }`}
                        >
                          {isCancelled ? <XCircle className="w-3 h-3" /> : <CheckCircle2 className="w-3 h-3" />}
                          {o.status}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="p-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => handleViewInvoice(o.id)}
                            title="View / Print Invoice"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-emerald-500/20 text-slate-300 hover:text-emerald-400 transition-colors flex items-center gap-1 text-xs font-semibold px-2.5"
                          >
                            <Eye className="w-3.5 h-3.5" /> View
                          </button>

                          {!isCancelled && (isAdmin || isManager) && (
                            <button
                              onClick={() => handleCancelOrder(o)}
                              title="Cancel & Return Stock"
                              className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-400 transition-colors"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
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

      {/* Invoice Modal */}
      {selectedOrder && (
        <ReceiptModal
          order={selectedOrder}
          items={selectedItems}
          onClose={() => {
            setSelectedOrder(null);
            setSelectedItems([]);
          }}
        />
      )}
    </div>
  );
}
