import React, { useState, useEffect } from 'react';
import { useStore } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { apiRequest, downloadFile } from '../../api/apiClient';
import {
  BarChart3,
  TrendingUp,
  DollarSign,
  ShoppingBag,
  Percent,
  FileSpreadsheet,
  Download,
  AlertTriangle,
  Receipt,
  Wallet,
  Coins,
  CreditCard,
  PieChart as PieIcon,
  Calendar
} from 'lucide-react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend
} from 'recharts';

const COLORS = ['#22c55e', '#38bdf8', '#818cf8', '#f59e0b', '#ec4899'];

export default function StoreAnalytics() {
  const { settings, addToast, refreshKey } = useStore();
  const { isAdmin, isManager, isCashier } = useAuth();

  const [dashboard, setDashboard] = useState(null);
  const [trends, setTrends] = useState([]);
  const [gstSummary, setGstSummary] = useState(null);
  const [trendDays, setTrendDays] = useState(14);
  const [loading, setLoading] = useState(true);

  const loadAnalytics = async () => {
    try {
      setLoading(true);
      const [dashData, trendData, gstData] = await Promise.all([
        apiRequest('/analytics/dashboard'),
        apiRequest(`/analytics/sales-trend?days=${trendDays}`),
        isAdmin || isManager ? apiRequest('/analytics/gst-summary') : Promise.resolve(null),
      ]);

      setDashboard(dashData);
      setTrends(trendData.trend || []);
      setGstSummary(gstData);
    } catch (error) {
      addToast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAnalytics();
  }, [trendDays, refreshKey]);

  if (loading || !dashboard) {
    return (
      <div className="flex items-center justify-center h-96 text-slate-400 text-sm">
        Calculating store analytics & financial metrics...
      </div>
    );
  }

  const { today, month, inventory, topProducts, lowStockProducts, paymentBreakdown } = dashboard;

  const paymentChartData = (paymentBreakdown || []).map((p) => ({
    name: p.payment_mode,
    value: p.amount,
  }));

  return (
    <div className="p-4 lg:p-6 space-y-6 max-w-[1600px] mx-auto overflow-y-auto">
      {/* Header & Excel Master Export */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <BarChart3 className="w-7 h-7 text-emerald-400" />
            Store Analytics & Financial Intelligence
          </h2>
          <p className="text-xs text-slate-400">
            Real-time revenue, gross & net profit breakdown, GST tax liability, and Excel exports
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Master Excel Report Download */}
          {(isAdmin || isManager) && (
            <button
              onClick={async () => {
                try {
                  await downloadFile('/settings/export-excel', `Store_Master_Report_${Date.now()}.xlsx`);
                  addToast('Full master report downloaded!');
                } catch (error) {
                  addToast(error.message, 'error');
                }
              }}
              className="flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-bold text-xs sm:text-sm rounded-xl shadow-lg shadow-emerald-500/20 transition-all"
            >
              <Download className="w-4 h-4 stroke-[3]" /> Download Full Master Report (.xlsx)
            </button>
          )}
        </div>
      </div>

      {/* KPI Top Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Today's Sales */}
        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Today's Revenue</p>
              <h3 className="text-2xl font-black text-white mt-1">
                {settings.currency_symbol}{Number(today.total_revenue || 0).toFixed(2)}
              </h3>
              <p className="text-[11px] text-emerald-400 mt-1 font-semibold">{today.total_bills} completed bill(s)</p>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-500/10 text-emerald-400">
              <DollarSign className="w-6 h-6" />
            </div>
          </div>
        </div>

        {/* Month Gross Revenue */}
        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-sky-400">Month-to-Date Revenue</p>
              <h3 className="text-2xl font-black text-white mt-1">
                {settings.currency_symbol}{Number(month.total_revenue || 0).toFixed(2)}
              </h3>
              <p className="text-[11px] text-slate-400 mt-1">{month.total_bills} total bills this month</p>
            </div>
            <div className="p-3 rounded-2xl bg-sky-500/10 text-sky-400">
              <TrendingUp className="w-6 h-6" />
            </div>
          </div>
        </div>

        {/* Month Expenses */}
        <div className="p-5 rounded-3xl bg-slate-900/80 border border-slate-800 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-rose-400">Operating Expenses</p>
              <h3 className="text-2xl font-black text-white mt-1">
                {settings.currency_symbol}{Number(month.total_expense || 0).toFixed(2)}
              </h3>
              <p className="text-[11px] text-slate-400 mt-1">
                Other income: +{settings.currency_symbol}{Number(month.other_income || 0).toFixed(2)}
              </p>
            </div>
            <div className="p-3 rounded-2xl bg-rose-500/10 text-rose-400">
              <Wallet className="w-6 h-6" />
            </div>
          </div>
        </div>

        {/* Net Store Profit */}
        <div className="p-5 rounded-3xl bg-gradient-to-br from-emerald-950/60 to-slate-900 border border-emerald-500/30 relative overflow-hidden">
          <div className="flex justify-between items-start">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-400">Net Store Profit</p>
              <h3 className="text-2xl font-black text-emerald-300 mt-1">
                {!isCashier && month.net_profit !== null
                  ? `${settings.currency_symbol}${Number(month.net_profit).toFixed(2)}`
                  : 'Restricted'}
              </h3>
              <p className="text-[10px] text-slate-400 mt-1">Revenue - COGS - Expenses</p>
            </div>
            <div className="p-3 rounded-2xl bg-emerald-500/20 text-emerald-400">
              <Coins className="w-6 h-6" />
            </div>
          </div>
        </div>
      </div>

      {/* Sales Trend Chart & Payment Methods Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Sales Trend Area Chart */}
        <div className="lg:col-span-2 p-5 bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 mb-6">
            <div>
              <h3 className="text-base font-bold text-white">Daily Revenue & Profit Trend</h3>
              <p className="text-xs text-slate-400">Sales performance over time</p>
            </div>
            <div className="flex items-center gap-1 bg-slate-800 p-1 rounded-xl text-xs font-semibold">
              {[7, 14, 30].map((d) => (
                <button
                  key={d}
                  onClick={() => setTrendDays(d)}
                  className={`px-3 py-1 rounded-lg transition-all ${
                    trendDays === d ? 'bg-emerald-500 text-slate-950 font-bold' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Last {d} Days
                </button>
              ))}
            </div>
          </div>

          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trends} margin={{ top: 10, right: 10, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22c55e" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#22c55e" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="colorProfit" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                <XAxis dataKey="date" stroke="#64748b" fontSize={10} />
                <YAxis stroke="#64748b" fontSize={10} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '12px', fontSize: '12px' }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
                <Area type="monotone" dataKey="revenue" name="Total Revenue (₹)" stroke="#22c55e" strokeWidth={2} fillOpacity={1} fill="url(#colorRevenue)" />
                {!isCashier && (
                  <Area type="monotone" dataKey="profit" name="Gross Profit (₹)" stroke="#38bdf8" strokeWidth={2} fillOpacity={1} fill="url(#colorProfit)" />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Payment Methods Distribution */}
        <div className="p-5 bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800 flex flex-col justify-between">
          <div>
            <h3 className="text-base font-bold text-white mb-1">Payment Modes</h3>
            <p className="text-xs text-slate-400 mb-4">Cash vs Online UPI vs Card breakdown</p>

            <div className="h-52 w-full flex items-center justify-center">
              {paymentChartData.length === 0 ? (
                <p className="text-xs text-slate-500">No payment records yet.</p>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={paymentChartData}
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={75}
                      paddingAngle={4}
                      dataKey="value"
                    >
                      {paymentChartData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '12px', fontSize: '12px' }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Payment legends */}
          <div className="space-y-2 pt-2 border-t border-slate-800">
            {paymentBreakdown.map((p, idx) => (
              <div key={p.payment_mode} className="flex justify-between items-center text-xs">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full" style={{ backgroundColor: COLORS[idx % COLORS.length] }} />
                  <span className="font-semibold text-slate-200">{p.payment_mode}</span>
                </div>
                <div className="font-mono font-bold text-white">
                  {settings.currency_symbol}{Number(p.amount).toFixed(2)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Top 5 Products & Low Stock Alerts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Top Products */}
        <div className="p-5 bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800">
          <h3 className="text-base font-bold text-white mb-1">Top Selling Items This Month</h3>
          <p className="text-xs text-slate-400 mb-4">Highest volume items</p>

          <div className="space-y-3">
            {topProducts.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">No sales data for this month yet.</p>
            ) : (
              topProducts.map((p, index) => (
                <div
                  key={index}
                  className="p-3 bg-slate-800/60 rounded-2xl border border-slate-700/50 flex items-center justify-between"
                >
                  <div className="flex items-center gap-3">
                    <span className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-400 font-bold text-xs flex items-center justify-center">
                      #{index + 1}
                    </span>
                    <div>
                      <p className="font-bold text-white text-xs sm:text-sm">{p.product_name}</p>
                      <p className="text-[10px] text-slate-400 font-mono">SKU: {p.sku}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-emerald-400 text-xs sm:text-sm">
                      {p.total_qty_sold} units sold
                    </p>
                    <p className="text-[10px] text-slate-400">
                      Rev: {settings.currency_symbol}{Number(p.total_revenue).toFixed(2)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Low Stock Warning List */}
        <div className="p-5 bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-400" /> Low Stock Items
              </h3>
              <p className="text-xs text-slate-400">Products nearing reorder threshold</p>
            </div>
            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
              {inventory.low_stock_count} Alert(s)
            </span>
          </div>

          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
            {lowStockProducts.length === 0 ? (
              <p className="text-xs text-emerald-400 text-center py-6">All stock levels are healthy!</p>
            ) : (
              lowStockProducts.map((p) => (
                <div
                  key={p.id}
                  className="p-3 bg-slate-800/60 rounded-xl border border-amber-500/20 flex items-center justify-between text-xs"
                >
                  <div>
                    <p className="font-bold text-white">{p.name}</p>
                    <p className="text-[10px] text-slate-400 font-mono">SKU: {p.sku} | Threshold: {p.min_stock_alert}</p>
                  </div>
                  <div className="text-right">
                    <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-rose-500/20 text-rose-400">
                      {p.stock_qty} {p.unit} remaining
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* GST Tax Summary Card (For Accountants / Filing) */}
      {gstSummary && (
        <div className="p-6 bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <Percent className="w-5 h-5 text-emerald-400" /> GST Tax Liability Summary (Month: {gstSummary.period})
              </h3>
              <p className="text-xs text-slate-400">Formatted summary for monthly GSTR-1 / GSTR-3B tax filing</p>
            </div>
            <div className="text-right">
              <span className="text-xs text-slate-400 font-mono">Store GSTIN: {settings.gstin}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            <div className="p-3 bg-slate-800 rounded-xl">
              <p className="text-[10px] font-semibold text-slate-400 uppercase">Total Taxable Value</p>
              <p className="text-base font-bold text-white mt-1">
                {settings.currency_symbol}{Number(gstSummary.summary.total_taxable_value || 0).toFixed(2)}
              </p>
            </div>

            <div className="p-3 bg-slate-800 rounded-xl">
              <p className="text-[10px] font-semibold text-slate-400 uppercase">CGST (Intrastate)</p>
              <p className="text-base font-bold text-emerald-400 mt-1">
                {settings.currency_symbol}{(Number(gstSummary.summary.total_gst || 0) / 2).toFixed(2)}
              </p>
            </div>

            <div className="p-3 bg-slate-800 rounded-xl">
              <p className="text-[10px] font-semibold text-slate-400 uppercase">SGST (Intrastate)</p>
              <p className="text-base font-bold text-emerald-400 mt-1">
                {settings.currency_symbol}{(Number(gstSummary.summary.total_gst || 0) / 2).toFixed(2)}
              </p>
            </div>

            <div className="p-3 bg-slate-800 rounded-xl">
              <p className="text-[10px] font-semibold text-slate-400 uppercase">Total GST Collected</p>
              <p className="text-base font-bold text-amber-400 mt-1">
                {settings.currency_symbol}{Number(gstSummary.summary.total_gst || 0).toFixed(2)}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Excel Ledgers Quick Download Hub */}
      <div className="p-6 bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800 space-y-4">
        <h3 className="text-base font-bold text-white flex items-center gap-2">
          <FileSpreadsheet className="w-5 h-5 text-emerald-400" /> Excel Spreadsheet Ledger Center
        </h3>
        <p className="text-xs text-slate-400">
          All transactions are live-synchronized with standard Microsoft Excel `.xlsx` spreadsheets in your store directory:
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
          {[
            { id: 'sales', name: 'Sales Register', file: 'Sales_Register.xlsx', desc: 'All invoices & margins' },
            { id: 'items', name: 'Itemized Sales', file: 'Itemized_Sales.xlsx', desc: 'Line by line product sales' },
            { id: 'inventory', name: 'Inventory Ledger', file: 'Inventory_Ledger.xlsx', desc: 'Current stock valuation' },
            { id: 'expenses', name: 'Expenses & Income', file: 'Expenses_And_Income.xlsx', desc: 'Operating costs' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={async () => {
                try {
                  await downloadFile(`/settings/download-file/${item.id}`, item.file);
                  addToast(`${item.name} Excel ledger downloaded!`);
                } catch (error) {
                  addToast(error.message, 'error');
                }
              }}
              className="p-4 text-left bg-slate-800/80 hover:bg-slate-800 border border-slate-700/80 hover:border-emerald-500/50 rounded-2xl transition-all flex flex-col justify-between group"
            >
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <h4 className="font-bold text-white text-xs group-hover:text-emerald-400 transition-colors">
                    {item.name}
                  </h4>
                  <Download className="w-4 h-4 text-slate-400 group-hover:text-emerald-400" />
                </div>
                <p className="text-[10px] text-slate-400">{item.desc}</p>
              </div>
              <p className="text-[10px] font-mono text-emerald-400 mt-3">{item.file}</p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
