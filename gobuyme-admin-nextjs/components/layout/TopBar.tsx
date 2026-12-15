'use client';
import Link from 'next/link';
import { useState, useEffect, useRef } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { api, batchGet } from '@/lib/api';
import { usePolling } from '@/hooks/usePolling';
import { useIsMobile } from '@/hooks/useIsMobile';

const PAGE_TITLES: Record<string, string> = {
  '/dashboard': 'Dashboard Overview',
  '/vendors':   'Vendor Management',
  '/riders':    'Rider Management',
  '/companies': 'Logistics Companies',
  '/orders':    'Order Management',
  '/customers': 'Customers',
  '/analytics': 'Analytics',
  '/app-usage': 'App Usage',
  '/data':      'Data Intelligence',
  '/market':    'Market Intelligence',
  '/forecasts': 'Forecasts',
  '/crm': 'CRM Overview',
  '/crm/inbox': 'Support Inbox',
  '/crm/tasks': 'Tasks',
  '/crm/pipeline': 'Growth Pipeline',
  '/crm/lead-finder': 'Lead Finder',
  '/crm/lead-broadcasts': 'Lead Broadcasts',
  '/crm/lead-broadcasts/new': 'New Lead Broadcast',
  '/crm/profiles': 'CRM Profiles',
  '/crm/campaigns': 'Marketing · Campaigns',
  '/crm/segments': 'Marketing · Segments',
  '/crm/automations': 'Marketing · Automations',
  '/smois': 'Social Media · Overview',
  '/smois/accounts': 'Social Media · Accounts',
  '/smois/content': 'Social Media · Content',
  '/smois/calendar': 'Social Media · Calendar',
  '/smois/approvals': 'Social Media · Approvals',
  '/smois/publishing': 'Social Media · Publishing',
  '/smois/tasks': 'Social Media · Tasks',
  '/smois/analytics': 'Social Media · Analytics',
  '/smois/targets': 'Social Media · Targets',
  '/smois/performance': 'Social Media · Performance',
  '/smois/reports': 'Social Media · Reports',
  '/smois/integrations': 'Social Media · Integrations',
  '/smois/inbox': 'Social Media · Inbox',
  '/smois/contacts': 'Social Media · Contacts',
  '/smois/campaigns': 'Social Media · Campaigns',
  '/smois/media': 'Social Media · Media Library',
  '/smois/listening': 'Social Media · Listening',
  '/smois/competitors': 'Social Media · Competitors',
  '/smois/assistant': 'Social Media · Insights & AI',
  '/smois/team': 'Social Media · Team',
  '/smois/activity': 'Social Media · Activity Log',
  '/smois/settings': 'Social Media · Settings',
  '/payouts':   'Payouts & Commissions',
  '/error-logs': 'Error Logs',
  '/audit':     'Audit Logs',
  '/broadcasts': 'Broadcasts',
  '/admins':    'Admin Users',
  '/settings':  'Settings',
};

const ROLE_COLOR: Record<string, string> = {
  SUPER_ADMIN:       '#FF521B',
  OPERATIONS_ADMIN:  '#3B82F6',
  SUPPORT_ADMIN:     '#10B981',
  SOCIAL_MEDIA:      '#8B5CF6',
  STAFF:             '#0EA5E9',
};

const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN:       'Super Admin',
  OPERATIONS_ADMIN:  'Operations',
  SUPPORT_ADMIN:     'Support',
  SOCIAL_MEDIA:      'Social media',
  STAFF:             'Staff',
};

type VendorItem = { id: string; businessName: string; city: string; createdAt: string };
type RiderItem  = { id: string; name: string; vehicleType: string; createdAt: string };
type OrderItem = {
  id: string;
  orderNumber: string;
  status: string;
  totalAmount: number;
  createdAt: string;
  vendorName?: string;
  vendor?: { businessName?: string };
};

