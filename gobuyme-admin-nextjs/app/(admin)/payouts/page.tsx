'use client';
import { useState } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { AdminTourHelpButton, useAdminAutoTour } from '@/components/tour/AdminTour';
import { Banner, type Confirm, ConfirmModal, errorText, FilterBar, naira, type Notice, useButtonStyles, useData } from '@/components/payouts/shared';
import { BalancesTab } from '@/components/payouts/BalancesTab';
import { EarningsTab, RiderPayTab, TransfersTab } from '@/components/payouts/HistoryTabs';

interface Summary {
  owedVendors: number; owedRiders: number; inFlight: number; paidOut: number;
  vendorCommission: number; riderCommission: number; needsAttention: number; instantPayouts: boolean;
}
type Tab = 'balances' | 'payouts' | 'earnings' | 'rider';

export default function PayoutsPage() {
  const { theme: T } = useTheme();
  const { user } = useAuth();
  if (user && user.role !== 'SUPER_ADMIN') {
    return <div style={{ fontSize: 13, color: T.textSec }}>Only super admins can see payouts.</div>;
  }
  return <Payouts />;
}

function Payouts() {
  const { theme: T } = useTheme();
  const b = useButtonStyles();
  const [tab, setTab] = useState<Tab>('balances');
  const [version, setVersion] = useState(0); // bumped after an action so totals and lists reload
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [syncing, setSyncing] = useState(false);
  const { data: s, error } = useData<Summary>(`/admin/payouts/summary?v=${version}`);

  useAdminAutoTour('admin.payouts', !!s && !confirm);

  const done = (n: Notice) => { setNotice(n); setVersion((v) => v + 1); };

  const sync = async () => {
    setSyncing(true);
    try {
      const res = await api.post<{ data: { created: number } }>('/admin/payouts/sync-earnings', {});
      const n = res.data.created;
      done({ ok: true, text: n ? `Recorded earnings for ${n} delivered order${n === 1 ? '' : 's'}. No money was sent.` : 'Everything is already recorded.' });
    } catch (e) {
      done({ ok: false, text: errorText(e) });
    } finally {
      setSyncing(false);
    }
  };

  const cards = [
    { label: 'Owed to vendors', value: naira(s?.owedVendors), color: T.warning },
    { label: 'Owed to riders & fleets', value: naira(s?.owedRiders), color: T.warning },
    { label: 'In flight', value: naira(s?.inFlight), sub: 'Sent, not yet confirmed', color: T.info },
    { label: 'Paid out', value: naira(s?.paidOut), color: T.success },
    { label: 'GoBuyMe commission', value: naira(s ? s.vendorCommission + s.riderCommission : undefined), sub: s ? `Vendors ${naira(s.vendorCommission)} · Riders ${naira(s.riderCommission)}` : undefined, color: T.primary },
    { label: 'Needs attention', value: s ? String(s.needsAttention) : '—', sub: 'Unconfirmed, processing or failed transfers', color: s?.needsAttention ? T.error : T.text, onClick: () => setTab('payouts') },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 20, fontWeight: 800, color: T.text }}>Payouts</div>
            <AdminTourHelpButton tourId="admin.payouts" />
          </div>
          <div style={{ fontSize: 13, color: T.textSec, marginTop: 2 }}>
            Vendor and rider earnings, paid by Paystack transfer. Riders in a fleet are paid through their company. Every action is audit-logged.
          </div>
        </div>
        <button style={b.plain} onClick={sync} disabled={syncing} title="Record earnings for delivered orders that have none">
          {syncing ? 'Syncing…' : 'Sync earnings'}
        </button>
      </div>

      {s && !s.instantPayouts && (
        <div style={{ background: T.warningBg, border: `1px solid ${T.warning}`, color: T.warning, borderRadius: 4, padding: '10px 14px', fontSize: 13 }}>
          Instant payouts are off on the server, so nothing is sent until you send it here.
        </div>
      )}
      {error && <div role="alert" style={{ fontSize: 13, color: T.error }}>{error}</div>}
      <Banner notice={notice} onClose={() => setNotice(null)} />

      <div data-tour="payouts.summary" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        {cards.map((c) => (
          <div key={c.label} onClick={c.onClick} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, padding: '16px 18px', cursor: c.onClick ? 'pointer' : 'default' }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: T.textSec, textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: 6 }}>{c.label}</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: c.color }}>{c.value}</div>
            {c.sub && <div style={{ fontSize: 11, color: T.textMuted, marginTop: 4 }}>{c.sub}</div>}
          </div>
        ))}
      </div>

      <div data-tour="payouts.tabs">
        <FilterBar<Tab> value={tab} onChange={setTab} options={[{ value: 'balances', label: 'Balances' }, { value: 'payouts', label: 'Payouts' }, { value: 'earnings', label: 'Earnings' }, { value: 'rider', label: 'Rider pay' }]} />
      </div>

      <div data-tour="payouts.table" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {tab === 'balances' && <BalancesTab key={version} version={version} onConfirm={setConfirm} onNotice={done} />}
        {tab === 'payouts' && <TransfersTab key={version} version={version} onConfirm={setConfirm} onNotice={done} />}
        {tab === 'earnings' && <EarningsTab key={version} version={version} />}
        {tab === 'rider' && <RiderPayTab key={version} version={version} onConfirm={setConfirm} onNotice={done} />}
      </div>

      <ConfirmModal confirm={confirm} onClose={() => setConfirm(null)} onDone={done} />
    </div>
  );
}
