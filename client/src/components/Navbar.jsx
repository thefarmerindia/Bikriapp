import React from 'react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import {
  ShoppingCart,
  Package,
  Receipt,
  Wallet,
  BarChart3,
  Settings,
  Users,
  LogOut,
  KeyRound,
  Store,
  Sparkles
} from 'lucide-react';

export default function Navbar({ activeTab, setActiveTab, onOpenPinModal }) {
  const { user, logout, isAdmin, isManager } = useAuth();
  const { settings } = useStore();

  const navItems = [
    { id: 'pos', label: 'POS Terminal', icon: ShoppingCart, role: 'all' },
    { id: 'inventory', label: 'Inventory', icon: Package, role: 'all' },
    { id: 'billing', label: 'Invoices & Sales', icon: Receipt, role: 'all' },
    { id: 'expenses', label: 'Expenses & Income', icon: Wallet, role: 'all' },
    { id: 'analytics', label: 'Analytics & GST', icon: BarChart3, role: 'all' },
    { id: 'settings', label: 'Settings', icon: Settings, role: 'manager' },
    { id: 'users', label: 'Staff Users', icon: Users, role: 'admin' },
  ];

  const filteredNavItems = navItems.filter((item) => {
    if (item.role === 'all') return true;
    if (item.role === 'manager' && (isAdmin || isManager)) return true;
    if (item.role === 'admin' && isAdmin) return true;
    return false;
  });

  return (
    <header className="sticky top-0 z-30 bg-slate-900/80 backdrop-blur-md border-b border-slate-800 px-4 lg:px-6 py-2.5">
      <div className="flex items-center justify-between gap-4">
        {/* Brand & Store Name */}
        <div className="flex items-center gap-3">
          {settings.logo_url ? (
            <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 overflow-hidden flex items-center justify-center shadow-lg shadow-slate-900/40 shrink-0">
              <img src={settings.logo_url} alt="Logo" className="w-full h-full object-contain" />
            </div>
          ) : (
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-700 flex items-center justify-center shadow-lg shadow-emerald-500/20 text-white font-bold text-xl tracking-wider">
              <Store className="w-5 h-5" />
            </div>
          )}
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-extrabold text-base lg:text-lg tracking-tight text-white flex items-center gap-1.5">
                {settings.store_name || 'RetailMaster'}
              </h1>
            </div>
            <p className="text-xs text-slate-400 hidden sm:block">
              {settings.tagline || 'Point of Sale & Inventory Suite'}
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <nav className="flex items-center gap-1 overflow-x-auto py-1">
          {filteredNavItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 whitespace-nowrap ${
                  isActive
                    ? 'bg-emerald-500 text-slate-950 shadow-lg shadow-emerald-500/25 font-bold scale-[1.02]'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
                }`}
              >
                <Icon className={`w-4 h-4 ${isActive ? 'text-slate-950' : 'text-slate-400'}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* User Role Badge & Actions */}
        <div className="flex items-center gap-2">
          {user && (
            <div className="hidden md:flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-slate-800/80 border border-slate-700/60">
              <div className="w-7 h-7 rounded-lg bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-xs uppercase">
                {user.full_name?.charAt(0) || 'U'}
              </div>
              <div className="text-left">
                <p className="text-xs font-semibold text-slate-200 leading-tight">{user.full_name}</p>
                <p className="text-[10px] font-medium uppercase tracking-wider text-emerald-400">
                  {user.role}
                </p>
              </div>
            </div>
          )}

          {/* Quick PIN Switch */}
          <button
            onClick={onOpenPinModal}
            title="Fast PIN Switch / Cashier Handover"
            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition-colors"
          >
            <KeyRound className="w-4 h-4" />
          </button>

          {/* Logout */}
          <button
            onClick={logout}
            title="Logout"
            className="p-2 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-400 border border-slate-700 hover:border-rose-500/30 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
