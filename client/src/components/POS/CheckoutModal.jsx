import React, { useState, useEffect } from 'react';
import { useStore } from '../../context/StoreContext';
import { apiRequest } from '../../api/apiClient';
import {
  Banknote,
  QrCode,
  CreditCard,
  Layers,
  CheckCircle2,
  X,
  User,
  Phone,
  FileSpreadsheet,
  Coins,
  ArrowRight
} from 'lucide-react';
import confetti from 'canvas-confetti';

export default function CheckoutModal({ onOrderCompleted, onClose }) {
  const {
    cart,
    subtotalGross,
    discountAmount,
    discountPercent,
    gstTotal,
    grandTotal,
    clearCart,
    settings,
    addToast,
    triggerRefresh
  } = useStore();

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerGstin, setCustomerGstin] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH'); // CASH | ONLINE | CARD | SPLIT
  const [cashTendered, setCashTendered] = useState(grandTotal);
  const [splitCashAmount, setSplitCashAmount] = useState(Math.floor(grandTotal / 2));
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setCashTendered(grandTotal);
  }, [grandTotal]);

  const changeReturned = Math.max(0, parseFloat(cashTendered || 0) - grandTotal);
  const splitOnlineAmount = Math.max(0, grandTotal - parseFloat(splitCashAmount || 0));

  const handleQuickCash = (amount) => {
    setCashTendered(amount);
  };

  const handleAddCash = (amount) => {
    setCashTendered((prev) => (parseFloat(prev || 0) + amount));
  };

  const handleSubmitCheckout = async (e) => {
    e.preventDefault();
    if (cart.length === 0) {
      addToast('Cart is empty', 'error');
      return;
    }

    if (paymentMode === 'CASH' && parseFloat(cashTendered || 0) < grandTotal) {
      addToast(`Cash tendered cannot be less than Grand Total (${settings.currency_symbol}${grandTotal})`, 'error');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        customer_name: customerName || 'Walk-in Customer',
        customer_phone: customerPhone,
        customer_gstin: customerGstin,
        items: cart.map((item) => ({
          product_id: item.product_id,
          quantity: item.quantity,
          unit_selling_price: item.unit_selling_price,
          final_unit_price: item.final_unit_price,
          gst_rate: item.gst_rate,
        })),
        subtotal: subtotalGross,
        discount_amount: discountAmount,
        gst_amount: gstTotal,
        grand_total: grandTotal,
        payment_mode: paymentMode,
        cash_tendered: paymentMode === 'CASH' ? parseFloat(cashTendered) : (paymentMode === 'SPLIT' ? parseFloat(splitCashAmount) : 0),
        change_returned: paymentMode === 'CASH' ? changeReturned : 0,
        online_amount: paymentMode === 'ONLINE' ? grandTotal : (paymentMode === 'SPLIT' ? splitOnlineAmount : 0),
        notes: notes,
      };

      const response = await apiRequest('/orders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      // Confetti burst on checkout success
      try {
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
        });
      } catch (cErr) {}

      addToast(`Order ${response.order.invoice_no} completed & Excel ledger updated!`);
      clearCart();
      triggerRefresh();
      onOrderCompleted(response.order, response.items);
    } catch (error) {
      addToast(error.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const upiQrString = `https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=upi://pay?pa=merchant@upi&pn=${encodeURIComponent(settings.store_name)}&am=${grandTotal}&cu=INR`;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md">
      <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[95vh] animate-scale-in">
        {/* Header */}
        <div className="p-5 border-b border-slate-800 flex items-center justify-between bg-slate-900/90">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              Finalize Sale & Checkout
            </h2>
            <p className="text-xs text-slate-400">Total payable: <span className="text-emerald-400 font-bold text-sm">{settings.currency_symbol}{grandTotal.toFixed(2)}</span> ({cart.length} items)</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmitCheckout} className="p-6 overflow-y-auto space-y-6 flex-1">
          {/* Customer Information */}
          <div className="bg-slate-950/50 p-4 rounded-2xl border border-slate-800 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300">Customer Details (Optional)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-[11px] font-medium text-slate-400 block mb-1">Customer Name</label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Walk-in Customer"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-medium text-slate-400 block mb-1">Mobile / Phone</label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="+91 9876543210"
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-medium text-slate-400 block mb-1">Customer GSTIN (B2B)</label>
                <input
                  type="text"
                  value={customerGstin}
                  onChange={(e) => setCustomerGstin(e.target.value)}
                  placeholder="27AAAAA0000A1Z5"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-500 font-mono"
                />
              </div>
            </div>
          </div>

          {/* Payment Method Selector */}
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-300 mb-3">Select Payment Mode</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[
                { id: 'CASH', label: 'Cash', icon: Banknote, color: 'emerald' },
                { id: 'ONLINE', label: 'UPI / Online', icon: QrCode, color: 'sky' },
                { id: 'CARD', label: 'Card (POS)', icon: CreditCard, color: 'indigo' },
                { id: 'SPLIT', label: 'Split (Cash+UPI)', icon: Layers, color: 'amber' },
              ].map((m) => {
                const Icon = m.icon;
                const isSelected = paymentMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPaymentMode(m.id)}
                    className={`p-3.5 rounded-2xl border flex flex-col items-center justify-center gap-2 transition-all ${
                      isSelected
                        ? 'bg-emerald-500/15 border-emerald-500 text-emerald-400 font-bold shadow-lg shadow-emerald-500/10'
                        : 'bg-slate-800/80 border-slate-700/80 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span className="text-xs">{m.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Payment Mode Specific Inputs */}
          {paymentMode === 'CASH' && (
            <div className="bg-slate-950/60 p-5 rounded-2xl border border-slate-800 space-y-4">
              <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
                <div className="w-full sm:w-1/2">
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">Cash Tendered by Customer</label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold text-base">
                      {settings.currency_symbol}
                    </span>
                    <input
                      type="number"
                      step="any"
                      min={0}
                      value={cashTendered}
                      onChange={(e) => setCashTendered(e.target.value)}
                      className="w-full bg-slate-800 border-2 border-emerald-500/50 rounded-xl pl-8 pr-4 py-2.5 text-lg font-bold text-emerald-400 focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>

                <div className="w-full sm:w-1/2 p-3.5 bg-slate-900 rounded-xl border border-slate-800 flex justify-between items-center">
                  <div>
                    <p className="text-[11px] font-semibold text-slate-400">Change to Return:</p>
                    <p className="text-2xl font-black text-amber-400">
                      {settings.currency_symbol}{changeReturned.toFixed(2)}
                    </p>
                  </div>
                  <Coins className="w-8 h-8 text-amber-400/40" />
                </div>
              </div>

              {/* Quick Cash Buttons */}
              <div>
                <p className="text-[11px] text-slate-400 mb-2">Quick Cash Amounts:</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleQuickCash(grandTotal)}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-semibold rounded-lg text-emerald-400 border border-slate-700"
                  >
                    Exact ({settings.currency_symbol}{grandTotal.toFixed(0)})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleQuickCash(Math.ceil(grandTotal / 100) * 100)}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-semibold rounded-lg text-slate-200 border border-slate-700"
                  >
                    Round to 100 ({settings.currency_symbol}{Math.ceil(grandTotal / 100) * 100})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddCash(100)}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-semibold rounded-lg text-slate-200 border border-slate-700"
                  >
                    + {settings.currency_symbol}100
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddCash(500)}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-semibold rounded-lg text-slate-200 border border-slate-700"
                  >
                    + {settings.currency_symbol}500
                  </button>
                </div>
              </div>
            </div>
          )}

          {paymentMode === 'ONLINE' && (
            <div className="bg-slate-950/60 p-5 rounded-2xl border border-slate-800 flex flex-col sm:flex-row items-center gap-6">
              <div className="bg-white p-2.5 rounded-2xl shadow-lg shrink-0">
                <img src={upiQrString} alt="UPI QR Code" className="w-36 h-36 rounded-lg" />
              </div>
              <div className="space-y-2 text-center sm:text-left">
                <h4 className="font-bold text-white text-base">Scan QR to Pay via UPI / Apps</h4>
                <p className="text-xs text-slate-400">
                  Accept payments from Google Pay, PhonePe, Paytm, or any BHIM UPI app.
                </p>
                <div className="inline-block px-3 py-1.5 bg-sky-500/10 border border-sky-500/20 rounded-xl text-sky-400 font-mono font-bold text-sm">
                  Amount: {settings.currency_symbol}{grandTotal.toFixed(2)}
                </div>
              </div>
            </div>
          )}

          {paymentMode === 'SPLIT' && (
            <div className="bg-slate-950/60 p-5 rounded-2xl border border-slate-800 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">Cash Part ({settings.currency_symbol})</label>
                  <input
                    type="number"
                    step="any"
                    value={splitCashAmount}
                    onChange={(e) => setSplitCashAmount(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2.5 text-base font-bold text-emerald-400 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1.5">Online / UPI Balance ({settings.currency_symbol})</label>
                  <div className="w-full bg-slate-800/60 border border-slate-700/60 rounded-xl px-3.5 py-2.5 text-base font-bold text-sky-400">
                    {settings.currency_symbol}{splitOnlineAmount.toFixed(2)}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Notes */}
          <div>
            <label className="text-[11px] font-medium text-slate-400 block mb-1">Order Notes (Optional)</label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Home delivery, Special packing, Customer loyalty disc"
              className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
        </form>

        {/* Footer Checkout Action */}
        <div className="p-5 border-t border-slate-800 bg-slate-900 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-emerald-400">
            <FileSpreadsheet className="w-4 h-4" />
            <span className="hidden sm:inline">Will auto-record in Database & Excel Ledger</span>
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-slate-800 text-slate-300 font-semibold text-sm hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSubmitCheckout}
              disabled={submitting}
              className="flex items-center gap-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-extrabold text-sm shadow-xl shadow-emerald-500/25 transition-all transform active:scale-95"
            >
              {submitting ? 'Processing...' : `Confirm & Print Bill (${settings.currency_symbol}${grandTotal.toFixed(2)})`}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
