import React, { useState, useEffect, useRef } from 'react';
import { useStore } from '../../context/StoreContext';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../api/apiClient';
import {
  Search,
  Barcode,
  Plus,
  Minus,
  Trash2,
  Percent,
  CheckCircle2,
  Package,
  Layers,
  Sparkles,
  ShoppingBag,
  Zap,
  Tag
} from 'lucide-react';
import CheckoutModal from './CheckoutModal';
import ReceiptModal from '../Invoice/ReceiptModal';

export default function POSTerminal() {
  const { user } = useAuth();
  const {
    cart,
    addToCart,
    updateCartQty,
    updateCartItemPrice,
    removeFromCart,
    clearCart,
    discountPercent,
    setDiscountPercent,
    subtotalGross,
    discountAmount,
    subtotalNet,
    gstTotal,
    grandTotal,
    settings,
    addToast,
    refreshKey
  } = useStore();

  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState(['All']);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [searchTerm, setSearchTerm] = useState('');
  const [loading, setLoading] = useState(true);

  const [showCheckoutModal, setShowCheckoutModal] = useState(false);
  const [completedOrder, setCompletedOrder] = useState(null);
  const [completedItems, setCompletedItems] = useState([]);

  const searchInputRef = useRef(null);

  // Load products and categories
  const loadCatalog = async () => {
    try {
      setLoading(true);
      const [prodData, catData] = await Promise.all([
        apiRequest('/products'),
        apiRequest('/products/categories/list')
      ]);

      setProducts(prodData.products || []);
      setCategories(['All', ...(catData.categories || [])]);
    } catch (error) {
      addToast(error.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCatalog();
  }, [refreshKey]);

  // Keyboard shortcut listener (F8 for Checkout, Esc to close, Barcode scanning)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F8' && cart.length > 0 && !showCheckoutModal && !completedOrder) {
        e.preventDefault();
        setShowCheckoutModal(true);
      }
      if (e.key === 'F2') {
        e.preventDefault();
        if (searchInputRef.current) searchInputRef.current.focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cart.length, showCheckoutModal, completedOrder]);

  // Barcode / SKU fast enter scanner
  const handleSearchKeyDown = async (e) => {
    if (e.key === 'Enter' && searchTerm.trim().length > 0) {
      e.preventDefault();
      try {
        const lookup = await apiRequest(`/products/lookup/${encodeURIComponent(searchTerm.trim())}`);
        if (lookup && lookup.product) {
          if (lookup.product.stock_qty <= 0) {
            addToast(`"${lookup.product.name}" is OUT OF STOCK!`, 'error');
          } else {
            addToCart(lookup.product, 1);
            addToast(`Scanned: ${lookup.product.name}`);
            setSearchTerm('');
          }
        }
      } catch (err) {
        // If not exact match, let standard filter remain
      }
    }
  };

  const filteredProducts = products.filter((p) => {
    const matchCat = selectedCategory === 'All' || p.category === selectedCategory;
    const matchSearch =
      p.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      p.sku.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (p.barcode && p.barcode.toLowerCase().includes(searchTerm.toLowerCase()));
    return matchCat && matchSearch;
  });

  const handleOrderSuccess = (order, items) => {
    setShowCheckoutModal(false);
    setCompletedOrder(order);
    setCompletedItems(items);
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row h-[calc(100vh-65px)] overflow-hidden bg-slate-950">
      {/* Left: Product Catalog Grid & Fast Search */}
      <div className="flex-1 flex flex-col min-w-0 border-r border-slate-800/80">
        {/* Search & Category Header */}
        <div className="p-4 bg-slate-900/60 backdrop-blur-md border-b border-slate-800 space-y-3">
          <div className="flex items-center gap-3">
            <div className="relative flex-1">
              <Search className="w-5 h-5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                placeholder="Search products by Name, SKU, or Scan Barcode (F2 to focus)..."
                className="w-full bg-slate-800/90 border border-slate-700/80 rounded-2xl pl-11 pr-10 py-2.5 text-sm text-white placeholder-slate-400 focus:outline-none focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 transition-all shadow-inner"
              />
              <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1 text-slate-400 text-xs">
                <Barcode className="w-4 h-4 text-emerald-400" />
              </div>
            </div>
          </div>

          {/* Category Chips */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            {categories.map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-all duration-200 ${
                  selectedCategory === cat
                    ? 'bg-emerald-500 text-slate-950 font-bold shadow-md shadow-emerald-500/20'
                    : 'bg-slate-800/80 text-slate-300 hover:text-white hover:bg-slate-700/80 border border-slate-700/50'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Product Cards Grid */}
        <div className="flex-1 p-4 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center h-64 text-slate-400 text-sm">
              Loading product catalog...
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-64 text-slate-500">
              <Package className="w-12 h-12 mb-2 stroke-1" />
              <p className="text-sm font-medium">No products found</p>
              <p className="text-xs text-slate-600 mt-1">Try changing category or search keyword</p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-3.5">
              {filteredProducts.map((p) => {
                const isOutOfStock = p.stock_qty <= 0;
                const isLowStock = p.stock_qty > 0 && p.stock_qty <= p.min_stock_alert;

                return (
                  <div
                    key={p.id}
                    onClick={() => {
                      if (!isOutOfStock) addToCart(p, 1);
                    }}
                    className={`group relative flex flex-col justify-between p-3 rounded-2xl bg-slate-900/80 border transition-all duration-200 select-none ${
                      isOutOfStock
                        ? 'opacity-60 cursor-not-allowed border-rose-900/30'
                        : 'cursor-pointer hover:border-emerald-500/60 hover:shadow-xl hover:shadow-emerald-500/5 hover:-translate-y-0.5 border-slate-800'
                    }`}
                  >
                    {/* Image & Badges */}
                    <div className="relative w-full aspect-square bg-slate-800/80 rounded-xl overflow-hidden mb-2.5 flex items-center justify-center">
                      {p.image_url ? (
                        <img
                          src={p.image_url}
                          alt={p.name}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          onError={(e) => {
                            e.target.style.display = 'none';
                          }}
                        />
                      ) : (
                        <Package className="w-10 h-10 text-slate-600 stroke-1" />
                      )}

                      {/* Stock badge */}
                      <span
                        className={`absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold backdrop-blur-md shadow-sm ${
                          isOutOfStock
                            ? 'bg-rose-500/90 text-white'
                            : isLowStock
                            ? 'bg-amber-500/90 text-slate-950'
                            : 'bg-slate-900/80 text-emerald-400 border border-slate-700'
                        }`}
                      >
                        {isOutOfStock ? '0 in Stock' : `${p.stock_qty} left`}
                      </span>

                      {/* GST Tag */}
                      {p.gst_rate > 0 && (
                        <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-slate-900/80 text-slate-300 border border-slate-700">
                          GST {p.gst_rate}%
                        </span>
                      )}
                    </div>

                    {/* Metadata */}
                    <div>
                      <p className="text-[10px] font-mono text-slate-400 truncate">{p.sku}</p>
                      <h4 className="text-xs sm:text-sm font-bold text-white line-clamp-2 leading-snug group-hover:text-emerald-400 transition-colors">
                        {p.name}
                      </h4>
                    </div>

                    {/* Price & Quick Add */}
                    <div className="flex items-center justify-between mt-2 pt-2 border-t border-slate-800/80">
                      <div>
                        <p className="text-sm sm:text-base font-extrabold text-emerald-400">
                          {settings.currency_symbol}{Number(p.selling_price).toFixed(2)}
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={isOutOfStock}
                        className={`w-7 h-7 rounded-lg flex items-center justify-center transition-all ${
                          isOutOfStock
                            ? 'bg-slate-800 text-slate-600'
                            : 'bg-emerald-500/20 hover:bg-emerald-500 text-emerald-400 hover:text-slate-950 font-bold'
                        }`}
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right: POS Live Cart & Summary */}
      <div className="w-full lg:w-[420px] 2xl:w-[460px] bg-slate-900/90 backdrop-blur-xl flex flex-col h-full border-t lg:border-t-0 border-slate-800 shadow-2xl">
        {/* Cart Header */}
        <div className="p-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-base text-white">Current Cart</h3>
              <p className="text-xs text-slate-400">{cart.length} unique item(s)</p>
            </div>
          </div>

          {cart.length > 0 && (
            <button
              onClick={clearCart}
              className="text-xs font-semibold text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 px-2.5 py-1.5 rounded-lg transition-colors flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" /> Clear Cart
            </button>
          )}
        </div>

        {/* Cart Items List */}
        <div className="flex-1 p-3 overflow-y-auto space-y-2">
          {cart.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-slate-500 py-12">
              <ShoppingBag className="w-16 h-16 stroke-1 text-slate-700 mb-3" />
              <p className="font-semibold text-sm text-slate-400">Your cart is empty</p>
              <p className="text-xs text-slate-600 mt-1 text-center max-w-[220px]">
                Click on products or scan barcode to add items to billing cart
              </p>
            </div>
          ) : (
            cart.map((item) => (
              <div
                key={item.product_id}
                className="p-3 bg-slate-800/70 border border-slate-700/60 rounded-2xl flex flex-col gap-2 hover:border-slate-600 transition-all"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <h5 className="text-xs sm:text-sm font-bold text-white truncate">{item.name}</h5>
                    <p className="text-[10px] text-slate-400 font-mono">SKU: {item.sku} | GST {item.gst_rate}%</p>
                  </div>
                  <button
                    onClick={() => removeFromCart(item.product_id)}
                    className="p-1 text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-700/40">
                  {/* Quantity Stepper */}
                  <div className="flex items-center bg-slate-900 rounded-xl border border-slate-700 p-0.5">
                    <button
                      onClick={() => updateCartQty(item.product_id, item.quantity - 1)}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-300 hover:bg-slate-800 hover:text-white"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min="1"
                      max={item.max_stock}
                      value={item.quantity}
                      onChange={(e) => updateCartQty(item.product_id, parseInt(e.target.value) || 1)}
                      className="w-10 bg-transparent text-center text-xs font-bold text-white focus:outline-none"
                    />
                    <button
                      onClick={() => updateCartQty(item.product_id, item.quantity + 1)}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-300 hover:bg-slate-800 hover:text-white"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Unit Sold Price Editor (Final price sold) */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-slate-400">@</span>
                    <input
                      type="number"
                      step="any"
                      value={item.final_unit_price}
                      onChange={(e) => updateCartItemPrice(item.product_id, e.target.value)}
                      title="Adjust unit sold price if giving special deal"
                      className="w-16 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-xs font-bold text-emerald-400 text-right focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  {/* Line Total */}
                  <div className="text-right">
                    <p className="text-xs sm:text-sm font-extrabold text-white">
                      {settings.currency_symbol}{(item.final_unit_price * item.quantity).toFixed(2)}
                    </p>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Financial Summary & Actions */}
        <div className="p-4 bg-slate-950/80 border-t border-slate-800 space-y-3">
          {/* Discount Selector */}
          <div className="flex items-center justify-between gap-2 p-2 bg-slate-900 rounded-xl border border-slate-800">
            <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
              <Percent className="w-3.5 h-3.5 text-emerald-400" /> Bill Discount:
            </span>
            <div className="flex items-center gap-1">
              {[0, 5, 10, 15].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setDiscountPercent(pct)}
                  className={`px-2 py-0.5 rounded-lg text-xs font-bold transition-all ${
                    discountPercent === pct
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {pct}%
                </button>
              ))}
              <input
                type="number"
                min="0"
                max="100"
                value={discountPercent}
                onChange={(e) => setDiscountPercent(Math.min(100, Math.max(0, parseFloat(e.target.value) || 0)))}
                className="w-12 bg-slate-800 border border-slate-700 rounded-lg px-1.5 py-0.5 text-xs text-center text-emerald-400 font-bold focus:outline-none"
              />
            </div>
          </div>

          {/* Breakdown Lines */}
          <div className="space-y-1 text-xs text-slate-400 font-medium">
            <div className="flex justify-between">
              <span>Items Total (Gross):</span>
              <span className="text-slate-200">{settings.currency_symbol}{subtotalGross.toFixed(2)}</span>
            </div>
            {discountAmount > 0 && (
              <div className="flex justify-between text-emerald-400">
                <span>Discount Applied:</span>
                <span>-{settings.currency_symbol}{discountAmount.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Incl. GST Breakdown:</span>
              <span className="text-slate-300">{settings.currency_symbol}{gstTotal.toFixed(2)}</span>
            </div>
          </div>

          {/* Grand Total Bar */}
          <div className="p-3.5 bg-gradient-to-r from-emerald-950/60 to-slate-900 border border-emerald-500/30 rounded-2xl flex items-center justify-between">
            <div>
              <p className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">Net Payable</p>
              <h2 className="text-2xl font-black text-white">
                {settings.currency_symbol}{grandTotal.toFixed(2)}
              </h2>
            </div>
            <div className="text-right text-[11px] text-slate-400">
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 font-semibold border border-emerald-500/20">
                GST Ready
              </span>
            </div>
          </div>

          {/* Checkout Trigger Button */}
          <button
            type="button"
            disabled={cart.length === 0}
            onClick={() => setShowCheckoutModal(true)}
            className={`w-full py-3.5 px-4 rounded-2xl font-black text-base flex items-center justify-center gap-2 transition-all shadow-xl ${
              cart.length === 0
                ? 'bg-slate-800 text-slate-600 cursor-not-allowed'
                : 'bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600 hover:from-emerald-400 hover:to-teal-400 text-slate-950 shadow-emerald-500/25 active:scale-98'
            }`}
          >
            <Zap className="w-5 h-5 fill-slate-950" />
            <span>Pay & Print Invoice (F8)</span>
          </button>
        </div>
      </div>

      {/* Checkout Modal */}
      {showCheckoutModal && (
        <CheckoutModal
          onOrderCompleted={handleOrderSuccess}
          onClose={() => setShowCheckoutModal(false)}
        />
      )}

      {/* Generated Receipt / Tax Invoice Modal */}
      {completedOrder && (
        <ReceiptModal
          order={completedOrder}
          items={completedItems}
          onClose={() => {
            setCompletedOrder(null);
            setCompletedItems([]);
          }}
        />
      )}
    </div>
  );
}
