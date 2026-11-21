import React, { createContext, useContext, useEffect, useMemo, useReducer } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { toCents } from '../theme';

const STORAGE_KEY = 'osona.cart.v1';
const MAX_QTY = 50;

const CartContext = createContext(null);

// state.items: { [productId]: { product, quantity } }
function reducer(state, action) {
  switch (action.type) {
    case 'hydrate':
      return { items: action.items ?? {} };
    case 'setQuantity': {
      const { product, quantity } = action;
      const items = { ...state.items };
      const qty = Math.max(0, Math.min(MAX_QTY, quantity));
      if (qty === 0) delete items[product.id];
      else items[product.id] = { product, quantity: qty };
      return { items };
    }
    case 'remove': {
      const items = { ...state.items };
      action.ids.forEach((id) => delete items[id]);
      return { items };
    }
    case 'clear':
      return { items: {} };
    default:
      return state;
  }
}

export function CartProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, { items: {} });

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => raw && dispatch({ type: 'hydrate', items: JSON.parse(raw) }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state.items)).catch(() => {});
  }, [state.items]);

  const value = useMemo(() => {
    const lines = Object.values(state.items);
    return {
      lines,
      itemCount: lines.reduce((n, l) => n + l.quantity, 0),
      goodsCents: lines.reduce((sum, l) => sum + toCents(l.product.price) * l.quantity, 0),
      quantityOf: (id) => state.items[id]?.quantity ?? 0,
      setQuantity: (product, quantity) => dispatch({ type: 'setQuantity', product, quantity }),
      removeItems: (ids) => dispatch({ type: 'remove', ids }),
      clear: () => dispatch({ type: 'clear' }),
      // Shape expected by the API: prices are deliberately not sent.
      toOrderItems: () => lines.map((l) => ({ product_id: l.product.id, quantity: l.quantity })),
    };
  }, [state.items]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export const useCart = () => useContext(CartContext);
