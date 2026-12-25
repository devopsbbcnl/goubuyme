'use client';

import { useState, useEffect } from 'react';
import api from '@/services/api';
import { useAutoTour } from '@/components/tour/useTour';
import { HelpNote, TourHelpButton } from '@/components/tour/HelpBits';
import { PayoutAccountForm } from '@/components/payout/PayoutAccountForm';

/** Where earnings go. A fleet rider is paid through the company's bank account. */
type PayoutVia =
  | { type: 'SELF' }
  | { type: 'COMPANY'; companyId: string; companyName: string; companyHasAccount: boolean };

interface EarningData {
  payoutVia?: PayoutVia;
  today: number; week: number; month: number; allTime: number;
  pendingPayout: number;
  history: { id: string; amount: number; deliveryFee: number; orderNumber: string; createdAt: string; vendor: { businessName: string } }[];
}

const PERIODS = ['today', 'week', 'month', 'all'] as const;

export default function RiderEarningsPage() {
  const [data, setData] = useState<EarningData | null>(null);
  const [loading, setLoading] = useState(true);
  const [period, setPeriod] = useState<typeof PERIODS[number]>('week');

  useAutoTour('rider.earnings', !loading);
  const via = data?.payoutVia;

  useEffect(() => {
    api.get('/riders/me/earnings').then(r => setData(r.data.data)).catch(() => {}).finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <div className="between" style={{ marginBottom: 28 }}>
        <h1 className="t-page">Earnings</h1>
        <TourHelpButton tourId="rider.earnings" />
      </div>

      {data?.pendingPayout && data.pendingPayout > 0 ? (
        <div style={{ background: 'var(--brand-tint)', border: '1.5px solid var(--brand)', borderRadius: 'var(--r)', padding: 16, marginBottom: 24 }}>
          <div style={{ fontWeight: 800, color: 'var(--brand)' }}>💸 Payout Pending</div>
          <div className="muted" style={{ fontSize: 13 }}>
            ₦{data.pendingPayout.toLocaleString()} will be paid to {via?.type === 'COMPANY' ? via.companyName : 'your bank'} at the next 7 PM payout
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className="kpi-grid">{[...Array(4)].map((_, i) => <div key={i} className="sk" style={{ height: 82 }} />)}</div>
      ) : (
        <div className="kpi-grid" data-tour="riderEarnings.summary">
          <div className="kpi-card"><div className="kpi-label">Today</div><div className="kpi-val" style={{ color: 'var(--rider)' }}>₦{(data?.today ?? 0).toLocaleString()}</div></div>
          <div className="kpi-card"><div className="kpi-label">This Week</div><div className="kpi-val">₦{(data?.week ?? 0).toLocaleString()}</div></div>
          <div className="kpi-card"><div className="kpi-label">This Month</div><div className="kpi-val">₦{(data?.month ?? 0).toLocaleString()}</div></div>

          <div className="kpi-card"><div className="kpi-label">All Time</div><div className="kpi-val">₦{(data?.allTime ?? 0).toLocaleString()}</div></div>
        </div>
      )}

      <div className="card" style={{ overflow: 'hidden', marginTop: 24 }} data-tour="riderEarnings.history">
        <div style={{ padding: '16px 20px', borderBottom: '1px solid var(--line)', fontWeight: 800, fontSize: 16 }}>Delivery History</div>
        {loading ? (
          <div style={{ padding: 20 }}>{[...Array(4)].map((_, i) => <div key={i} className="sk" style={{ height: 44, marginBottom: 10 }} />)}</div>
        ) : !data?.history?.length ? (
          <div className="empty"><div className="emoji">💰</div><h3>No earnings yet</h3><p>Accept jobs to start earning.</p></div>
        ) : (
          <table className="data-table">
            <thead><tr><th>Vendor</th><th>Earned</th><th>Date</th></tr></thead>
            <tbody>
              {data.history.map(d => (
                <tr key={d.id}>
                  <td style={{ fontWeight: 600 }}>{d.vendor.businessName}</td>
                  <td style={{ fontWeight: 700, color: 'var(--rider)' }}>+₦{d.amount.toLocaleString()}</td>
                  <td className="muted" style={{ fontSize: 12 }}>{new Date(d.createdAt).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {loading ? null : via?.type === 'COMPANY' ? (
        <div className="card card-pad" style={{ marginTop: 24 }} data-tour="riderEarnings.account">
          <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 6 }}>How you are paid</div>
          <div style={{ fontWeight: 700, marginBottom: 4 }}>Paid through {via.companyName}</div>
          <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
            Your earnings go into your company&apos;s bank account every evening at 7 PM. Your company pays you on its own arrangements.
          </p>
          <HelpNote>
            {via.companyHasAccount
              ? 'Riders in a fleet cannot add their own bank account. Ask your company when and how it pays you.'
              : 'Your company has not added its bank account yet, so your earnings are waiting safely. Ask your company to add it.'}
          </HelpNote>
        </div>
      ) : (
        <div className="card card-pad" style={{ marginTop: 24 }} data-tour="riderEarnings.account">
          <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 12 }}>Payout Account</div>
          <HelpNote style={{ marginBottom: 14 }}>
            Your earnings are paid into this account every evening at 7 PM. We check the account name with your bank before saving. Until you add one, your earnings wait here and nothing is lost.
          </HelpNote>
          <PayoutAccountForm endpoint="/riders/me/payout-account" />
        </div>
      )}
    </div>
  );
}
