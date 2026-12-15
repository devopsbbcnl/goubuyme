'use client';
/**
 * Data intelligence tabs over the phase 2 records: price history, store/rider availability,
 * searches that found nothing and sign-up sources. History starts on 2026-12-14.
 */
import { useState } from 'react';
import {
  Bar, ErrorNote, Grid, Loading, Note, Pills, Section, Stat, Table, Tag,
  day, naira, num, pctFmt, useApi, useStyles, when,
} from './ui';

const PERIODS = [7, 30, 90].map((d) => ({ key: d, label: `Last ${d}d` }));
const CAT = (c: string | null | undefined) => (c ? c.charAt(0) + c.slice(1).toLowerCase() : '—');

// ── Prices ────────────────────────────────────────────────────────────────────

interface PricesData {
  levels: { national: Record<string, { items: number; median: number | null }>; rows: { state: string; category: string; items: number; medianPrice: number | null; vsNationalPct: number | null }[] };
  weeks: { weeks: { weekEnding: string; byCategory: Record<string, number | null> }[]; categories: string[] };
  changes: { id: string; changedAt: string; item: string; vendor: string; state: string | null; category: string | null; oldPrice: number | null; newPrice: number | null; changePct: number | null }[];
  stock: { soldOut: number; outNow: number; available: number };
}

export function PricesTab() {
  const { T } = useStyles();
  const [days, setDays] = useState(30);
  const { data, loading, error } = useApi<PricesData>(`/admin/data/prices?days=${days}`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;
  const big = data.changes.filter((c) => c.changePct != null && Math.abs(c.changePct) >= 30).length;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>Every price, availability and stock change is recorded by the database from 14 Dec 2026 (whoever made it, from any screen). Earlier prices are unknown and are not guessed.</Note>
      <Pills options={PERIODS} value={days} onChange={setDays} />
      <Grid>
        <Stat label="Price changes" value={num(data.changes.length)} hint={`In the last ${days} days${data.changes.length >= 100 ? ' (latest 100 shown)' : ''}`} />
        <Stat label="Big changes (30%+)" value={num(big)} tone={big > 0 ? 'warn' : undefined} hint="Worth a look: typo or real?" />
        <Stat label="Items that sold out" value={num(data.stock.soldOut)} hint={`In the last ${days} days`} />
        <Stat label="Out of stock now" value={`${num(data.stock.outNow)} / ${num(data.stock.available)}`} hint="Available items with stock 0: hidden from search" tone={data.stock.outNow > 0 ? 'warn' : undefined} />
      </Grid>

      <Section title="Typical item price by state" sub="Median listed price of available items at approved vendors, today, against the national median for the same kind of vendor." flush>
        <Table
          cols={['State', 'Vendor type', 'Items', 'Median price', 'vs national']}
          align={['left', 'left', 'right', 'right', 'right']}
          rows={data.levels.rows.map((r) => [
            r.state, CAT(r.category), num(r.items), naira(r.medianPrice),
            r.vsNationalPct == null ? '—' : <Tag key="v" tone={r.vsNationalPct >= 15 ? 'warn' : r.vsNationalPct <= -15 ? 'info' : 'neutral'}>{r.vsNationalPct > 0 ? '+' : ''}{r.vsNationalPct}%</Tag>,
          ])}
          empty="No priced items yet."
        />
      </Section>

      <Section title="Weekly median price by vendor type" sub="Rebuilt from the price history: each item's price as it stood at the end of each week." flush>
        <Table
          cols={['Week ending', ...data.weeks.categories.map(CAT)]}
          align={['left', ...data.weeks.categories.map(() => 'right' as const)]}
          rows={data.weeks.weeks.map((w) => [day(w.weekEnding), ...data.weeks.categories.map((c) => naira(w.byCategory[c]))])}
          empty="History starts when the first week ends."
        />
      </Section>

      <Section title="Recent price changes" flush>
        <Table
          cols={['When', 'Item', 'Vendor', 'State', 'Old', 'New', 'Change']}
          align={['left', 'left', 'left', 'left', 'right', 'right', 'right']}
          minWidth={820}
          rows={data.changes.map((c) => [
            when(c.changedAt), <span key="i" style={{ color: T.text }}>{c.item}</span>, c.vendor, c.state ?? '—', naira(c.oldPrice), naira(c.newPrice),
            c.changePct == null ? '—' : <Tag key="p" tone={Math.abs(c.changePct) >= 30 ? 'bad' : c.changePct > 0 ? 'warn' : 'good'}>{c.changePct > 0 ? '+' : ''}{c.changePct}%</Tag>,
          ])}
          empty="No price changes in this period."
        />
      </Section>
    </div>
  );
}

// ── Availability ──────────────────────────────────────────────────────────────

interface AvailabilityData {
  trackingSince: string | null;
  vendorOpenShare: number | null;
  riderOnlineHours: number | null;
  vendors: { id: string; name: string; category: string; state: string; openHours: number; trackedHours: number; openShare: number | null }[];
  riderStates: { state: string; riders: number; ridersOnline: number; onlineHours: number; deliveries: number; deliveriesPerOnlineHour: number | null }[];
}

