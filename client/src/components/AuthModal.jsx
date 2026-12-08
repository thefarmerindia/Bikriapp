import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useStore } from '../context/StoreContext';
import { Lock, User, KeyRound, ShieldCheck, Sparkles, Store } from 'lucide-react';

export default function AuthModal({ isPinOnly = false, onClose }) {
  const { loginWithPassword, loginWithPin } = useAuth();
  const { addToast } = useStore();

  const [mode, setMode] = useState(isPinOnly ? 'pin' : 'password'); // 'password' | 'pin'
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      await loginWithPassword(username, password);
      addToast(`Welcome back, ${username}!`);
      if (onClose) onClose();
    } catch (error) {
      addToast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handlePinSubmit = async (e) => {
    if (e) e.preventDefault();
    if (pin.length < 4) {
      addToast('Please enter a 4-digit PIN', 'error');
      return;
    }
    setLoading(true);
    try {
      await loginWithPin(pin);
      addToast('PIN login successful!');
      if (onClose) onClose();
    } catch (error) {
      addToast(error.message, 'error');
      setPin('');
    } finally {
      setLoading(false);
    }
  };

  const appendPinDigit = (digit) => {
    if (pin.length < 4) {
      const nextPin = pin + digit;
      setPin(nextPin);
      if (nextPin.length === 4) {
        // Auto-submit when 4 digits entered
        setTimeout(() => {
          loginWithPin(nextPin)
            .then(() => {
              addToast('PIN login successful!');
              if (onClose) onClose();
            })
            .catch((err) => {
              addToast(err.message, 'error');
              setPin('');
            });
        }, 150);
      }
    }
  };

  const clearPin = () => setPin('');
  const backspacePin = () => setPin((prev) => prev.slice(0, -1));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md">
      <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden p-6 sm:p-8 animate-fade-in">
        {/* Header */}
        <div className="text-center mb-6">
          <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-gradient-to-tr from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/25">
            <Store className="w-7 h-7 text-white" />
          </div>
          <h2 className="text-2xl font-extrabold text-white tracking-tight">RetailMaster POS</h2>
          <p className="text-sm text-slate-400 mt-1">Sign in to start your billing session</p>
        </div>

        {/* Tab switch */}
        {!isPinOnly && (
          <div className="grid grid-cols-2 gap-1 p-1 bg-slate-800/80 rounded-2xl mb-6">
            <button
              type="button"
              onClick={() => setMode('password')}
              className={`py-2 text-xs sm:text-sm font-semibold rounded-xl transition-all ${
                mode === 'password' ? 'bg-emerald-500 text-slate-950 shadow-md font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Password Login
            </button>
            <button
              type="button"
              onClick={() => setMode('pin')}
              className={`py-2 text-xs sm:text-sm font-semibold rounded-xl transition-all ${
                mode === 'pin' ? 'bg-emerald-500 text-slate-950 shadow-md font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              Fast 4-Digit PIN
            </button>
          </div>
        )}

        {mode === 'password' ? (
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                Username
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin or cashier"
                  className="w-full bg-slate-800/80 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-slate-800/80 border border-slate-700 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 px-4 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-bold rounded-xl shadow-lg shadow-emerald-500/25 transition-all transform active:scale-98 mt-2"
            >
              {loading ? 'Authenticating...' : 'Sign In to POS'}
            </button>

            {/* Quick pre-set credentials chips */}
            <div className="pt-3 border-t border-slate-800/80">
              <p className="text-[11px] text-slate-400 mb-2 text-center">Quick Login Presets:</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setUsername('admin');
                    setPassword('admin123');
                  }}
                  className="flex-1 py-1.5 px-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs text-slate-300 flex items-center justify-center gap-1.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Admin (admin123)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUsername('cashier');
                    setPassword('cashier123');
                  }}
                  className="flex-1 py-1.5 px-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg text-xs text-slate-300 flex items-center justify-center gap-1.5"
                >
                  <User className="w-3.5 h-3.5 text-sky-400" /> Cashier (cashier123)
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div>
            {/* PIN Dots Display */}
            <div className="flex justify-center items-center gap-4 my-4 py-3 bg-slate-800/60 rounded-2xl border border-slate-700/60">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className={`w-4 h-4 rounded-full transition-all duration-200 ${
                    pin.length > idx ? 'bg-emerald-400 scale-125 shadow-md shadow-emerald-400/50' : 'bg-slate-700'
                  }`}
                />
              ))}
            </div>

            {/* Numpad */}
            <div className="grid grid-cols-3 gap-2.5 max-w-[280px] mx-auto">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].map((btn) => {
                const isClear = btn === 'C';
                const isBackspace = btn === '⌫';
                return (
                  <button
                    key={btn}
                    type="button"
                    onClick={() => {
                      if (isClear) clearPin();
                      else if (isBackspace) backspacePin();
                      else appendPinDigit(btn);
                    }}
                    className={`h-12 rounded-2xl text-lg font-bold transition-all active:scale-90 ${
                      isClear
                        ? 'bg-rose-500/20 text-rose-300 hover:bg-rose-500/30'
                        : isBackspace
                        ? 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                        : 'bg-slate-800/90 text-white hover:bg-slate-700 border border-slate-700/50'
                    }`}
                  >
                    {btn}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 pt-3 border-t border-slate-800 text-center">
              <p className="text-[11px] text-slate-400">
                Default Admin PIN: <span className="text-emerald-400 font-mono font-bold">1234</span> | Cashier PIN:{' '}
                <span className="text-sky-400 font-mono font-bold">0000</span>
              </p>
            </div>
          </div>
        )}

        {isPinOnly && (
          <button
            onClick={onClose}
            className="w-full mt-4 py-2 text-xs font-semibold text-slate-400 hover:text-white"
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
