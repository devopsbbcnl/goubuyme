'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import api from '@/services/api';
import { useAutoTour } from '@/components/tour/useTour';
import { HelpNote, TourHelpButton } from '@/components/tour/HelpBits';

interface Earnings { totalEarnings: number; pendingPayouts: number; paidPayouts: number; recentPayouts: { id: string; amount: number; status: string; createdAt: string }[]; }

export default function VendorEarningsPage() {
  const [data, setData] = useState<Earnings | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/vendors/me/earnings').then(r => setData(r.data.data)).catch(() => {}).finally(() => setLoading(false));
  }, []);

  useAutoTour('vendor.earnings', !loading);

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 28 }}>
        <h1 className="t-page">Earnings</h1>
        <TourHelpButton tourId="vendor.earnings" />
      </div>
      {loading ? (
        <div className="kpi-grid">{[...Array(3)].map((_, i) => <div key={i} className="sk" style={{ height: 82 }} />)}</div>
      ) : (
        <div className="kpi-grid" data-tour="earnings.summary">
          <div className="kpi-card"><div className="kpi-label">Total Earnings</div><div className="kpi-val">₦{(data?.totalEarnings ?? 0).toLocaleString()}</div></div>
          <div className="kpi-card"><div className="kpi-label">Pending Payouts</div><div className="kpi-val" style={{ color: 'var(--warning)' }}>₦{(data?.pendingPayouts ?? 0).toLocaleString()}</div></div>
          <div className="kpi-card"><div className="kpi-label">Paid Out</div><div className="kpi-val" style={{ color: 'var(--success)' }}>₦{(data?.paidPayouts ?? 0).toLocaleString()}</div></div>
        </div>
      )}

      <HelpNote style={{ marginTop: 16 }}>
        Pending payouts are sent to your payout account when orders are delivered. Set your bank account and commission plan in <Link href="/vendor/settings" style={{ color: 'var(--brand)', fontWeight: 600 }}>Settings</Link>.
      </HelpNote>

      <div className="card" style={{ overflow: 'hidden', marginTop: 24 }} data-tour="earnings.history">
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)', fontWeight: 800, fontSize: 16 }}>Payout History</div>
        {loading ? (
          <div style={{ padding: 20 }}>{[...Array(4)].map((_, i) => <div key={i} className="sk" style={{ height: 44, marginBottom: 10 }} />)}</div>
        ) : !data?.recentPayouts?.length ? (
          <div className="empty"><div className="emoji">💰</div><h3>No payouts yet</h3><p>Payouts are sent when an order is delivered.</p></div>
        ) : (
          <table className="data-table">
            <thead><tr><th>Date</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>
              {data.recentPayouts.map(p => (
                <tr key={p.id}>
                  <td className="muted" style={{ fontSize: 13 }}>{new Date(p.createdAt).toLocaleDateString()}</td>
                  <td style={{ fontWeight: 700 }}>₦{p.amount.toLocaleString()}</td>
                  <td><span className={`badge ${p.status === 'PAID' ? 'badge-success' : 'badge-warning'}`}>{p.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
