import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export interface BasketItem {
  batchId: string;
  quantity: number;
}

interface BasketContextValue {
  items: BasketItem[];
  totalCount: number;
  addItem: (batchId: string, quantity: number, maxStock?: number) => void;
  setItemQuantity: (batchId: string, quantity: number) => void;
  removeItem: (batchId: string) => void;
  clearBasket: () => void;
}

const BASKET_KEY = 'rr_basket';

function readStoredBasket(): BasketItem[] {
  try {
    const raw = window.localStorage.getItem(BASKET_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is BasketItem =>
          x && typeof x.batchId === 'string' && typeof x.quantity === 'number' && x.quantity > 0
      )
      .map((x) => ({ batchId: x.batchId, quantity: Math.floor(x.quantity) }));
  } catch {
    return [];
  }
}

function writeStoredBasket(items: BasketItem[]): void {
  try {
    window.localStorage.setItem(BASKET_KEY, JSON.stringify(items));
  } catch {
    // Works in memory even when localStorage throws
  }
}

const BasketContext = createContext<BasketContextValue | null>(null);

export function BasketProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<BasketItem[]>(() => readStoredBasket());

  useEffect(() => {
    writeStoredBasket(items);
  }, [items]);

  const addItem = useCallback((batchId: string, quantity: number, maxStock?: number) => {
    const qty = Math.max(1, Math.floor(quantity));
    setItems((prev) => {
      const existing = prev.find((i) => i.batchId === batchId);
      if (existing) {
        const nextQty = maxStock ? Math.min(existing.quantity + qty, maxStock) : existing.quantity + qty;
        return prev.map((i) => (i.batchId === batchId ? { ...i, quantity: nextQty } : i));
      }
      const initialQty = maxStock ? Math.min(qty, maxStock) : qty;
      return [...prev, { batchId, quantity: initialQty }];
    });
  }, []);

  const setItemQuantity = useCallback((batchId: string, quantity: number) => {
    const qty = Math.floor(quantity);
    if (qty <= 0) {
      setItems((prev) => prev.filter((i) => i.batchId !== batchId));
      return;
    }
    setItems((prev) => prev.map((i) => (i.batchId === batchId ? { ...i, quantity: qty } : i)));
  }, []);

  const removeItem = useCallback((batchId: string) => {
    setItems((prev) => prev.filter((i) => i.batchId !== batchId));
  }, []);

  const clearBasket = useCallback(() => {
    setItems([]);
  }, []);

  const totalCount = items.reduce((sum, item) => sum + item.quantity, 0);

  return (
    <BasketContext.Provider
      value={{ items, totalCount, addItem, setItemQuantity, removeItem, clearBasket }}
    >
      {children}
    </BasketContext.Provider>
  );
}

export function useBasket(): BasketContextValue {
  const ctx = useContext(BasketContext);
  if (!ctx) throw new Error('useBasket must be used inside BasketProvider');
  return ctx;
}