type OrderAlert = { id: string; orderId: string; orderNumber: string; kind: string; urgent: boolean; title: string; summary: string; createdAt: string };
const ALERT_ICON: Record<string, string> = {
  NEW_ORDER: '🆕', ACCEPTED: '👨‍🍳', READY: '📦', RIDER_ASSIGNED: '🏍️', RIDER_UNASSIGNED: '⚠️',
  PICKED_UP: '🛍️', IN_TRANSIT: '🚚', DELIVERED: '✅', CANCELLED: '❌', CREDIT_ISSUED: '💳',
};
const ALERTS_SEEN_KEY = 'gbm:order-alerts-seen';

const ORDER_COLOR: Record<string, string> = {
  PENDING: '#F59E0B', CONFIRMED: '#3B82F6', PREPARING: '#8B5CF6',
  READY: '#06B6D4', DELIVERING: '#FF521B', DELIVERED: '#10B981', CANCELLED: '#EF4444',
};

function timeAgo(iso: string) {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function TopBar({ pathname, onMenuClick }: { pathname: string; onMenuClick?: () => void }) {
  const { theme: T } = useTheme();
  const { user } = useAuth();
  const isMobile = useIsMobile();
  const title = PAGE_TITLES[pathname]
    ?? Object.entries(PAGE_TITLES).find(([path]) => pathname.startsWith(path + '/'))?.[1]
    ?? 'Dashboard';
  const today = new Date().toLocaleDateString('en-NG', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });

  const [open, setOpen] = useState(false);
  const [pendingVendors, setPendingVendors] = useState<VendorItem[]>([]);
  const [pendingRiders, setPendingRiders]   = useState<RiderItem[]>([]);
  const [recentOrders, setRecentOrders]     = useState<OrderItem[]>([]);
  const dropRef = useRef<HTMLDivElement>(null);

  // Live order progress (same feed that goes to the support Telegram group). Read state is kept per browser.
  const [orderAlerts, setOrderAlerts] = useState<OrderAlert[]>([]);
  const [alertsSeen, setAlertsSeen] = useState<string>(() => {
    try { return window.localStorage.getItem(ALERTS_SEEN_KEY) ?? ''; } catch { return ''; }
  });
  const markAlertsRead = () => {
    const latest = orderAlerts[0]?.createdAt;
    if (!latest) return;
    setAlertsSeen(latest);
    try { window.localStorage.setItem(ALERTS_SEEN_KEY, latest); } catch { /* storage unavailable */ }
  };
  // Order alerts and SMOIS notes share one request a minute (none while the tab is hidden).
  const showOrderAlerts = !!user && user.role !== 'SOCIAL_MEDIA' && user.role !== 'STAFF';

  // Social media workspace alerts (only for people who have access; a 403 just means none).
  type SmoisNote = { id: string; title: string; body: string; isRead: boolean; createdAt: string; meta: { link?: string } | null };
  const [smoisNotes, setSmoisNotes] = useState<{ items: SmoisNote[]; unread: number } | null>(null);
  const [emailAlerts, setEmailAlerts] = useState(true);
  const loadSmoisNotes = () => {
    fetch('/api/proxy/admin/smois/notifications').then(r => (r.ok ? r.json() : null)).then(j => setSmoisNotes(j?.data ?? null)).catch(() => {});
  };
  useEffect(() => {
    if (!user) return;
    fetch('/api/proxy/admin/smois/me').then(r => (r.ok ? r.json() : null)).then(j => { if (j?.data) setEmailAlerts(j.data.emailAlerts !== false); }).catch(() => {});
  }, [user]);
  usePolling(async () => {
    const paths = ['/admin/smois/notifications'];
    if (showOrderAlerts) paths.push('/admin/order-alerts?limit=20');
    const [notes, alerts] = await batchGet(paths);
    setSmoisNotes(notes?.data ?? null);
    if (showOrderAlerts && alerts) setOrderAlerts(alerts.data ?? []);
  }, 60_000, !!user);
  const markSmoisRead = async () => {
    await fetch('/api/proxy/admin/smois/notifications/read', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
    loadSmoisNotes();
  };
  const toggleEmailAlerts = async () => {
    const next = !emailAlerts;
    setEmailAlerts(next);
    await fetch('/api/proxy/admin/smois/me/preferences', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ emailAlerts: next }) }).catch(() => setEmailAlerts(!next));
  };

  useEffect(() => {
    if (user?.role === 'SOCIAL_MEDIA' || user?.role === 'STAFF') return; // none of these lists are open to social media staff
    Promise.allSettled([
      api.get<{ data: VendorItem[] }>('/admin/vendors?status=PENDING&limit=5'),
      api.get<{ data: RiderItem[]  }>('/admin/riders?status=PENDING&limit=5'),
      api.get<{ data: OrderItem[]  }>('/admin/orders?limit=5'),
    ]).then(([vRes, rRes, oRes]) => {
      if (vRes.status === 'fulfilled') setPendingVendors(vRes.value.data ?? []);
      if (rRes.status === 'fulfilled') setPendingRiders(rRes.value.data ?? []);
      if (oRes.status === 'fulfilled') setRecentOrders(oRes.value.data ?? []);
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (dropRef.current && !dropRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const smoisUnread  = smoisNotes?.unread ?? 0;
  const alertsUnread = orderAlerts.filter(a => !alertsSeen || a.createdAt > alertsSeen).length;
  const totalBadge   = pendingVendors.length + pendingRiders.length + smoisUnread + alertsUnread;
  const hasApprovals = pendingVendors.length > 0 || pendingRiders.length > 0;
  const hasOrders    = recentOrders.length > 0;
  const hasSmois     = (smoisNotes?.items.length ?? 0) > 0;
  const hasAlerts    = orderAlerts.length > 0;
  const isEmpty      = !hasApprovals && !hasOrders && !hasSmois && !hasAlerts;

  return (
    <header style={{
      minHeight: 58, background: T.surface,
      borderBottom: `1px solid ${T.border}`,
      display: 'flex', alignItems: 'center',
      justifyContent: 'space-between',
      padding: isMobile ? '0 12px' : '0 28px', flexShrink: 0,
      gap: 8,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
        {isMobile && (
          <button
            onClick={onMenuClick}
            aria-label="Open menu"
            style={{
              width: 36, height: 36, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4,
              fontSize: 16, color: T.text, cursor: 'pointer',
            }}
          >☰</button>
        )}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: isMobile ? 14 : 16, fontWeight: 800, color: T.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</div>
          {!isMobile && <div style={{ fontSize: 11, color: T.textSec }}>{today}</div>}
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: isMobile ? 8 : 14, flexShrink: 0 }}>
        {/* Bell */}
        <div ref={dropRef} style={{ position: 'relative' }}>
          <button
            data-tour="admin.notifications"
            aria-label="Notifications"
            onClick={() => setOpen(o => !o)}
            style={{ position: 'relative', cursor: 'pointer', background: 'none', border: 'none', padding: 4, lineHeight: 1, display: 'flex' }}
          >
            <span style={{ fontSize: 18 }}>🔔</span>
            {totalBadge > 0 && (
              <div style={{
                position: 'absolute', top: 0, right: 0,
                width: 14, height: 14, borderRadius: 7,
                background: T.primary,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <span style={{ fontSize: 8, fontWeight: 700, color: '#fff' }}>
                  {totalBadge > 99 ? '99+' : totalBadge}
                </span>
              </div>
            )}
          </button>

          {open && (
            <div style={{
              ...(isMobile
                ? { position: 'fixed' as const, top: 62, right: 12 }
                : { position: 'absolute' as const, top: 'calc(100% + 10px)', right: 0 }),
              width: 'min(340px, calc(100vw - 24px))', background: T.surface,
              border: `1px solid ${T.border}`,
              borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
              zIndex: 200, overflow: 'hidden',
            }}>
              {/* Panel header */}
              <div style={{ padding: '14px 16px 10px', borderBottom: `1px solid ${T.border}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 14, fontWeight: 800, color: T.text }}>Notifications</span>
                {totalBadge > 0 && (
                  <span style={{ fontSize: 11, fontWeight: 700, color: T.primary }}>
                    {totalBadge} pending
                  </span>
                )}
              </div>

              {isEmpty ? (
                <div style={{ padding: '32px 16px', textAlign: 'center' }}>
                  <div style={{ fontSize: 28, marginBottom: 8 }}>✅</div>
                  <div style={{ fontSize: 13, color: T.textSec }}>All caught up!</div>
                </div>
              ) : (
                <div style={{ maxHeight: 380, overflowY: 'auto' }}>

                  {hasAlerts && (
                    <>
                      <div style={{ padding: '10px 16px 6px', fontSize: 10, fontWeight: 700, color: T.textSec, letterSpacing: '0.5px', display: 'flex', justifyContent: 'space-between' }}>
                        <span>ORDER ACTIVITY</span>
                        {alertsUnread > 0 && <button onClick={markAlertsRead} style={{ background: 'none', border: 'none', color: T.primary, fontSize: 10, fontWeight: 700, cursor: 'pointer', padding: 0 }}>Mark all read</button>}
                      </div>
                      {orderAlerts.slice(0, 8).map(a => {
                        const unread = !alertsSeen || a.createdAt > alertsSeen;
                        return (
                          <Link key={a.id} href="/orders" style={{ textDecoration: 'none' }} onClick={() => setOpen(false)}>
                            <NotifRow
                              icon={ALERT_ICON[a.kind] ?? '📦'}
                              iconBg={a.urgent ? 'rgba(226,59,59,0.14)' : undefined}
                              title={a.title}
                              sub={`${a.summary.slice(0, 90)} · ${timeAgo(a.createdAt)}`}
                              dot={unread}
                              T={T}
                            />
                          </Link>
                        );
                      })}
                    </>
                  )}

                  {hasSmois && (
                    <>
                      <div style={{ padding: '10px 16px 6px', fontSize: 10, fontWeight: 700, color: T.textSec, letterSpacing: '0.5px', display: 'flex', justifyContent: 'space-between' }}>
                        <span>SOCIAL MEDIA</span>
                        {smoisUnread > 0 && <button onClick={markSmoisRead} style={{ background: 'none', border: 'none', color: T.primary, fontSize: 10, fontWeight: 700, cursor: 'pointer', padding: 0 }}>Mark all read</button>}
                      </div>
                      {smoisNotes!.items.slice(0, 8).map(n => (
                        <Link key={n.id} href={n.meta?.link ?? '/smois'} style={{ textDecoration: 'none' }} onClick={() => setOpen(false)}>
                          <NotifRow icon="📱" title={n.title} sub={`${n.body.slice(0, 90)} · ${timeAgo(n.createdAt)}`} dot={!n.isRead} T={T} />
                        </Link>
                      ))}
                    </>
                  )}

                  {hasApprovals && (
                    <>
                      <div style={{ padding: '10px 16px 6px', fontSize: 10, fontWeight: 700, color: T.textSec, letterSpacing: '0.5px' }}>
                        AWAITING APPROVAL
                      </div>
                      {pendingVendors.map(v => (
                        <Link key={v.id} href="/vendors" style={{ textDecoration: 'none' }} onClick={() => setOpen(false)}>
                          <NotifRow
                            icon="🏪" title={v.businessName}
                            sub={`New vendor · ${v.city} · ${timeAgo(v.createdAt)}`}
                            dot T={T}
                          />
                        </Link>
                      ))}
                      {pendingRiders.map(r => (
                        <Link key={r.id} href="/riders" style={{ textDecoration: 'none' }} onClick={() => setOpen(false)}>
                          <NotifRow
                            icon="🏍️" title={r.name}
                            sub={`New rider · ${r.vehicleType} · ${timeAgo(r.createdAt)}`}
                            dot T={T}
                          />
                        </Link>
                      ))}
                    </>
                  )}

                  {hasOrders && (
                    <>
                      <div style={{ padding: '10px 16px 6px', fontSize: 10, fontWeight: 700, color: T.textSec, letterSpacing: '0.5px' }}>
                        RECENT ORDERS
                      </div>
                      {recentOrders.map(o => {
                        const col = ORDER_COLOR[o.status] ?? '#888';
                        const vendorName = o.vendorName ?? o.vendor?.businessName ?? 'Unknown vendor';
                        return (
                          <Link key={o.id} href="/orders" style={{ textDecoration: 'none' }} onClick={() => setOpen(false)}>
                            <NotifRow
                              icon="📦"
                              iconBg={`${col}18`}
                              title={`#${o.orderNumber}`}
                              titleExtra={
                                <span style={{ fontSize: 10, fontWeight: 700, color: col, background: `${col}18`, padding: '1px 6px', borderRadius: 4, marginLeft: 6 }}>
                                  {o.status}
                                </span>
                              }
                              sub={`${vendorName} · ₦${o.totalAmount.toLocaleString()} · ${timeAgo(o.createdAt)}`}
                              T={T}
                            />
                          </Link>
                        );
                      })}
                    </>
                  )}
                </div>
              )}

              {smoisNotes && (
                <label style={{ padding: '10px 16px', borderTop: `1px solid ${T.border}`, display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: T.textSec, cursor: 'pointer' }}>
                  <input type="checkbox" checked={emailAlerts} onChange={toggleEmailAlerts} />
                  Email me social media alerts
                </label>
              )}

              {!isEmpty && (
                <div style={{ padding: '10px 16px', borderTop: `1px solid ${T.border}`, display: 'flex', gap: 16 }}>
                  {hasApprovals && (
                    <Link href="/vendors" style={{ textDecoration: 'none', fontSize: 12, fontWeight: 600, color: T.primary }} onClick={() => setOpen(false)}>
                      Review approvals →
                    </Link>
                  )}
                  {hasOrders && (
                    <Link href="/orders" style={{ textDecoration: 'none', fontSize: 12, fontWeight: 600, color: T.textSec }} onClick={() => setOpen(false)}>
                      All orders →
                    </Link>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Admin badge */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8,
          background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4,
          padding: isMobile ? '6px' : '6px 12px',
        }}>
          <div style={{
            width: 26, height: 26, borderRadius: 13, flexShrink: 0,
            background: `linear-gradient(135deg,${ROLE_COLOR[user?.role ?? ''] ?? '#FF521B'},${ROLE_COLOR[user?.role ?? ''] ?? '#CC3D0E'}cc)`,
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12,
          }}>👤</div>
          {!isMobile && (
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: T.text, lineHeight: 1.2 }}>{user?.name ?? 'Admin'}</div>
              <div style={{ fontSize: 10, fontWeight: 600, color: ROLE_COLOR[user?.role ?? ''] ?? '#FF521B', lineHeight: 1.2 }}>
                {ROLE_LABEL[user?.role ?? ''] ?? user?.role}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

function NotifRow({ icon, iconBg, title, titleExtra, sub, dot, T }: {
  icon: string; iconBg?: string; title: string;
  titleExtra?: React.ReactNode; sub: string; dot?: boolean;
  T: Record<string, string>;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ padding: '10px 16px', display: 'flex', alignItems: 'flex-start', gap: 10, borderBottom: `1px solid ${T.border}`, cursor: 'pointer', background: hovered ? T.surface2 : 'transparent' }}
    >
      <div style={{ width: 32, height: 32, borderRadius: 6, background: iconBg ?? 'rgba(255,82,27,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, flexShrink: 0 }}>
        {icon}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', fontSize: 13, fontWeight: 600, color: T.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {title}{titleExtra}
        </div>
        <div style={{ fontSize: 11, color: T.textSec, marginTop: 2 }}>{sub}</div>
      </div>
      {dot && <div style={{ width: 7, height: 7, borderRadius: '50%', background: T.primary, flexShrink: 0, marginTop: 5 }} />}
    </div>
  );
}
