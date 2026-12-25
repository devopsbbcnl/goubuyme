'use client';

import { positionStyle } from '@/lib/imagePosition';
import { useState, useEffect, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useCart } from '@/context/CartContext';
import { useToast } from '@/components/ui/Toast';
import Image from 'next/image';
import Link from 'next/link';
import api from '@/services/api';
import { track } from '@/services/analytics';
import { trackAdEvent } from '@/services/marketingTags';
import { PhoneVerifiedBadge } from '@/components/ui/PhoneVerification';
import { DEFAULT_TERMINOLOGY, VendorTerminology } from '@/lib/vendorTerminology';
import { useAutoTour } from '@/components/tour/useTour';
import { TourHelpButton } from '@/components/tour/HelpBits';

// ── Types ──────────────────────────────────────────────────────────────────────

interface VendorDetail {
  id: string;
  businessName: string;
  slug: string;
  description?: string;
  logo?: string; logoPosition?: string | null;
  coverImage?: string; coverPosition?: string | null;
  category: string;
  city: string;
  state?: string;
  isOpen: boolean;
  rating?: number;
  totalRatings?: number;
  openingTime?: string;
  closingTime?: string;
  avgDeliveryTime?: number;
  verificationBadge?: string;
  phoneVerified?: boolean;
  /** Other locations of the same business. Each is its own store with its own menu and hours. */
  otherLocations?: { id: string; businessName: string; branchLabel: string | null; address: string; city: string; isOpen: boolean }[];
  commissionTier?: string;
  availability?: Availability;
  terminology?: VendorTerminology;
}

interface Availability {
  isOpen: boolean;
  status: 'open' | 'closed_manual' | 'temporarily_closed' | 'closed_outside_hours';
  message: string;
  reason?: string | null;
  reopensAt?: string | null;
}

interface OptionItem { id: string; name: string; extraPrice: number; isAvailable: boolean; }
interface OptionGroup { id: string; name: string; required: boolean; items: OptionItem[]; }
interface DrinkOption { id: string; name: string; price: number; isAvailable: boolean; }

