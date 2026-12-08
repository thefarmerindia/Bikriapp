import React, { useState } from 'react';
import { useAuth } from './context/AuthContext';
import Navbar from './components/Navbar';
import AuthModal from './components/AuthModal';
import ToastContainer from './components/ToastContainer';

// View Tabs
import POSTerminal from './components/POS/POSTerminal';
import InventoryManager from './components/Inventory/InventoryManager';
import BillingHistory from './components/Billing/BillingHistory';
import ExpenseTracker from './components/Expenses/ExpenseTracker';
import StoreAnalytics from './components/Analytics/StoreAnalytics';
import SettingsView from './components/Settings/SettingsView';
import UserManager from './components/Users/UserManager';

export default function App() {
  const { user, loading } = useAuth();
  const [activeTab, setActiveTab] = useState('pos');
  const [showPinSwitchModal, setShowPinSwitchModal] = useState(false);

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-slate-950 text-slate-400">
        <div className="w-12 h-12 rounded-2xl border-4 border-emerald-500 border-t-transparent animate-spin mb-4" />
        <p className="text-sm font-semibold tracking-wide">Starting RetailMaster POS...</p>
      </div>
    );
  }

  // If user is not logged in, display full login interface
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col justify-between">
        <AuthModal />
        <ToastContainer />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 flex flex-col selection:bg-emerald-500 selection:text-white">
      {/* Top Navbar */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenPinModal={() => setShowPinSwitchModal(true)}
      />

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col">
        {activeTab === 'pos' && <POSTerminal />}
        {activeTab === 'inventory' && <InventoryManager />}
        {activeTab === 'billing' && <BillingHistory />}
        {activeTab === 'expenses' && <ExpenseTracker />}
        {activeTab === 'analytics' && <StoreAnalytics />}
        {activeTab === 'settings' && <SettingsView />}
        {activeTab === 'users' && <UserManager />}
      </main>

      {/* Fast PIN Switch Modal */}
      {showPinSwitchModal && (
        <AuthModal
          isPinOnly={true}
          onClose={() => setShowPinSwitchModal(false)}
        />
      )}

      {/* Global Toast Notifications */}
      <ToastContainer />
    </div>
  );
}
