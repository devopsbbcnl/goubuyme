'use client';
import { useState, useEffect } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { Pagination } from '@/components/ui/Pagination';
import { api } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';
import { Modal } from '@/components/ui/Modal';
import { AdminTourHelpButton, useAdminAutoTour } from '@/components/tour/AdminTour';

type PayoutStatus = 'PENDING' | 'PAID';
/** Company = a logistics company, paid for its fleet's deliveries (its riders are paid by the company). */
type PayoutType = 'Vendor' | 'Rider' | 'Company';

interface Payout {
  id: string; name: string; type: PayoutType;
  amountDue: number; lastPaidAt: string | null; status: PayoutStatus;
}

const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

export default function PayoutsPage() {
  const { theme: T } = useTheme();
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | PayoutStatus | PayoutType>('ALL');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  // Pay Now sends a real Paystack transfer at once (super admin only), so it is confirmed first.
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const [confirming, setConfirming] = useState<Payout | null>(null);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useAdminAutoTour('admin.payouts', !loading && !confirming);

  useEffect(() => {
    api.get<{ data: Payout[] }>('/admin/payouts')
      .then(res => setPayouts(res.data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const pay = async () => {
    if (!confirming) return;
    setPaying(true);
    setPayError(null);
    try {
      const res = await api.patch<{ message?: string }>(`/admin/payouts/${confirming.id}/pay`, {});
      setPayouts(ps => ps.map(p => p.id === confirming.id ? { ...p, status: 'PAID' } : p));
      setNotice(res?.message ?? `Payout to ${confirming.name} sent.`);
      setConfirming(null);
    } catch (e) {
      setPayError(e instanceof Error ? e.message : 'The transfer could not be started.');
    } finally {
      setPaying(false);
    }
  };

  const filtered = payouts.filter(p => {
    if (filter === 'ALL') return true;
    if (filter === 'PENDING' || filter === 'PAID') return p.status === filter;
    return p.type === filter;
  });

  useEffect(() => { setPage(1); }, [filter]);

  const paginated = filtered.slice((page - 1) * perPage, page * perPage);

  const pendingPayouts = payouts.filter(p => p.status === 'PENDING');
  const paidPayouts = payouts.filter(p => p.status === 'PAID');
  const pendingTotal = pendingPayouts.reduce((s, p) => s + p.amountDue, 0);
  const paidTotal = paidPayouts.reduce((s, p) => s + p.amountDue, 0);
  const pendingVendors = pendingPayouts.filter(p => p.type === 'Vendor').length;
  const pendingRiders = pendingPayouts.filter(p => p.type === 'Rider').length;
  const pendingCompanies = pendingPayouts.filter(p => p.type === 'Company').length;

  const tabs: Array<{ label: string; value: 'ALL' | PayoutStatus | PayoutType }> = [
    { label: 'All', value: 'ALL' },
    { label: 'Pending', value: 'PENDING' },
    { label: 'Paid', value: 'PAID' },
    { label: 'Vendors', value: 'Vendor' },
    { label: 'Riders', value: 'Rider' },
    { label: 'Logistics companies', value: 'Company' },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ fontSize: 20, fontWeight: 800, color: T.text }}>Payouts & Commissions</div>
          <AdminTourHelpButton tourId="admin.payouts" />
        </div>
        <div style={{ fontSize: 13, color: T.textSec, marginTop: 2 }}>
          Pending payouts are sent automatically every evening at 7 PM. Riders in a logistics company&apos;s fleet are paid through the company&apos;s account, and the company pays them.
        </div>
      </div>

      {notice && (
        <div style={{ background: T.successBg, border: `1px solid ${T.success}`, borderRadius: 4, padding: '10px 14px', fontSize: 13, color: T.success, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
          <span>{notice}</span>
          <button onClick={() => setNotice(null)} style={{ background: 'none', border: 'none', color: T.success, fontSize: 16, fontWeight: 700, cursor: 'pointer', lineHeight: 1, fontFamily: 'inherit' }}>×</button>
        </div>
      )}

      {/* Summary cards */}
      <div data-tour="payouts.summary" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
        {[
          { label: 'Pending Payouts', value: `₦${pendingTotal.toLocaleString()}`, sub: `${pendingPayouts.length} recipients`, color: T.warning },
          { label: 'Paid This Month', value: `₦${paidTotal.toLocaleString()}`, sub: `${paidPayouts.length} completed`, color: T.success },
          { label: 'Pending Vendors', value: String(pendingVendors), sub: 'awaiting settlement', color: T.primary },
          { label: 'Pending Riders', value: String(pendingRiders), sub: 'awaiting settlement', color: T.info },
          { label: 'Pending Companies', value: String(pendingCompanies), sub: 'fleet payouts awaiting settlement', color: T.warning },
        ].map(card => (
          <div key={card.label} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, padding: '16px 18px' }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: T.textSec, textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 6 }}>{card.label}</div>
            <div style={{ fontSize: 24, fontWeight: 800, color: card.color }}>{card.value}</div>
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 4 }}>{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Filter tabs */}
      <div data-tour="payouts.tabs" style={{ display: 'flex', gap: 6 }}>
        {tabs.map(t => (
          <button key={t.value} onClick={() => setFilter(t.value)} style={{
            padding: '7px 14px', borderRadius: 4,
            border: filter === t.value ? `1px solid ${T.primary}` : 'none',
            background: filter === t.value ? T.primaryTint : T.surface2,
            color: filter === t.value ? T.primary : T.textSec,
            fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
          }}>{t.label}</button>
        ))}
      </div>

      {/* Table */}
      <div data-tour="payouts.table" style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, overflow: 'hidden' }}>
        <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
        <table style={{ width: '100%', minWidth: 640, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: T.surface2 }}>
              {['Recipient', 'Type', 'Amount Due', 'Last Paid', 'Status', 'Action'].map(h => (
                <th key={h} style={{ padding: '11px 16px', fontSize: 11, fontWeight: 700, color: T.textSec, textAlign: 'left', textTransform: 'uppercase', letterSpacing: '0.4px', whiteSpace: 'nowrap' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} style={{ padding: '24px 16px', textAlign: 'center', fontSize: 13, color: T.textSec }}>Loading…</td>
              </tr>
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ padding: '24px 16px', textAlign: 'center', fontSize: 13, color: T.textSec }}>No payouts found.</td>
              </tr>
            ) : paginated.map(p => (
              <tr key={p.id} style={{ borderTop: `1px solid ${T.border}` }}>
                <td style={{ padding: '13px 16px' }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: T.text }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: T.textMuted }}>{p.id}</div>
                </td>
                <td style={{ padding: '13px 16px' }}>
                  <span style={{
                    fontSize: 11, fontWeight: 700, borderRadius: 4, padding: '3px 9px',
                    color: p.type === 'Vendor' ? T.info : p.type === 'Company' ? T.warning : T.primary,
                    background: p.type === 'Vendor' ? T.infoBg : p.type === 'Company' ? T.warningBg : T.primaryTint,
                  }}>{p.type}</span>
                </td>
                <td style={{ padding: '13px 16px', fontSize: 14, fontWeight: 800, color: T.text }}>₦{p.amountDue.toLocaleString()}</td>
                <td style={{ padding: '13px 16px', fontSize: 12, color: T.textSec }}>{fmtDate(p.lastPaidAt)}</td>
                <td style={{ padding: '13px 16px' }}>
                  <span style={{
                    fontSize: 11, fontWeight: 700, borderRadius: 4, padding: '3px 9px',
                    color: p.status === 'PAID' ? T.success : T.warning,
                    background: p.status === 'PAID' ? T.successBg : T.warningBg,
                  }}>{p.status === 'PAID' ? 'Paid' : 'Pending'}</span>
                </td>
                <td style={{ padding: '13px 16px' }}>
                  {p.status === 'PENDING' && isSuperAdmin ? (
                    <button onClick={() => { setPayError(null); setConfirming(p); }} style={{
                      padding: '6px 14px', borderRadius: 4, border: 'none',
                      background: T.primary, color: '#fff', fontSize: 12, fontWeight: 700,
                      fontFamily: 'inherit', cursor: 'pointer',
                    }}>Pay Now</button>
                  ) : p.status === 'PENDING' ? (
                    <span style={{ fontSize: 12, color: T.textMuted }}>Sent at 7 PM</span>
                  ) : (
                    <span style={{ fontSize: 12, color: T.textMuted }}>—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        <Pagination
          total={filtered.length}
          page={page}
          perPage={perPage}
          onPageChange={setPage}
          onPerPageChange={(size) => { setPerPage(size); setPage(1); }}
        />
      </div>

      <Modal open={!!confirming} onClose={() => !paying && setConfirming(null)} title="Send this payout now?" width={440}>
        {confirming && (
          <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <p style={{ fontSize: 14, color: T.textSec, margin: 0, lineHeight: 1.6 }}>
              This sends <strong style={{ color: T.text }}>₦{confirming.amountDue.toLocaleString()}</strong> to{' '}
              <strong style={{ color: T.text }}>{confirming.name}</strong>&apos;s bank account straight away through Paystack.
              It cannot be called back. If you leave it, it goes out with the 7 PM payout.
            </p>
            {payError && <div style={{ fontSize: 13, color: T.error }}>{payError}</div>}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button onClick={() => setConfirming(null)} disabled={paying} style={{ padding: '9px 16px', borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface, color: T.text, fontSize: 13, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>
                Cancel
              </button>
              <button onClick={pay} disabled={paying} style={{ padding: '9px 16px', borderRadius: 4, border: 'none', background: T.primary, color: '#fff', fontSize: 13, fontWeight: 700, fontFamily: 'inherit', cursor: paying ? 'wait' : 'pointer' }}>
                {paying ? 'Sending…' : 'Send now'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
