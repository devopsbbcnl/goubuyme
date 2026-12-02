'use client';

// WebMCP: exposes a small set of structured tools to in-browser AI agents via
// document.modelContext (experimental; Chrome flag #enable-webmcp-testing).
// It is a thin layer over the existing API proxy: the backend stays the source
// of truth and re-prices every cart line, so nothing here trusts agent input.
// Deliberately NOT exposed: placing orders and payment. A customer does that
// themselves on /checkout.

import { useEffect, useRef } from 'react';
import api from '@/services/api';
import { useCart } from '@/context/CartContext';
import { useStateFilter } from '@/context/StateContext';

type Json = Record<string, unknown>;

interface ModelContext {
  registerTool: (tool: unknown, options?: { signal?: AbortSignal }) => unknown;
}

const ok = (data: unknown) => ({ success: true, ...(data as Json) });
const fail = (error: string) => ({ success: false, error });

function errMessage(e: unknown, fallback: string): string {
  const m = (e as { response?: { data?: { message?: string } } })?.response?.data?.message;
  return m || fallback;
}

export default function GoBuyMeWebMCP() {
  const { addItem, carts } = useCart();
  const { selectedState } = useStateFilter();

  // Tools are registered once; they read the latest values through refs.
  const addItemRef = useRef(addItem);
  const cartsRef = useRef(carts);
  const stateRef = useRef(selectedState);
  useEffect(() => { addItemRef.current = addItem; }, [addItem]);
  useEffect(() => { cartsRef.current = carts; }, [carts]);
  useEffect(() => { stateRef.current = selectedState; }, [selectedState]);

  useEffect(() => {
    const modelContext = (document as unknown as { modelContext?: ModelContext }).modelContext;
    if (!modelContext?.registerTool) return; // browser without WebMCP: do nothing

    const controller = new AbortController();
    const opts = { signal: controller.signal };
    const reg = (tool: unknown) => {
      try { void modelContext.registerTool(tool, opts); } catch (e) { console.warn('[WebMCP] register failed', e); }
    };

    reg({
      name: 'search_vendors',
      description:
        'Search GoBuyMe vendors (restaurants, groceries, pharmacies) by name or what they sell. ' +
        'Defaults to the customer\'s selected state. Returns vendor ids to use with get_vendor_menu.',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Vendor name or food/product, e.g. "pizza"' },
          state: { type: 'string', description: 'Nigerian state, e.g. "Imo". Optional.' },
          city: { type: 'string', description: 'City, e.g. "Owerri". Optional.' },
        },
        required: ['query'],
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute({ query, state, city }: { query: string; state?: string; city?: string }) {
        try {
          const { data } = await api.get('/vendors/search', {
            params: { q: query, type: 'vendors', state: state || stateRef.current || undefined, city: city || undefined },
          });
          const vendors = (data.data?.vendors ?? []).slice(0, 15).map((v: Json) => ({
            id: v.id, name: v.businessName, category: v.category, city: v.city,
            rating: v.rating, isOpen: v.isOpen, avgDeliveryTime: v.avgDeliveryTime,
          }));
          return ok({ vendors });
        } catch (e) { return fail(errMessage(e, 'Vendor search failed')); }
      },
    });

    reg({
      name: 'get_vendor_menu',
      description: 'Get the available menu items and prices for one vendor.',
      inputSchema: {
        type: 'object',
        properties: { vendorId: { type: 'string', description: 'Vendor id from search_vendors' } },
        required: ['vendorId'],
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute({ vendorId }: { vendorId: string }) {
        try {
          const { data } = await api.get(`/vendors/${encodeURIComponent(vendorId)}/menu`);
          const items = (data.data ?? []).map((i: Json) => ({
            id: i.id, name: i.name, description: i.description, price: i.price, category: i.category,
            hasOptions: Array.isArray(i.drinkOptions) && (i.drinkOptions as unknown[]).length > 0
              || Array.isArray(i.optionGroups) && (i.optionGroups as unknown[]).length > 0,
          }));
          return ok({ vendorId, items });
        } catch (e) { return fail(errMessage(e, 'Could not load the menu')); }
      },
    });

    reg({
      name: 'search_products',
      description: 'Search menu items/products across all vendors (e.g. "chicken pizza", "paracetamol").',
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Product name or keyword' },
          state: { type: 'string', description: 'Nigerian state. Optional.' },
        },
        required: ['query'],
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute({ query, state }: { query: string; state?: string }) {
        try {
          const { data } = await api.get('/vendors/search', {
            params: { q: query, type: 'menu_items', state: state || stateRef.current || undefined },
          });
          const products = (data.data?.menuItems ?? []).slice(0, 20).map((i: Json & { vendor?: Json }) => ({
            id: i.id, name: i.name, description: i.description, price: i.price,
            vendorId: i.vendor?.id, vendorName: i.vendor?.businessName, vendorIsOpen: i.vendor?.isOpen,
          }));
          return ok({ products });
        } catch (e) { return fail(errMessage(e, 'Product search failed')); }
      },
    });

    reg({
      name: 'get_delivery_quote',
      description:
        'Get the delivery fee for a vendor to one of the signed-in customer\'s saved addresses, based on the ' +
        'current cart. Requires sign-in. Omit addressId to list saved addresses first.',
      inputSchema: {
        type: 'object',
        properties: {
          vendorId: { type: 'string' },
          addressId: { type: 'string', description: 'Saved address id. Omit to list addresses.' },
        },
        required: ['vendorId'],
      },
      annotations: { readOnlyHint: true },
      async execute({ vendorId, addressId }: { vendorId: string; addressId?: string }) {
        try {
          if (!addressId) {
            const { data } = await api.get('/addresses');
            const addresses = (data.data ?? []).map((a: Json) => ({
              id: a.id, label: a.label, address: a.address ?? a.street, city: a.city, state: a.state, isDefault: a.isDefault,
            }));
            return ok({ addresses, note: 'Call again with an addressId to get the fee.' });
          }
          const { data } = await api.get('/orders/estimate-fee', { params: { vendorId, addressId } });
          return ok({ quote: data.data });
        } catch (e) {
          const status = (e as { response?: { status?: number } })?.response?.status;
          return fail(status === 401 ? 'The customer needs to sign in to GoBuyMe first.' : errMessage(e, 'Could not get a delivery quote'));
        }
      },
    });

    reg({
      name: 'add_to_cart',
      description:
        'Add a menu item to the signed-in customer\'s cart. Price is set by GoBuyMe, not by the caller. ' +
        'This does NOT place an order or take payment; tell the customer to review and pay at checkout.',
      inputSchema: {
        type: 'object',
        properties: {
          menuItemId: { type: 'string', description: 'Item id from get_vendor_menu or search_products' },
          quantity: { type: 'integer', minimum: 1, maximum: 20, description: 'Defaults to 1' },
        },
        required: ['menuItemId'],
      },
      annotations: { consequentialHint: true },
      async execute({ menuItemId, quantity }: { menuItemId: string; quantity?: number }) {
        try {
          const qty = Number.isInteger(quantity) && (quantity as number) > 0 ? Math.min(quantity as number, 20) : 1;
          const { data } = await api.get(`/vendors/menu-items/${encodeURIComponent(menuItemId)}`);
          const item = data.data;
          if (!item?.isAvailable || item.stockQuantity <= 0) return fail('That item is not available.');
          if (!item.vendor?.isOpen) return fail(`${item.vendor?.businessName ?? 'The vendor'} is closed right now.`);
          if ((item.optionGroups ?? []).some((g: { required?: boolean }) => g.required)) {
            return fail('This item needs options chosen. Ask the customer to add it on the vendor page.');
          }
          addItemRef.current({
            menuItemId: item.id, name: item.name, price: item.price, image: item.image ?? undefined,
            vendorId: item.vendor.id, vendorName: item.vendor.businessName,
          }, qty);
          return ok({
            added: { name: item.name, quantity: qty, vendor: item.vendor.businessName },
            next: 'Cart updated. The customer reviews the total and pays at /cart and checkout.',
          });
        } catch (e) {
          const status = (e as { response?: { status?: number } })?.response?.status;
          return fail(status === 401 ? 'The customer needs to sign in to GoBuyMe first.' : errMessage(e, 'Could not add to cart'));
        }
      },
    });

    reg({
      name: 'get_cart',
      description: 'View the signed-in customer\'s current carts (one per vendor) with item prices.',
      inputSchema: { type: 'object', properties: {} },
      annotations: { readOnlyHint: true },
      async execute() {
        const carts = cartsRef.current.map(c => ({
          vendorId: c.vendorId, vendorName: c.vendorName,
          items: c.items.map(i => ({ name: i.name, quantity: i.qty, unitPrice: i.price })),
          subtotal: c.items.reduce((s, i) => s + i.price * i.qty, 0),
        }));
        return ok({ carts });
      },
    });

    return () => controller.abort();
  }, []);

  return null;
}
