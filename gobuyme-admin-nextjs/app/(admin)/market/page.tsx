'use client';
/**
 * Insights → Market intelligence. Two kinds of figures, kept apart: EXTERNAL (published datasets
 * and the TAM/SAM/SOM models built on them) and ACTUAL (what our own records show).
 */
import { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { Btn, ErrorNote, Grid, Loading, Note, PageHead, Pills, Section, Stat, Table, Tabs, Tag, naira, num, pctFmt, useApi, useStyles } from '@/components/intel/ui';
import { DatasetsTab, ModelsTab, OpportunitiesTab, SpendTab, STREAM_LABEL } from '@/components/intel/MarketForms';

type TabKey = 'summary' | 'models' | 'datasets' | 'states' | 'affordability' | 'opportunities' | 'spend';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'summary', label: 'Summary' },
  { key: 'models', label: 'Market size' },
  { key: 'datasets', label: 'Datasets' },
  { key: 'states', label: 'By state' },
  { key: 'affordability', label: 'Affordability' },
  { key: 'opportunities', label: 'Opportunities' },
  { key: 'spend', label: 'Spend & CAC' },
];

export default function MarketIntelligencePage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'SUPER_ADMIN' || user?.role === 'OPERATIONS_ADMIN';
  const canExport = user?.role === 'SUPER_ADMIN';
  const [tab, setTab] = useState<TabKey>('summary');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHead title="Market intelligence" sub="How big the market is (from published data, with every assumption written down), where we stand in it, and where the gaps are (from our own records)." />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'summary' && <SummaryTab go={setTab} />}
      {tab === 'models' && <ModelsTab canEdit={canEdit} canExport={canExport} />}
      {tab === 'datasets' && <DatasetsTab canEdit={canEdit} />}
      {tab === 'states' && <StatesTab />}
      {tab === 'affordability' && <AffordabilityTab />}
      {tab === 'opportunities' && <OpportunitiesTab canEdit={canEdit} />}
      {tab === 'spend' && <SpendTab canEdit={canEdit} />}
    </div>
  );
}

interface Summary {
  datasets: number; points: number; models: number; modelsUsed: number; openOpportunities: number;
  total: { tam: number; sam: number; som: number } | null;
  byStream: { stream: string; tam: number; sam: number; som: number }[];
  assumedShare: number | null; validated: number;
}

function SummaryTab({ go }: { go: (t: TabKey) => void }) {
  const { data, loading, error } = useApi<Summary>('/admin/market/summary');
  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {data.models === 0 && (
        <Note>
          No market model yet. Start in <b>Datasets</b>: record a published source (e.g. NBS population or household survey, a state statistics bureau report) and its figures.
          Then build a <b>Market size</b> model on those figures. Every input must cite a figure or carry a written assumption; nothing is filled in for you.
          {' '}<Btn onClick={() => go('datasets')}>Go to datasets</Btn>
        </Note>
      )}
      <Grid>
        <Stat label="TAM" value={naira(data.total?.tam)} hint="Total addressable, a year" />
        <Stat label="SAM" value={naira(data.total?.sam)} hint="Serviceable, a year" />
        <Stat label="SOM" value={naira(data.total?.som)} hint="Obtainable over each model's horizon" />
        <Stat label="Models used" value={`${data.modelsUsed} / ${data.models}`} hint="Country level, latest year per segment and stream (state models would double count)" />
        <Stat label="Resting only on assumptions" value={data.assumedShare == null ? '—' : `${data.assumedShare}%`} tone={(data.assumedShare ?? 0) > 50 ? 'warn' : undefined} hint={`${data.validated} of ${data.modelsUsed} checked`} />
        <Stat label="Datasets / figures" value={`${data.datasets} / ${data.points}`} />
        <Stat label="Open opportunities" value={num(data.openOpportunities)} />
      </Grid>
      {data.byStream.length > 0 && (
        <Section title="By revenue stream" sub="Kept apart so the same spending is never counted twice." flush>
          <Table
            cols={['Stream', 'TAM', 'SAM', 'SOM']}
            align={['left', 'right', 'right', 'right']}
            rows={data.byStream.map((s) => [STREAM_LABEL[s.stream] ?? s.stream, naira(s.tam), naira(s.sam), naira(s.som)])}
          />
        </Section>
      )}
    </div>
  );
}

interface StateRow {
  state: string; customers: number; buyers: number; vendors: number; branches: number; vendorsByCategory: Record<string, number>;
  menuItems: number; medianItemPrice: number | null; paidOrders: number; gmv: number; topVendorShare: number | null; topVendorName: string | null;
  hhi: number | null; riders: number; searchesFoundNothing: number; medianRiderWaitMinutes: number | null;
}

