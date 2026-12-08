import React, { useState, useEffect } from 'react';
import { useStore } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../api/apiClient';
import {
  Settings,
  Store,
  Save,
  Upload
} from 'lucide-react';

export default function SettingsView() {
  const { settings, fetchSettings, addToast } = useStore();
  const { isAdmin } = useAuth();

  const [formData, setFormData] = useState({
    store_name: '',
    tagline: '',
    address: '',
    phone: '',
    email: '',
    gstin: '',
    currency_symbol: '₹',
    invoice_prefix: 'APX',
    thermal_width: '80mm',
    logo_url: '',
  });

  const [saving, setSaving] = useState(false);
  const [logoFile, setLogoFile] = useState(null);
  const [logoPreview, setLogoPreview] = useState('');

  useEffect(() => {
    if (settings) {
      setFormData({
        store_name: settings.store_name || '',
        tagline: settings.tagline || '',
        address: settings.address || '',
        phone: settings.phone || '',
        email: settings.email || '',
        gstin: settings.gstin || '',
        currency_symbol: settings.currency_symbol || '₹',
        invoice_prefix: settings.invoice_prefix || 'APX',
        thermal_width: settings.thermal_width || '80mm',
        logo_url: settings.logo_url || '',
      });
      setLogoPreview(settings.logo_url || '');
    }
  }, [settings]);

  const handleLogoChange = (e) => {
    const file = e.target.files[0];
    if (file) {
      setLogoFile(file);
      setLogoPreview(URL.createObjectURL(file));
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      // Use FormData when uploading a logo, otherwise JSON
      let response;
      if (logoFile) {
        const data = new FormData();
        Object.keys(formData).forEach((key) => data.append(key, formData[key]));
        if (logoFile) data.append('logo', logoFile);
        response = await apiRequest('/settings', { method: 'PUT', body: data });
      } else {
        response = await apiRequest('/settings', {
          method: 'PUT',
          body: JSON.stringify(formData),
        });
      }
      addToast('Store settings saved successfully!');
      setLogoFile(null);
      fetchSettings();
    } catch (error) {
      addToast(error.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 lg:p-6 space-y-6 max-w-[1200px] mx-auto overflow-y-auto">
      {/* Header */}
      <div>
        <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-2">
          <Settings className="w-7 h-7 text-emerald-400" />
          Store Profile Settings
        </h2>
        <p className="text-xs text-slate-400">
          Configure shop invoice branding and thermal printer format
        </p>
      </div>

      <form onSubmit={handleSaveSettings} className="space-y-6">
        {/* Store Profile Information */}
        <div className="p-6 bg-slate-900/80 backdrop-blur-md rounded-3xl border border-slate-800 space-y-4 shadow-xl">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-800">
            <Store className="w-5 h-5 text-emerald-400" />
            <h3 className="font-bold text-base text-white">Store Identity & Invoice Header</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">Store / Business Name *</label>
              <input
                type="text"
                required
                value={formData.store_name}
                onChange={(e) => setFormData({ ...formData, store_name: e.target.value })}
                placeholder="e.g. Apex SuperStore"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">Tagline / Subtitle</label>
              <input
                type="text"
                value={formData.tagline}
                onChange={(e) => setFormData({ ...formData, tagline: e.target.value })}
                placeholder="e.g. Quality Products & Quick Service"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">Store Phone / Mobile</label>
              <input
                type="text"
                value={formData.phone}
                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                placeholder="+91 98765 43210"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">Store Email</label>
              <input
                type="email"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                placeholder="store@example.com"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">Store GSTIN / Tax ID</label>
              <input
                type="text"
                value={formData.gstin}
                onChange={(e) => setFormData({ ...formData, gstin: e.target.value })}
                placeholder="27AABCU9603R1ZM"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500 font-mono"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">Invoice Number Prefix</label>
              <input
                type="text"
                value={formData.invoice_prefix}
                onChange={(e) => setFormData({ ...formData, invoice_prefix: e.target.value })}
                placeholder="APX"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500 font-mono"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-300 block mb-1">Shop Full Address</label>
              <input
                type="text"
                value={formData.address}
                onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                placeholder="Shop 42, Downtown Commercial Complex, Main Road"
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            {/* Store Logo Upload */}
            <div className="sm:col-span-2">
              <label className="text-xs font-bold text-slate-300 block mb-1">
                Store Logo / Brand Image (shown on invoices & navbar)
              </label>
              <div className="flex items-center gap-4">
                {logoPreview && (
                  <div className="relative w-20 h-20 rounded-2xl bg-slate-800 border border-slate-700 overflow-hidden shrink-0">
                    <img src={logoPreview} alt="Logo preview" className="w-full h-full object-contain" />
                  </div>
                )}
                <label className="flex-1 flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-700 hover:border-emerald-500/60 rounded-2xl cursor-pointer bg-slate-800/40 hover:bg-slate-800 transition-colors">
                  <Upload className="w-6 h-6 text-slate-400 mb-1" />
                  <span className="text-xs text-slate-300 font-medium">
                    {logoFile ? logoFile.name : 'Click to select/store logo image'}
                  </span>
                  <span className="text-[10px] text-slate-500">PNG, JPG, WebP up to 10MB</span>
                  <input type="file" accept="image/*" onChange={handleLogoChange} className="hidden" />
                </label>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">Currency Symbol</label>
              <select
                value={formData.currency_symbol}
                onChange={(e) => setFormData({ ...formData, currency_symbol: e.target.value })}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="₹">₹ (Indian Rupee INR)</option>
                <option value="$">$ (US Dollar USD)</option>
                <option value="€">€ (Euro EUR)</option>
                <option value="£">£ (British Pound GBP)</option>
                <option value="AED">AED (UAE Dirham)</option>
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-300 block mb-1">Thermal Receipt Width</label>
              <select
                value={formData.thermal_width}
                onChange={(e) => setFormData({ ...formData, thermal_width: e.target.value })}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-sm text-white focus:outline-none focus:border-emerald-500"
              >
                <option value="80mm">80mm (3 Inch Standard POS Roll)</option>
                <option value="58mm">58mm (2 Inch Compact Roll)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Save Settings Form Submit */}
        {isAdmin && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-8 py-3.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-extrabold text-sm rounded-2xl shadow-xl shadow-emerald-500/25 transition-all"
            >
              <Save className="w-4 h-4 stroke-[3]" />
              {saving ? 'Saving...' : 'Save All Settings'}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
