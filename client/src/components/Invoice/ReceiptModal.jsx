import React, { useState, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { Printer, Download, X, FileText, CheckCircle2, QrCode } from 'lucide-react';
import jsPDF from 'jspdf';
import 'jspdf-autotable';

export default function ReceiptModal({ order, items, onClose }) {
  const { settings } = useStore();
  const [viewMode, setViewMode] = useState('thermal'); // 'thermal' | 'a4'
  const printRef = useRef();

  if (!order) return null;

  const handleBrowserPrint = () => {
    window.print();
  };

  const handleDownloadPDF = () => {
    try {
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      // Header
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(18);
      doc.text(settings.store_name || 'RetailMaster Store', 105, 20, { align: 'center' });

      doc.setFontSize(10);
      doc.setFont('helvetica', 'normal');
      doc.text(settings.address || '', 105, 26, { align: 'center' });
      doc.text(`Phone: ${settings.phone || ''} | GSTIN: ${settings.gstin || 'N/A'}`, 105, 31, { align: 'center' });

      doc.setDrawColor(200, 200, 200);
      doc.line(14, 36, 196, 36);

      // Invoice Details
      doc.setFont('helvetica', 'bold');
      doc.text(`TAX INVOICE`, 14, 43);
      doc.setFont('helvetica', 'normal');
      doc.text(`Invoice No: ${order.invoice_no}`, 14, 49);
      doc.text(`Date & Time: ${new Date(order.created_at).toLocaleString()}`, 14, 55);
      doc.text(`Cashier: ${order.cashier_name || 'Staff'}`, 14, 61);

      doc.text(`Billed To: ${order.customer_name || 'Walk-in Customer'}`, 120, 49);
      doc.text(`Phone: ${order.customer_phone || '-'}`, 120, 55);
      if (order.customer_gstin) {
        doc.text(`Customer GSTIN: ${order.customer_gstin}`, 120, 61);
      }

      // Table of Items
      const tableRows = items.map((item, index) => {
        const itemTotal = item.total_amount || item.final_unit_price * item.quantity;
        return [
          index + 1,
          item.product_name,
          item.sku || '-',
          item.quantity,
          `${settings.currency_symbol} ${Number(item.final_unit_price).toFixed(2)}`,
          `${item.gst_rate || 0}%`,
          `${settings.currency_symbol} ${Number(itemTotal).toFixed(2)}`,
        ];
      });

      doc.autoTable({
        startY: 68,
        head: [['#', 'Item Description', 'SKU', 'Qty', 'Unit Price', 'GST %', 'Amount']],
        body: tableRows,
        theme: 'striped',
        headStyles: { fillColor: [30, 41, 59] },
        styles: { fontSize: 9 },
      });

      const finalY = doc.lastAutoTable.finalY + 10;

      // Summary
      doc.setFontSize(10);
      doc.text(`Subtotal:`, 130, finalY);
      doc.text(`${settings.currency_symbol} ${Number(order.subtotal).toFixed(2)}`, 190, finalY, { align: 'right' });

      if (order.discount_amount > 0) {
        doc.text(`Discount:`, 130, finalY + 6);
        doc.text(`- ${settings.currency_symbol} ${Number(order.discount_amount).toFixed(2)}`, 190, finalY + 6, { align: 'right' });
      }

      doc.text(`GST Included:`, 130, finalY + 12);
      doc.text(`${settings.currency_symbol} ${Number(order.gst_amount).toFixed(2)}`, 190, finalY + 12, { align: 'right' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12);
      doc.text(`Grand Total:`, 130, finalY + 20);
      doc.text(`${settings.currency_symbol} ${Number(order.grand_total).toFixed(2)}`, 190, finalY + 20, { align: 'right' });

      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.text(`Payment Mode: ${order.payment_mode}`, 14, finalY + 10);
      doc.text(`Thank you for shopping with us! Please visit again.`, 105, finalY + 35, { align: 'center' });

      doc.save(`Invoice_${order.invoice_no}.pdf`);
    } catch (err) {
      console.error('PDF Generation Error:', err);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md overflow-y-auto">
      <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between bg-slate-900/90 sticky top-0 z-10">
          <div className="flex items-center gap-2">
            <span className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
              <CheckCircle2 className="w-5 h-5" />
            </span>
            <div>
              <h3 className="font-bold text-base text-white">Invoice Generated</h3>
              <p className="text-xs text-slate-400 font-mono">{order.invoice_no}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* View format switcher */}
            <div className="flex bg-slate-800 p-1 rounded-xl text-xs font-semibold">
              <button
                onClick={() => setViewMode('thermal')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  viewMode === 'thermal' ? 'bg-emerald-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                }`}
              >
                Thermal Slip (80mm)
              </button>
              <button
                onClick={() => setViewMode('a4')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  viewMode === 'a4' ? 'bg-emerald-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                }`}
              >
                Full Tax Invoice (A4)
              </button>
            </div>

            <button
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Printable Content Area */}
        <div className="flex-1 p-6 overflow-y-auto bg-slate-950/50 flex justify-center">
          <div
            id="printable-receipt"
            ref={printRef}
            className={`bg-white text-black p-6 rounded-2xl shadow-xl transition-all ${
              viewMode === 'thermal' ? 'w-[340px] font-mono text-xs' : 'w-full max-w-xl font-sans text-sm'
            }`}
          >
            {/* Thermal Slip Template */}
            {viewMode === 'thermal' ? (
              <div className="space-y-3">
                <div className="text-center pb-2 border-b border-dashed border-gray-400">
                  {settings.logo_url && (
                    <img src={settings.logo_url} alt="Logo" className="h-10 w-auto mx-auto mb-1 object-contain" />
                  )}
                  <h2 className="text-base font-extrabold uppercase tracking-wide">{settings.store_name}</h2>
                  <p className="text-[11px] text-gray-700">{settings.address}</p>
                  <p className="text-[10px] text-gray-600">Tel: {settings.phone} | GST: {settings.gstin}</p>
                </div>

                <div className="flex justify-between text-[11px] border-b border-dashed border-gray-400 pb-2">
                  <div>
                    <p><span className="font-bold">Bill No:</span> {order.invoice_no}</p>
                    <p><span className="font-bold">Date:</span> {new Date(order.created_at).toLocaleDateString()}</p>
                  </div>
                  <div className="text-right">
                    <p><span className="font-bold">Time:</span> {new Date(order.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
                    <p><span className="font-bold">Cashier:</span> {order.cashier_name || 'Staff'}</p>
                  </div>
                </div>

                {order.customer_name && order.customer_name !== 'Walk-in Customer' && (
                  <div className="text-[11px] border-b border-dashed border-gray-400 pb-2">
                    <p><span className="font-bold">Customer:</span> {order.customer_name} ({order.customer_phone || '-'})</p>
                  </div>
                )}

                {/* Items Table */}
                <table className="w-full text-[11px] my-2">
                  <thead>
                    <tr className="border-b border-dashed border-gray-500 text-left">
                      <th className="pb-1">Item</th>
                      <th className="pb-1 text-center">Qty</th>
                      <th className="pb-1 text-right">Price</th>
                      <th className="pb-1 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((it, idx) => (
                      <tr key={idx} className="border-b border-gray-200">
                        <td className="py-1">
                          <p className="font-bold">{it.product_name}</p>
                          <p className="text-[9px] text-gray-500">GST {it.gst_rate}%</p>
                        </td>
                        <td className="py-1 text-center">{it.quantity}</td>
                        <td className="py-1 text-right">{settings.currency_symbol}{Number(it.final_unit_price).toFixed(2)}</td>
                        <td className="py-1 text-right font-semibold">{settings.currency_symbol}{Number(it.total_amount).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Totals */}
                <div className="border-t border-dashed border-gray-400 pt-2 space-y-1 text-[11px]">
                  <div className="flex justify-between">
                    <span>Subtotal:</span>
                    <span>{settings.currency_symbol}{Number(order.subtotal).toFixed(2)}</span>
                  </div>
                  {order.discount_amount > 0 && (
                    <div className="flex justify-between text-gray-700">
                      <span>Discount:</span>
                      <span>-{settings.currency_symbol}{Number(order.discount_amount).toFixed(2)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-gray-600 text-[10px]">
                    <span>Incl. Total GST:</span>
                    <span>{settings.currency_symbol}{Number(order.gst_amount).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-sm border-t border-gray-400 pt-1">
                    <span>GRAND TOTAL:</span>
                    <span>{settings.currency_symbol}{Number(order.grand_total).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between text-[11px] pt-1">
                    <span>Payment Mode:</span>
                    <span className="font-bold uppercase">{order.payment_mode}</span>
                  </div>
                  {order.cash_tendered > 0 && (
                    <div className="flex justify-between text-[10px] text-gray-600">
                      <span>Cash Tendered / Change:</span>
                      <span>{settings.currency_symbol}{order.cash_tendered} / {settings.currency_symbol}{order.change_returned}</span>
                    </div>
                  )}
                </div>

                <div className="text-center pt-3 border-t border-dashed border-gray-400 text-[10px]">
                  <p className="font-bold">THANK YOU FOR YOUR VISIT!</p>
                  <p className="text-gray-500">Goods once sold can be exchanged within 7 days.</p>
                </div>
              </div>
            ) : (
              /* A4 Tax Invoice Format */
              <div className="space-y-4">
                <div className="flex justify-between items-start border-b border-slate-300 pb-3">
                  <div>
                    {settings.logo_url && (
                      <img src={settings.logo_url} alt="Logo" className="h-14 w-auto mb-2 object-contain" />
                    )}
                    <h2 className="text-xl font-black text-slate-900">{settings.store_name}</h2>
                    <p className="text-xs text-slate-600">{settings.tagline}</p>
                    <p className="text-xs text-slate-700 mt-1">{settings.address}</p>
                    <p className="text-xs text-slate-700">Phone: {settings.phone} | Email: {settings.email}</p>
                    <p className="text-xs font-bold text-slate-800">GSTIN: {settings.gstin}</p>
                  </div>
                  <div className="text-right">
                    <span className="inline-block px-3 py-1 bg-slate-900 text-white font-bold text-xs rounded">
                      TAX INVOICE
                    </span>
                    <p className="text-xs font-bold mt-2">Invoice: #{order.invoice_no}</p>
                    <p className="text-xs text-slate-600">Date: {new Date(order.created_at).toLocaleString()}</p>
                  </div>
                </div>

                {/* Customer Details */}
                <div className="grid grid-cols-2 gap-4 p-3 bg-slate-100 rounded-lg text-xs">
                  <div>
                    <p className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">Billed To:</p>
                    <p className="font-semibold text-slate-900">{order.customer_name || 'Walk-in Customer'}</p>
                    <p className="text-slate-600">Phone: {order.customer_phone || '-'}</p>
                  </div>
                  <div>
                    <p className="font-bold text-slate-800 uppercase tracking-wider text-[10px]">Tax Info:</p>
                    <p className="text-slate-700">Customer GSTIN: {order.customer_gstin || 'Unregistered'}</p>
                    <p className="text-slate-700">Place of Supply: State (Intrastate)</p>
                  </div>
                </div>

                {/* Items Table */}
                <table className="w-full text-left text-xs border border-slate-200">
                  <thead className="bg-slate-800 text-white">
                    <tr>
                      <th className="p-2">#</th>
                      <th className="p-2">Description</th>
                      <th className="p-2">SKU</th>
                      <th className="p-2 text-center">Qty</th>
                      <th className="p-2 text-right">Price</th>
                      <th className="p-2 text-center">GST %</th>
                      <th className="p-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {items.map((it, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="p-2 text-slate-500">{idx + 1}</td>
                        <td className="p-2 font-medium">{it.product_name}</td>
                        <td className="p-2 text-slate-500">{it.sku || '-'}</td>
                        <td className="p-2 text-center font-bold">{it.quantity}</td>
                        <td className="p-2 text-right">{settings.currency_symbol}{Number(it.final_unit_price).toFixed(2)}</td>
                        <td className="p-2 text-center">{it.gst_rate}%</td>
                        <td className="p-2 text-right font-bold">{settings.currency_symbol}{Number(it.total_amount).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Financial Summary */}
                <div className="flex justify-between items-start pt-2">
                  <div className="text-xs text-slate-600 space-y-1">
                    <p><span className="font-semibold">Payment Mode:</span> {order.payment_mode}</p>
                    <p><span className="font-semibold">Cashier:</span> {order.cashier_name || 'Staff'}</p>
                    <p className="text-[10px] text-slate-500 mt-4">Authorized Signatory / Computer Generated</p>
                  </div>

                  <div className="w-60 text-xs space-y-1.5">
                    <div className="flex justify-between text-slate-600">
                      <span>Subtotal:</span>
                      <span>{settings.currency_symbol}{Number(order.subtotal).toFixed(2)}</span>
                    </div>
                    {order.discount_amount > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>Discount:</span>
                        <span>-{settings.currency_symbol}{Number(order.discount_amount).toFixed(2)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-600">
                      <span>GST Component:</span>
                      <span>{settings.currency_symbol}{Number(order.gst_amount).toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between text-base font-extrabold text-slate-900 border-t-2 border-slate-900 pt-1.5">
                      <span>Grand Total:</span>
                      <span>{settings.currency_symbol}{Number(order.grand_total).toFixed(2)}</span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Modal Actions */}
        <div className="p-4 border-t border-slate-800 bg-slate-900 flex items-center justify-between">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-semibold text-slate-400 hover:text-white rounded-xl bg-slate-800"
          >
            Close
          </button>

          <div className="flex gap-2">
            <button
              onClick={handleDownloadPDF}
              className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-sm font-semibold transition-colors"
            >
              <Download className="w-4 h-4" /> Download PDF
            </button>
            <button
              onClick={handleBrowserPrint}
              className="flex items-center gap-2 px-5 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl text-sm font-bold shadow-lg shadow-emerald-500/20 transition-all"
            >
              <Printer className="w-4 h-4" /> Print Receipt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
