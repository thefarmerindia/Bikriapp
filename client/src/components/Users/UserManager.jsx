import React, { useState, useEffect } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useStore } from '../../context/StoreContext';
import { apiRequest } from '../../api/apiClient';
import {
  Users,
  UserPlus,
  ShieldCheck,
  User,
  KeyRound,
  Edit2,
  Trash2,
  CheckCircle2,
  XCircle,
  X,
  Lock
} from 'lucide-react';

export default function UserManager() {
  const { user: currentUser } = useAuth();
  const { addToast } = useStore();

  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [editingUser, setEditingUser] = useState(null);

  const [formData, setFormData] = useState({
    username: '',
    password: '',
    full_name: '',
    role: 'cashier',
    pin: '0000',
    active: 1,
  });

  const loadUsers = async () => {
    try {
      setLoading(true);
      const data = await apiRequest('/auth/users');
      setUsers(data.users || []);
    } catch (error) {
      addToast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  const handleOpenAdd = () => {
    setEditingUser(null);
    setFormData({
      username: '',
      password: '',
      full_name: '',
      role: 'cashier',
      pin: `${Math.floor(1000 + Math.random() * 9000)}`,
      active: 1,
    });
    setShowModal(true);
  };

  const handleOpenEdit = (u) => {
    setEditingUser(u);
    setFormData({
      username: u.username,
      password: '',
      full_name: u.full_name,
      role: u.role,
      pin: u.pin,
      active: u.active,
    });
    setShowModal(true);
  };

  const handleSaveUser = async (e) => {
    e.preventDefault();
    try {
      if (editingUser) {
        await apiRequest(`/auth/users/${editingUser.id}`, {
          method: 'PUT',
          body: JSON.stringify(formData),
        });
        addToast(`User ${formData.full_name} updated!`);
      } else {
        await apiRequest('/auth/users', {
          method: 'POST',
          body: JSON.stringify(formData),
        });
        addToast(`User ${formData.full_name} created successfully!`);
      }

      setShowModal(false);
      loadUsers();
    } catch (error) {
      addToast(error.message, 'error');
    }
  };

  const handleDeleteUser = async (id, name) => {
    if (window.confirm(`Delete user account "${name}"?`)) {
      try {
        await apiRequest(`/auth/users/${id}`, { method: 'DELETE' });
        addToast(`User ${name} deleted.`);
        loadUsers();
      } catch (error) {
        addToast(error.message, 'error');
      }
    }
  };

  return (
    <div className="p-4 lg:p-6 space-y-6 max-w-[1200px] mx-auto overflow-y-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-2">
            <Users className="w-7 h-7 text-emerald-400" />
            Staff & Role Management
          </h2>
          <p className="text-xs text-slate-400">
            Define who can use this POS, assign roles (Admin, Manager, Cashier), and set fast login PINs
          </p>
        </div>

        <button
          onClick={handleOpenAdd}
          className="flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-slate-950 font-bold text-xs sm:text-sm rounded-xl shadow-lg shadow-emerald-500/20 transition-all"
        >
          <UserPlus className="w-4 h-4 stroke-[3]" /> Add New Staff Member
        </button>
      </div>

      {/* Users Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {users.map((u) => {
          const isMe = u.id === currentUser?.id;
          const isAdmin = u.role === 'admin';
          const isManager = u.role === 'manager';

          return (
            <div
              key={u.id}
              className={`p-5 rounded-3xl bg-slate-900/80 border transition-all relative ${
                isMe ? 'border-emerald-500/50 shadow-lg shadow-emerald-500/5' : 'border-slate-800'
              }`}
            >
              <div className="flex items-start justify-between mb-4">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-12 h-12 rounded-2xl flex items-center justify-center font-bold text-lg ${
                      isAdmin
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : isManager
                        ? 'bg-sky-500/20 text-sky-400'
                        : 'bg-indigo-500/20 text-indigo-400'
                    }`}
                  >
                    {u.full_name?.charAt(0) || 'U'}
                  </div>
                  <div>
                    <h3 className="font-bold text-white text-base flex items-center gap-1.5">
                      {u.full_name}
                      {isMe && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400">
                          YOU
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-slate-400 font-mono">@{u.username}</p>
                  </div>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider ${
                    isAdmin
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                      : isManager
                      ? 'bg-sky-500/20 text-sky-400 border border-sky-500/30'
                      : 'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}
                >
                  {u.role}
                </span>
              </div>

              <div className="space-y-2 py-3 border-y border-slate-800 text-xs text-slate-300">
                <div className="flex justify-between items-center">
                  <span className="text-slate-400 flex items-center gap-1">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-400" /> Fast Login PIN:
                  </span>
                  <span className="font-mono font-bold text-emerald-400 bg-slate-800 px-2 py-0.5 rounded">
                    {u.pin}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-400">Account Status:</span>
                  <span className={`font-semibold ${u.active ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {u.active ? 'Active' : 'Disabled'}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-4">
                <button
                  onClick={() => handleOpenEdit(u)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
                >
                  <Edit2 className="w-3.5 h-3.5 text-sky-400" /> Edit
                </button>
                {!isMe && (
                  <button
                    onClick={() => handleDeleteUser(u.id, u.full_name)}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-xs font-semibold text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Add / Edit User Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-md">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl p-6">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-extrabold text-base text-white">
                {editingUser ? 'Edit User Account' : 'Create New User Account'}
              </h3>
              <button onClick={() => setShowModal(false)} className="p-1 text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={formData.full_name}
                  onChange={(e) => setFormData({ ...formData, full_name: e.target.value })}
                  placeholder="e.g. Rahul Sharma"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Username *</label>
                <input
                  type="text"
                  required
                  disabled={!!editingUser}
                  value={formData.username}
                  onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                  placeholder="e.g. rahul_pos"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white disabled:opacity-60"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">
                  {editingUser ? 'New Password (leave blank to keep current)' : 'Password *'}
                </label>
                <input
                  type="password"
                  required={!editingUser}
                  value={formData.password}
                  onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                  placeholder="••••••••"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">Role / Permissions</label>
                <select
                  value={formData.role}
                  onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white"
                >
                  <option value="cashier">Cashier (POS Billing, Invoices, Stock View)</option>
                  <option value="manager">Manager (Inventory, Sales, Expenses, Reports)</option>
                  <option value="admin">Admin (Full System Access, Users, B2 Settings)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">
                  4-Digit Quick PIN (For Fast Counter Switch) *
                </label>
                <input
                  type="text"
                  maxLength={4}
                  required
                  value={formData.pin}
                  onChange={(e) => setFormData({ ...formData, pin: e.target.value })}
                  placeholder="1234"
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3.5 py-2 text-base font-bold text-emerald-400 font-mono tracking-widest text-center"
                />
              </div>

              {editingUser && (
                <div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!!formData.active}
                      onChange={(e) => setFormData({ ...formData, active: e.target.checked ? 1 : 0 })}
                      className="w-4 h-4 text-emerald-500 rounded"
                    />
                    <span className="text-xs font-bold text-slate-300">Account Active</span>
                  </label>
                </div>
              )}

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
                  Save User
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