interface MenuItem {
  id: string;
  name: string;
  description?: string;
  price: number;
  image?: string; imagePosition?: string | null;
  category?: string;
  isAvailable: boolean;
  isFeatured?: boolean;
  stockQuantity?: number;
  drinkOptions?: DrinkOption[];
  optionGroups?: OptionGroup[];
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const hasOptions = (item: MenuItem) =>
  (item.drinkOptions?.filter(d => d.isAvailable).length ?? 0) > 0 ||
  (item.optionGroups?.some(g => g.items.some(i => i.isAvailable)) ?? false);

function ItemDesc({ description }: { description?: string }) {
  const descRef = useRef<HTMLParagraphElement>(null);
  const [isTruncated, setIsTruncated] = useState(false);
  const [showTooltip, setShowTooltip] = useState(false);
  const desc = description?.trim();
  const hasDesc = Boolean(desc);
  const descText = hasDesc ? desc! : 'No description available';

  useEffect(() => {
    const el = descRef.current;
    if (el) setIsTruncated(el.scrollHeight > el.clientHeight + 1);
  }, [descText]);

  return (
    <div className="menu-desc-wrap">
      <p ref={descRef} className={`menu-desc${hasDesc ? '' : ' menu-desc-empty'}`}>{descText}</p>
      {hasDesc && isTruncated && (
        <span
          className="menu-desc-more"
          onMouseEnter={() => setShowTooltip(true)}
          onMouseLeave={() => setShowTooltip(false)}
          onClick={e => e.stopPropagation()}
        >
          …more
        </span>
      )}
      {hasDesc && isTruncated && showTooltip && <span className="menu-desc-tooltip">{descText}</span>}
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────────

export default function VendorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { addItem, getVendorItems } = useCart();
  const toast = useToast();

  const [vendor, setVendor] = useState<VendorDetail | null>(null);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTag, setActiveTag] = useState('');

  // drawer state
  const [drawerItem, setDrawerItem] = useState<MenuItem | null>(null);
  const [drinkQtys, setDrinkQtys] = useState<Record<string, number>>({});
  // groupId → { itemId → qty }
  const [optionQtys, setOptionQtys] = useState<Record<string, Record<string, number>>>({});
  const [qty, setQty] = useState(1);

  useEffect(() => {
    Promise.all([
      api.get(`/vendors/${id}`),
      api.get(`/vendors/${id}/menu`),
    ]).then(([vRes, mRes]) => {
      setVendor(vRes.data.data);
      setMenu(mRes.data.data ?? []);
      track('vendor_viewed', {
        // The route param can be a slug — record the canonical id from the response.
        vendorId: vRes.data.data?.id ?? String(id),
        category: vRes.data.data?.category ?? null,
        isOpen: !!vRes.data.data?.isOpen,
        menuItemCount: (mRes.data.data ?? []).length,
      });
      trackAdEvent('ViewContent', { content_ids: [vRes.data.data?.id ?? String(id)], content_type: 'product_group', content_category: vRes.data.data?.category ?? undefined });
    }).catch(() => {}).finally(() => setLoading(false));
  }, [id]);

  const tags = [...new Set(menu.map(m => m.category).filter(Boolean))] as string[];
  const filtered = activeTag ? menu.filter(m => m.category === activeTag) : menu;
  const cartQty = (itemId: string) => getVendorItems(id).find(i => i.menuItemId === itemId)?.qty ?? 0;

  // ── Direct add (no options) ───────────────────────────────────────────────

  const addDirect = (item: MenuItem) => {
    if (!vendor) return;
    addItem({
      menuItemId: item.id,
      name: item.name,
      price: item.price,
      image: item.image,
      vendorId: vendor.id,
      vendorName: vendor.businessName,
    });
    toast(`${item.name} added to cart`, 'success');
  };

  // ── Drawer open / close ───────────────────────────────────────────────────

  const openDrawer = (item: MenuItem) => {
    setDrawerItem(item);
    setDrinkQtys({});
    setOptionQtys({});
    setQty(1);
  };

  const closeDrawer = () => setDrawerItem(null);

  const adjustDrinkQty = (drinkId: string, delta: number) => {
    setDrinkQtys(prev => {
      const next = (prev[drinkId] ?? 0) + delta;
      if (next <= 0) {
        const { [drinkId]: _, ...rest } = prev;
        return rest;
      }
      return { ...prev, [drinkId]: next };
    });
  };

  const adjustOptionQty = (groupId: string, optId: string, delta: number) => {
    setOptionQtys(prev => {
      const group = prev[groupId] ?? {};
      const next = (group[optId] ?? 0) + delta;
      if (next <= 0) {
        const { [optId]: _, ...rest } = group;
        return { ...prev, [groupId]: rest };
      }
      return { ...prev, [groupId]: { ...group, [optId]: next } };
    });
  };

  // ── Totals ────────────────────────────────────────────────────────────────

  const calcDrinkTotal = (item: MenuItem) =>
    Object.entries(drinkQtys).reduce((sum, [did, q]) => {
      const d = item.drinkOptions?.find(d => d.id === did);
      return sum + (d?.price ?? 0) * q;
    }, 0);

  const calcExtras = (item: MenuItem) => {
    let total = 0;
    for (const g of item.optionGroups ?? []) {
      const gQtys = optionQtys[g.id] ?? {};
      for (const [optId, q] of Object.entries(gQtys)) {
        const opt = g.items.find(i => i.id === optId);
        if (opt) total += opt.extraPrice * q;
      }
    }
    return total;
  };

  const drawerTotal = drawerItem
    ? (drawerItem.price + calcDrinkTotal(drawerItem) + calcExtras(drawerItem)) * qty
    : 0;

  // ── Add with options ──────────────────────────────────────────────────────

  const addWithOptions = () => {
    if (!drawerItem || !vendor) return;

    for (const group of drawerItem.optionGroups ?? []) {
      if (group.required) {
        const total = Object.values(optionQtys[group.id] ?? {}).reduce((s, q) => s + q, 0);
        if (total === 0) {
          toast(`Please select ${group.name}`, 'error');
          return;
        }
      }
    }

    const drinkPart = Object.entries(drinkQtys).sort().map(([k, v]) => `${k}x${v}`).join('|') || 'nd';
    const optPart = Object.entries(optionQtys)
      .sort()
      .flatMap(([gid, its]) => Object.entries(its).sort().map(([iid, q]) => `${gid}:${iid}x${q}`))
      .join('|') || 'no';
    const compositeId = `${vendor.id}-${drawerItem.id}-${drinkPart}-${optPart}`;

    const unitPrice = drawerItem.price + calcDrinkTotal(drawerItem) + calcExtras(drawerItem);

    const labels: string[] = [];
    Object.entries(drinkQtys).forEach(([did, q]) => {
      const d = drawerItem.drinkOptions?.find(d => d.id === did);
      if (d) labels.push(q > 1 ? `${q}x ${d.name}` : d.name);
    });
    for (const g of drawerItem.optionGroups ?? []) {
      const gQtys = optionQtys[g.id] ?? {};
      for (const [optId, q] of Object.entries(gQtys)) {
        const opt = g.items.find(i => i.id === optId);
        if (opt) labels.push(q > 1 ? `${q}x ${opt.name}` : opt.name);
      }
    }
    const displayName = labels.length ? `${drawerItem.name} (${labels.join(', ')})` : drawerItem.name;

    // Same shape the mobile app sends ("Name ×2" with the line price) so the server can check and price it.
    const selections: { label: string; price: number }[] = [];
    Object.entries(drinkQtys).forEach(([did, q]) => {
      const d = drawerItem.drinkOptions?.find(d => d.id === did);
      if (d && q > 0) selections.push({ label: q > 1 ? `${d.name} ×${q}` : d.name, price: d.price * q });
    });
    for (const g of drawerItem.optionGroups ?? []) {
      for (const [optId, q] of Object.entries(optionQtys[g.id] ?? {})) {
        const opt = g.items.find(i => i.id === optId);
        if (opt && q > 0) selections.push({ label: q > 1 ? `${opt.name} ×${q}` : opt.name, price: opt.extraPrice * q });
      }
    }

    addItem({
      menuItemId: drawerItem.id,
      compositeKey: compositeId,
      name: displayName,
      price: unitPrice,
      selections,
      image: drawerItem.image,
      vendorId: vendor.id,
      vendorName: vendor.businessName,
    }, qty);

    toast(`${drawerItem.name} added to cart`, 'success');
    closeDrawer();
  };

  // ── Loading / not found ───────────────────────────────────────────────────

  useAutoTour('customer.store', !loading && !!vendor && !drawerItem);

  if (loading) return (
    <div className="page-body">
      <div className="inner">
        <div className="sk" style={{ height: 280, marginBottom: 24 }} />
        <div className="sk" style={{ height: 40, width: 220, marginBottom: 16 }} />
        <div className="menu-grid">
          {[...Array(6)].map((_, i) => <div key={i} className="sk" style={{ height: 200 }} />)}
        </div>
      </div>
    </div>
  );

  if (!vendor) return (
    <div className="page-body">
      <div className="inner">
        <div className="empty">
          <div className="emoji">🏪</div>
          <h3>Vendor not found</h3>
        </div>
      </div>
    </div>
  );

  const hours = vendor.openingTime && vendor.closingTime
    ? `${vendor.openingTime} – ${vendor.closingTime}`
    : null;

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div>
      {/* Cover image */}
      <div style={{ position: 'relative', height: 280, background: 'var(--surface2)', overflow: 'hidden' }}>
        {vendor.coverImage
          ? <Image src={vendor.coverImage} alt={vendor.businessName} fill sizes="100vw" style={{ objectFit: 'cover', ...positionStyle(vendor.coverPosition) }} />
          : <div style={{ width: '100%', height: '100%', background: 'linear-gradient(135deg, var(--brand-tint), var(--surface2))', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 80 }}>🏪</div>
        }
        <div style={{ position: 'absolute', inset: 0, background: 'linear-gradient(to top, rgba(0,0,0,.6) 0%, transparent 60%)' }} />
      </div>

      <div className="inner">
        {/* Vendor info card */}
        <div className="card" data-tour="store.info" style={{ display: 'flex', gap: 20, padding: 24, marginTop: -40, position: 'relative', zIndex: 1, marginBottom: 32 }}>
          {vendor.logo && (
            <Image src={vendor.logo} alt={vendor.businessName} width={72} height={72} style={{ borderRadius: 8, objectFit: 'cover', flexShrink: 0, border: '3px solid var(--surface)', ...positionStyle(vendor.logoPosition) }} />
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="between" style={{ marginBottom: 6, flexWrap: 'wrap', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <h1 style={{ fontSize: 22, fontWeight: 800 }}>{vendor.businessName}</h1>
                {vendor.verificationBadge && vendor.verificationBadge !== 'UNVERIFIED' && (
                  <span style={{ fontSize: 11, fontWeight: 700, background: 'var(--brand-tint)', color: 'var(--brand)', padding: '2px 8px', borderRadius: 'var(--r-pill)', letterSpacing: '.3px', flexShrink: 0 }}>
                    ✓ {vendor.verificationBadge.replace(/_/g, ' ')}
                  </span>
                )}
                {vendor.phoneVerified && <PhoneVerifiedBadge />}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                <span className={`badge-open${vendor.isOpen ? '' : ' badge-closed'}`}>
                  {vendor.isOpen ? '● Open' : '● Closed'}
                </span>
                <TourHelpButton tourId="customer.store" />
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', fontSize: 13, color: 'var(--muted)', marginBottom: 6 }}>
              <span>{vendor.city}{vendor.state ? `, ${vendor.state}` : ''}</span>
              {vendor.rating != null && (
                <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="#F5A623" stroke="none"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                  {vendor.rating.toFixed(1)}
                  {vendor.totalRatings != null && <span style={{ fontSize: 12 }}>({vendor.totalRatings.toLocaleString()})</span>}
                </span>
              )}
              {vendor.avgDeliveryTime != null && <span>{vendor.avgDeliveryTime} min delivery</span>}
              {hours && <span>{hours}</span>}
            </div>
            {vendor.description && <p className="muted" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.5 }}>{vendor.description}</p>}
          </div>
        </div>

        {/* Other locations of this business: each is a separate store, so switching changes the menu */}
        {!!vendor.otherLocations?.length && (
          <div style={{ margin: '0 0 16px' }}>
            <div className="muted" style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>Other locations</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {vendor.otherLocations.map(l => (
                <Link key={l.id} href={`/vendor/${l.id}`} className="card" style={{ padding: '10px 14px', minWidth: 160, maxWidth: 260, textDecoration: 'none', color: 'inherit' }}>
                  <div style={{ fontWeight: 700, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.branchLabel ?? l.businessName}</div>
                  <div className="muted" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.address} · {l.isOpen ? 'Open' : 'Closed'}</div>
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Closed banner — precise, server-computed reason */}
        {!vendor.isOpen && (
          <div style={{ background: '#FEE', color: 'var(--error)', border: '1px solid #F5C2C2', borderRadius: 'var(--r-md, 10px)', padding: '10px 14px', margin: '0 0 16px', fontSize: 13, fontWeight: 600, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span>{vendor.availability?.message ?? 'This store is currently closed.'}</span>
            {vendor.availability?.reopensAt && (
              <span style={{ fontWeight: 500, opacity: 0.85 }}>
                Reopens {new Date(vendor.availability.reopensAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
              </span>
            )}
          </div>
        )}

        {/* Category filter chips */}
        {tags.length > 0 && (
          <div className="chip-row" style={{ marginBottom: 20 }}>
            <button className={`chip${!activeTag ? ' active' : ''}`} onClick={() => setActiveTag('')}>All</button>
            {tags.map(t => (
              <button key={t} className={`chip${activeTag === t ? ' active' : ''}`} onClick={() => setActiveTag(t)}>{t}</button>
            ))}
          </div>
        )}

        {/* Menu grid */}
        <div className="page-body" style={{ paddingTop: 0 }}>
          {filtered.length === 0 ? (
            <div className="empty">
              <div className="emoji">🍽️</div>
              <h3>No items</h3>
              <p>This vendor hasn&apos;t added any {(vendor.terminology ?? DEFAULT_TERMINOLOGY).itemPlural.toLowerCase()} yet.</p>
            </div>
          ) : (
            <div className="menu-grid">
              {filtered.map((item, idx) => (
                <div
                  key={item.id}
                  data-tour={idx === 0 ? 'store.firstItem' : undefined}
                  className={`menu-card${(!item.isAvailable || !vendor.isOpen) ? ' unavailable' : ''}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => router.push(`/item/${item.id}`)}
                >
                  {item.image
                    ? <div className="img" style={{ position: 'relative' }}><Image src={item.image} alt={item.name} fill sizes="(max-width: 560px) 50vw, 33vw" style={{ objectFit: 'cover', ...positionStyle(item.imagePosition) }} /></div>
                    : <div className="img-ph">🍽️</div>
                  }
                  {item.isFeatured && <span className="menu-featured-badge">FEATURED</span>}
                  <div className="info">
                    <div className="name">{item.name}</div>
                    <ItemDesc description={item.description} />
                    <div className="price">₦{item.price.toLocaleString()}</div>
                    {hasOptions(item) && (
                      <span style={{ display: 'inline-block', alignSelf: 'flex-start', fontSize: 10, fontWeight: 700, background: 'var(--brand-tint)', color: 'var(--brand)', padding: '2px 8px', borderRadius: 'var(--r-pill)', margin: '4px 0' }}>
                        Drinks &amp; choices
                      </span>
                    )}
                    <button
                      className={`add-btn${item.isAvailable && !vendor.isOpen ? ' closed' : ''}`}
                      disabled={!item.isAvailable}
                      onClick={e => {
                        e.stopPropagation();
                        if (!vendor.isOpen) { toast(vendor.availability?.message ?? 'This store is currently closed. Please check back during business hours.', 'error'); return; }
                        router.push(`/item/${item.id}`);
                      }}
                    >
                      {!item.isAvailable ? 'Unavailable' : !vendor.isOpen ? 'Store Closed' : 'Buy now'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── Customisation drawer ── */}
      {drawerItem && (
        <>
          <div className="item-drawer-backdrop" onClick={closeDrawer} />
          <div className="item-drawer" role="dialog" aria-modal="true" aria-label={`Customise ${drawerItem.name}`}>

            {/* Head */}
            <div className="item-drawer-head">
              <h3 style={{ fontSize: 15, fontWeight: 800, flex: 1, minWidth: 0 }}>{drawerItem.name}</h3>
              <button className="icon-btn" onClick={closeDrawer} aria-label="Close">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                </svg>
              </button>
            </div>

            {/* Body */}
            <div className="item-drawer-body">
              {drawerItem.image && (
                <div style={{ position: 'relative', width: '100%', height: 160, borderRadius: 'var(--r)', overflow: 'hidden' }}>
                  <Image src={drawerItem.image} alt={drawerItem.name} fill sizes="400px" style={{ objectFit: 'cover', ...positionStyle(drawerItem.imagePosition) }} />
                </div>
              )}

              <div>
                <div style={{ fontWeight: 800, fontSize: 14, color: 'var(--brand)', marginBottom: drawerItem.description ? 4 : 0 }}>
                  ₦{drawerItem.price.toLocaleString()}
                </div>
                {drawerItem.description && (
                  <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, marginTop: 4 }}>{drawerItem.description}</p>
                )}
              </div>

              {/* Drink options — per-drink qty */}
              {(drawerItem.drinkOptions?.filter(d => d.isAvailable).length ?? 0) > 0 && (
                <div>
                  <div className="opt-group-title">
                    Choose a drink
                    <span className="muted" style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, marginLeft: 4 }}>(optional)</span>
                  </div>
                  {drawerItem.drinkOptions!.filter(d => d.isAvailable).map(drink => {
                    const q = drinkQtys[drink.id] ?? 0;
                    return (
                      <div key={drink.id} className={`opt-item${q > 0 ? ' selected' : ''}`} style={{ cursor: 'default' }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 12 }}>{drink.name}</div>
                          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--brand)', marginTop: 2 }}>+₦{drink.price.toLocaleString()}</div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          {q > 0 && (
                            <>
                              <button className="qty-btn" onClick={() => adjustDrinkQty(drink.id, -1)} aria-label="Remove one">−</button>
                              <span className="qty-val">{q}</span>
                            </>
                          )}
                          <button className="qty-btn" onClick={() => adjustDrinkQty(drink.id, 1)} aria-label="Add one">+</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Option groups — per-item qty */}
              {drawerItem.optionGroups?.filter(g => g.items.some(i => i.isAvailable)).map(group => (
                <div key={group.id}>
                  <div className="opt-group-title">
                    {group.name}
                    {group.required
                      ? <span style={{ color: 'var(--error)', marginLeft: 4 }}>* required</span>
                      : <span className="muted" style={{ fontWeight: 400, textTransform: 'none', letterSpacing: 0, marginLeft: 4 }}>(optional)</span>
                    }
                  </div>
                  {group.items.filter(i => i.isAvailable).map(opt => {
                    const q = (optionQtys[group.id] ?? {})[opt.id] ?? 0;
                    return (
                      <div key={opt.id} className={`opt-item${q > 0 ? ' selected' : ''}`} style={{ cursor: 'default' }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 12 }}>{opt.name}</div>
                          {opt.extraPrice > 0 && (
                            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--brand)', marginTop: 2 }}>+₦{opt.extraPrice.toLocaleString()}</div>
                          )}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                          {q > 0 && (
                            <>
                              <button className="qty-btn" onClick={() => adjustOptionQty(group.id, opt.id, -1)} aria-label="Remove one">−</button>
                              <span className="qty-val">{q}</span>
                            </>
                          )}
                          <button className="qty-btn" onClick={() => adjustOptionQty(group.id, opt.id, 1)} aria-label="Add one">+</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>

            {/* Footer */}
            <div className="item-drawer-foot">
              <div className="between">
                <span style={{ fontSize: 13, fontWeight: 600 }}>Quantity</span>
                <div className="qty-row">
                  <button className="qty-btn" onClick={() => setQty(q => Math.max(1, q - 1))} aria-label="Decrease">−</button>
                  <span className="qty-val">{qty}</span>
                  <button className="qty-btn" onClick={() => setQty(q => q + 1)} aria-label="Increase">+</button>
                </div>
              </div>
              <button
                className="btn btn-primary"
                style={{ width: '100%', height: 48, fontSize: 14, fontWeight: 800 }}
                onClick={addWithOptions}
                disabled={!vendor.isOpen}
              >
                Add to Cart · ₦{drawerTotal.toLocaleString()}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