export function AvailabilityTab() {
  const { T } = useStyles();
  const [days, setDays] = useState(7);
  const { data, loading, error } = useApi<AvailabilityData>(`/admin/data/availability?days=${days}`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;
  const maxHours = Math.max(1, ...data.riderStates.map((r) => r.onlineHours));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>Measured from the moment a store opens or closes and a rider goes online or offline, recorded by the database{data.trackingSince ? ` since ${when(data.trackingSince)}` : ''}. Time before that is not counted.</Note>
      <Pills options={[1, 7, 30].map((d) => ({ key: d, label: d === 1 ? 'Last 24h' : `Last ${d}d` }))} value={days} onChange={setDays} />
      <Grid>
        <Stat label="Stores open" value={pctFmt(data.vendorOpenShare)} hint="Share of tracked hours approved stores were open (24/7 = 100%)" />
        <Stat label="Rider online hours" value={num(data.riderOnlineHours, 1)} hint="All approved riders" />
        <Stat label="Riders online at some point" value={num(data.riderStates.reduce((s, r) => s + r.ridersOnline, 0))} hint={`Of ${num(data.riderStates.reduce((s, r) => s + r.riders, 0))} approved riders`} />
      </Grid>

      <Section title="Rider supply by state" sub="Online hours against deliveries of orders from vendors in that state." flush>
        <Table
          cols={['State', 'Riders', 'Went online', 'Online hours', '', 'Deliveries', 'Per online hour']}
          align={['left', 'right', 'right', 'right', 'left', 'right', 'right']}
          rows={data.riderStates.map((r) => [
            <span key="s" style={{ color: T.text }}>{r.state}</span>, num(r.riders), num(r.ridersOnline), num(r.onlineHours, 1),
            <Bar key="b" value={r.onlineHours} max={maxHours} />, num(r.deliveries), num(r.deliveriesPerOnlineHour, 2),
          ])}
          empty="No approved riders yet."
        />
      </Section>

      <Section title="Store opening by vendor" sub="Least open first. Opening hours are the vendor's choice; a store that is rarely open loses orders." flush>
        <Table
          cols={['Vendor', 'Type', 'State', 'Open hours', 'Tracked hours', 'Open']}
          align={['left', 'left', 'left', 'right', 'right', 'right']}
          rows={data.vendors.map((v) => [
            <span key="n" style={{ color: T.text }}>{v.name}</span>, CAT(v.category), v.state, num(v.openHours, 1), num(v.trackedHours, 1),
            v.openShare == null ? '—' : <Tag key="o" tone={v.openShare < 10 ? 'bad' : v.openShare < 30 ? 'warn' : 'good'}>{v.openShare}%</Tag>,
          ])}
          empty="No approved vendors with history yet."
        />
      </Section>
    </div>
  );
}

// ── Searches that found nothing ────────────────────────────────────────────────

interface MissData { total: number; terms: { term: string; count: number; states: string[]; last: string; repeated: boolean }[] }

export function SearchesTab() {
  const { T } = useStyles();
  const [days, setDays] = useState(30);
  const { data, loading, error } = useApi<MissData>(`/admin/data/searches?days=${days}`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>Searches in the app and on the website that found no vendor and no item. Only the cleaned text, state and filter are kept, never who searched; nothing is kept for people who switched analytics off, and anything that looks like an email, phone number or link is dropped. A term searched 3+ times is a demand signal (see Market intelligence → Opportunities).</Note>
      <Pills options={PERIODS} value={days} onChange={setDays} />
      <Grid>
        <Stat label="Searches that found nothing" value={num(data.total)} />
        <Stat label="Different terms" value={num(data.terms.length)} />
        <Stat label="Searched 3+ times" value={num(data.terms.filter((t) => t.repeated).length)} tone={data.terms.some((t) => t.repeated) ? 'warn' : undefined} />
      </Grid>
      <Section title="What people could not find" flush>
        <Table
          cols={['Search', 'Times', 'States', 'Last searched']}
          align={['left', 'right', 'left', 'left']}
          rows={data.terms.map((t) => [
            <span key="t" style={{ color: T.text, fontWeight: 600 }}>{t.term} {t.repeated && <Tag tone="warn">demand</Tag>}</span>,
            num(t.count), t.states.join(', ') || '—', when(t.last),
          ])}
          empty="No unmet searches in this period."
        />
      </Section>
    </div>
  );
}

// ── Sign-up sources ─────────────────────────────────────────────────────────────

interface AttrRow { key: string; signups: number; customers: number; ordered: number; orderRate: number | null }
interface AttrData { total: number; byChannel: AttrRow[]; bySource: AttrRow[]; byCampaign: AttrRow[] }

export function AttributionTab() {
  const [days, setDays] = useState(90);
  const { data, loading, error } = useApi<AttrData>(`/admin/data/attribution?days=${days}`);
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;
  const table = (rows: AttrRow[], first: string) => (
    <Table
      cols={[first, 'Sign-ups', 'Customers', 'Ordered', 'Order rate']}
      align={['left', 'right', 'right', 'right', 'right']}
      minWidth={520}
      rows={rows.map((r) => [r.key, num(r.signups), num(r.customers), num(r.ordered), pctFmt(r.orderRate)])}
      empty="Nothing in this period."
    />
  );
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>Recorded once when an account is created, from 14 Dec 2026; older accounts show &quot;not recorded&quot;. Channel comes from the request (website, app, admin). The website source and campaign come from the visitor&apos;s first landing (utm_source / utm_campaign, ?src= or the referring site) and only for visitors who accepted the cookie notice. App stores do not pass a source, so app sign-ups have a channel only. Ordered = customers with a paid order since.</Note>
      <Pills options={[30, 90, 365].map((d) => ({ key: d, label: `Last ${d}d` }))} value={days} onChange={setDays} />
      <Grid min={320}>
        <Section title="By channel" flush>{table(data.byChannel, 'Channel')}</Section>
        <Section title="By source" flush>{table(data.bySource, 'Source')}</Section>
      </Grid>
      <Section title="By campaign" flush>{table(data.byCampaign, 'Campaign')}</Section>
    </div>
  );
}
