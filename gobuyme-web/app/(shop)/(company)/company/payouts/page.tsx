'use client';

/**
 * A logistics company owns the bank account for its whole fleet. What its riders earn is
 * paid into it as orders are delivered, and the company pays its riders on its own
 * arrangements. The per-rider totals are there to help it settle with them.
 */
import { useEffect, useState } from 'react';
import api from '@/services/api';
import { HelpNote } from '@/components/tour/HelpBits';
import { PayoutAccountForm } from '@/components/payout/PayoutAccountForm';

interface RiderTotal { riderId: string; riderName: string; deliveries: number; owed: number; paid: number; total: number }
interface PayoutRow { id: string; status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED'; amount: number; deliveries: number; createdAt: string; failureReason: string | null }
interface Summary {
  days: number; hasPayoutAccount: boolean; owed: number; owedDeliveries: number; paidInPeriod: number;
  riders: RiderTotal[]; payouts: PayoutRow[];
}

const STATUS: Record<PayoutRow['status'], { label: string; color: string }> = {
  COMPLETED:  { label: 'Paid',       color: 'var(--success, #1A9E5F)' },
  PROCESSING: { label: 'On its way', color: '#1A6EFF' },
  PENDING:    { label: 'Waiting',    color: '#F5A623' },
  FAILED:     { label: 'Failed',     color: 'var(--error, #E23B3B)' },
};

const money = (n: number) => `₦${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const plural = (n: number) => `${n} ${n === 1 ? 'delivery' : 'deliveries'}`;

export default function CompanyPayoutsPage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = (d: number) => {
    setLoading(true);
    api.get(`/company/me/payouts?days=${d}`)
      .then(r => { setData(r.data.data); setError(''); })
      .catch(() => setError('Could not load your payouts. Refresh the page to try again.'))
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(days); }, [days]);

  return (
    <div>
      <h1 className="t-page" style={{ marginBottom: 6 }}>Payouts</h1>
      <p className="muted" style={{ fontSize: 14, marginBottom: 24, maxWidth: 640 }}>
        Your riders&apos; earnings are paid into your company&apos;s bank account when orders are delivered. You pay your riders on your own arrangements.
      </p>

      {error && <div style={{ color: 'var(--error)', marginBottom: 16 }}>{error}</div>}

      <div className="kpi-grid" style={{ marginBottom: 24 }}>
        <div className="kpi-card">
          <div className="kpi-label">Waiting to be paid</div>
          <div className="kpi-val" style={{ color: '#F5A623' }}>{loading || !data ? '—' : money(data.owed)}</div>
          <div className="muted" style={{ fontSize: 12 }}>{data ? plural(data.owedDeliveries) : ''}</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Paid, last {days} days</div>
          <div className="kpi-val">{loading || !data ? '—' : money(data.paidInPeriod)}</div>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 24 }}>
        <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 12 }}>Company bank account</div>
        <HelpNote style={{ marginBottom: 14 }}>
          Riders in your fleet cannot add their own bank account; everything they earn is paid here. We check the account name with your bank before saving. Until you add one, their earnings wait and nothing is lost.
        </HelpNote>
        <PayoutAccountForm endpoint="/company/me/payout-account" onSaved={() => load(days)} />
      </div>

      <div className="card" style={{ overflow: 'hidden', marginBottom: 24 }}>
        <div className="between" style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)' }}>
          <div style={{ fontWeight: 800, fontSize: 16 }}>By rider</div>
          <select className="input" style={{ width: 'auto' }} value={days} onChange={e => setDays(Number(e.target.value))} aria-label="Period">
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </div>
        {loading ? (
          <div style={{ padding: 20 }}>{[...Array(3)].map((_, i) => <div key={i} className="sk" style={{ height: 40, marginBottom: 10 }} />)}</div>
        ) : !data?.riders.length ? (
          <div className="empty"><div className="emoji">🏍️</div><h3>No deliveries in this period</h3><p>What each rider earns shows here, to help you settle with them.</p></div>
        ) : (
          <table className="data-table">
            <thead><tr><th>Rider</th><th>Deliveries</th><th>Paid to you</th><th>Waiting</th><th>Total</th></tr></thead>
            <tbody>
              {data.riders.map(r => (
                <tr key={r.riderId}>
                  <td style={{ fontWeight: 600 }}>{r.riderName}</td>
                  <td>{r.deliveries}</td>
                  <td>{money(r.paid)}</td>
                  <td>{money(r.owed)}</td>
                  <td style={{ fontWeight: 700 }}>{money(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card" style={{ overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)', fontWeight: 800, fontSize: 16 }}>Payout history</div>
        {loading ? null : !data?.payouts.length ? (
          <div className="empty"><div className="emoji">💸</div><h3>No payouts yet</h3><p>Payouts are sent when an order is delivered.</p></div>
        ) : (
          <table className="data-table">
            <thead><tr><th>Date</th><th>Amount</th><th>Deliveries</th><th>Status</th></tr></thead>
            <tbody>
              {data.payouts.map(p => (
                <tr key={p.id}>
                  <td className="muted" style={{ fontSize: 13 }}>{new Date(p.createdAt).toLocaleDateString()}</td>
                  <td style={{ fontWeight: 700 }}>{money(p.amount)}</td>
                  <td>{p.deliveries}</td>
                  <td style={{ color: STATUS[p.status]?.color, fontWeight: 700 }} title={p.failureReason ?? undefined}>
                    {STATUS[p.status]?.label ?? p.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