function StatesTab() {
  const { T } = useStyles();
  const [days, setDays] = useState(90);
  const { data, loading, error } = useApi<{ rows: StateRow[] }>(`/admin/market/states?days=${days}`);
  const hhiTag = (h: number | null) => h == null ? '—' : <Tag tone={h > 2500 ? 'bad' : h > 1500 ? 'warn' : 'good'} title="Herfindahl–Hirschman index of vendor shares: above 2,500 is highly concentrated">{num(h)}</Tag>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>From our own records. A customer is counted in the state of the vendors they buy from most (we do not store where customers live). Competition is measured among GoBuyMe vendors only.</Note>
      <Pills options={[30, 90, 365].map((d) => ({ key: d, label: `Last ${d}d` }))} value={days} onChange={setDays} />
      {loading && !data ? <Loading /> : error ? <ErrorNote message={error} /> : (
        <Section title="Coverage and competition by state" flush>
          <Table
            cols={['State', 'Customers', 'Vendors', 'Types', 'Items', 'Median price', 'Paid orders', 'Order value', 'Top vendor', 'HHI', 'Riders', 'Rider wait', 'Unmet searches']}
            align={['left', 'right', 'right', 'left', 'right', 'right', 'right', 'right', 'left', 'right', 'right', 'right', 'right']}
            minWidth={1300}
            rows={(data?.rows ?? []).map((r) => [
              <span key="s" style={{ color: T.text, fontWeight: 700 }}>{r.state}</span>, num(r.customers),
              `${num(r.vendors)}${r.branches ? ` +${r.branches} br.` : ''}`,
              <span key="c" style={{ fontSize: 11 }}>{Object.entries(r.vendorsByCategory).map(([k, v]) => `${k.toLowerCase()} ${v}`).join(', ') || '—'}</span>,
              num(r.menuItems), naira(r.medianItemPrice), num(r.paidOrders), naira(r.gmv),
              r.topVendorShare == null ? '—' : <span key="t" title={r.topVendorName ?? ''}>{pctFmt(r.topVendorShare)}</span>,
              hhiTag(r.hhi), r.riders === 0 && r.paidOrders > 0 ? <Tag key="r" tone="bad">0</Tag> : num(r.riders),
              r.medianRiderWaitMinutes == null ? '—' : `${r.medianRiderWaitMinutes} min`, num(r.searchesFoundNothing),
            ])}
          />
        </Section>
      )}
    </div>
  );
}

interface Aff { orders: number; customers: number; medianOrder: number | null; averageOrder: number | null; medianSubtotal: number | null; deliveryFeeShare: number | null; promoShare: number | null; under3000Share: number | null; medianDaysBetweenOrders: number | null; switchingShare: number | null }

function AffordabilityTab() {
  const { T } = useStyles();
  const [days, setDays] = useState(90);
  const { data, loading, error } = useApi<{ national: Aff; states: (Aff & { state: string })[] }>(`/admin/market/affordability?days=${days}`);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>How people actually spend on GoBuyMe, from paid orders. Behaviour only: nothing here infers anyone&apos;s income.</Note>
      <Pills options={[30, 90, 365].map((d) => ({ key: d, label: `Last ${d}d` }))} value={days} onChange={setDays} />
      {loading && !data ? <Loading /> : error ? <ErrorNote message={error} /> : data && (
        <>
          <Grid>
            <Stat label="Median order" value={naira(data.national.medianOrder)} hint={`Average ${naira(data.national.averageOrder)}`} />
            <Stat label="Delivery fee share" value={pctFmt(data.national.deliveryFeeShare)} hint="Of what customers paid" />
            <Stat label="Orders with a promo" value={pctFmt(data.national.promoShare)} />
            <Stat label="Orders under ₦3,000" value={pctFmt(data.national.under3000Share)} />
            <Stat label="Days between orders" value={num(data.national.medianDaysBetweenOrders, 1)} hint="Median, repeat customers" />
            <Stat label="Try other vendors" value={pctFmt(data.national.switchingShare)} hint="Repeat customers who ordered from 2+ vendors" />
          </Grid>
          <Section title="By state (vendor's state)" flush>
            <Table
              cols={['State', 'Orders', 'Customers', 'Median order', 'Median basket', 'Fee share', 'Promo', 'Under ₦3k', 'Days between', 'Switching']}
              align={['left', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right', 'right']}
              minWidth={980}
              rows={data.states.map((s) => [
                <span key="s" style={{ color: T.text, fontWeight: 700 }}>{s.state}</span>, num(s.orders), num(s.customers), naira(s.medianOrder), naira(s.medianSubtotal),
                pctFmt(s.deliveryFeeShare), pctFmt(s.promoShare), pctFmt(s.under3000Share), num(s.medianDaysBetweenOrders, 1), pctFmt(s.switchingShare),
              ])}
            />
          </Section>
        </>
      )}
    </div>
  );
}
