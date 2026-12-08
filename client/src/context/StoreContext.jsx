import React, { createContext, useContext, useState, useEffect } from 'react';
import { apiRequest } from '../api/apiClient';

const StoreContext = createContext(null);

export function StoreProvider({ children }) {
  const [settings, setSettings] = useState({
    store_name: 'Apex SuperStore',
    currency_symbol: '₹',
    tagline: 'Your Trusted Daily Mart',
    address: '123 Market Street',
    phone: '+91 98765 43210',
    email: 'store@example.com',
    gstin: '27AABCU9603R1ZM',
    invoice_prefix: 'APX',
    thermal_width: '80mm',
  });

  const [cart, setCart] = useState([]);
  const [discountPercent, setDiscountPercent] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [refreshKey, setRefreshKey] = useState(0);

  // Load store settings
  const fetchSettings = async () => {
    try {
      const data = await apiRequest('/settings');
      if (data && data.settings) {
        setSettings(data.settings);
      }
    } catch (error) {
      console.warn('Could not load settings:', error.message);
    }
  };

  useEffect(() => {
    fetchSettings();
  }, [refreshKey]);

  // Toast notifier
  const addToast = (message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  };

  const removeToast = (id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // Cart operations
  const addToCart = (product, quantity = 1) => {
    setCart((prevCart) => {
      const existingIndex = prevCart.findIndex((item) => item.product_id === product.id);
      if (existingIndex > -1) {
        const updated = [...prevCart];
        const newQty = updated[existingIndex].quantity + quantity;
        if (newQty > product.stock_qty) {
          addToast(`Maximum available stock is ${product.stock_qty}`, 'error');
          return prevCart;
        }
        updated[existingIndex].quantity = newQty;
        return updated;
      } else {
        if (quantity > product.stock_qty) {
          addToast(`Only ${product.stock_qty} in stock`, 'error');
          return prevCart;
        }
        return [
          ...prevCart,
          {
            product_id: product.id,
            name: product.name,
            sku: product.sku,
            unit_selling_price: product.selling_price,
            final_unit_price: product.selling_price,
            gst_rate: product.gst_rate || 0,
            quantity: quantity,
            max_stock: product.stock_qty,
            image_url: product.image_url,
          },
        ];
      }
    });
  };

  const updateCartQty = (productId, newQty) => {
    if (newQty <= 0) {
      removeFromCart(productId);
      return;
    }
    setCart((prevCart) =>
      prevCart.map((item) => {
        if (item.product_id === productId) {
          if (newQty > item.max_stock) {
            addToast(`Max available stock is ${item.max_stock}`, 'error');
            return item;
          }
          return { ...item, quantity: newQty };
        }
        return item;
      })
    );
  };

  const updateCartItemPrice = (productId, newPrice) => {
    setCart((prevCart) =>
      prevCart.map((item) => {
        if (item.product_id === productId) {
          return { ...item, final_unit_price: Math.max(0, parseFloat(newPrice) || 0) };
        }
        return item;
      })
    );
  };

  const removeFromCart = (productId) => {
    setCart((prevCart) => prevCart.filter((item) => item.product_id !== productId));
  };

  const clearCart = () => {
    setCart([]);
    setDiscountPercent(0);
  };

  // Cart financial computations (Inclusive GST model)
  const subtotalGross = cart.reduce((sum, item) => sum + (item.final_unit_price * item.quantity), 0);
  const discountAmount = (subtotalGross * discountPercent) / 100;
  const grandTotal = Math.max(0, subtotalGross - discountAmount);

  // Calculate GST portion
  const gstTotal = cart.reduce((sum, item) => {
    const lineTotal = (item.final_unit_price * item.quantity) * (1 - discountPercent / 100);
    const lineBase = lineTotal / (1 + (item.gst_rate / 100));
    return sum + (lineTotal - lineBase);
  }, 0);

  const subtotalNet = grandTotal - gstTotal;

  const triggerRefresh = () => setRefreshKey((k) => k + 1);

  return (
    <StoreContext.Provider
      value={{
        settings,
        fetchSettings,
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
        toasts,
        addToast,
        removeToast,
        triggerRefresh,
        refreshKey,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const context = useContext(StoreContext);
  if (!context) throw new Error('useStore must be used within a StoreProvider');
  return context;
}
