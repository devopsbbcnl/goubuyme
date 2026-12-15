'use client';
/**
 * Insights → Data intelligence: what we collect, how sure it is, the KPIs it gives, and where the
 * gaps are. Nothing here is a guess: a figure we cannot compute shows "—" with the reason.
 */
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import {
  Bar, Btn, ClassTag, ErrorNote, Grid, Loading, Note, PageHead, Pills, Section, Stat, Table, Tabs, Tag,
  downloadCsv, fmtUnit, num, useApi, useStyles, when,
} from '@/components/intel/ui';
import { PricesTab, AvailabilityTab, SearchesTab, AttributionTab } from '@/components/intel/DataPhase2Tabs';

type TabKey = 'overview' | 'kpis' | 'events' | 'coverage' | 'quality' | 'prices' | 'availability' | 'searches' | 'attribution' | 'dictionary';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Overview' },
  { key: 'kpis', label: 'KPIs' },
  { key: 'events', label: 'Events' },
  { key: 'coverage', label: 'Coverage' },
  { key: 'quality', label: 'Data quality' },
  { key: 'prices', label: 'Price history' },
  { key: 'availability', label: 'Availability' },
  { key: 'searches', label: 'Unmet searches' },
  { key: 'attribution', label: 'Sign-up sources' },
  { key: 'dictionary', label: 'Dictionary' },
];

interface Run { id: string; mode: string; startedAt: string; finishedAt: string | null; scanned: number; inserted: number; error: string | null }
interface Overview {
  events: { total: number; backfilled: number; last7Days: number; byClassification: Record<string, number>; bySourceModule: Record<string, number> };
  catalog: { names: number; collector: number; appEvents: number; notCollected: number; silent: string[] };
  coverage: { domains: number; collected: number; partial: number; missing: number };
  quality: { checks: number; average: number | null; failing: number };
  runs: Run[];
}

export default function DataIntelligencePage() {
  const { user } = useAuth();
  const role = user?.role ?? '';
  const canCollect = role === 'SUPER_ADMIN' || role === 'OPERATIONS_ADMIN';
  const canExport = role === 'SUPER_ADMIN';
  const [tab, setTab] = useState<TabKey>('overview');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHead
        title="Data intelligence"
        sub="Every business event in one shape, the KPIs it gives, how sure each figure is, and what we do not collect yet."
      />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'overview' && <OverviewTab canCollect={canCollect} />}
      {tab === 'kpis' && <KpisTab canExport={canExport} />}
      {tab === 'events' && <EventsTab />}
      {tab === 'coverage' && <CoverageTab />}
      {tab === 'quality' && <QualityTab />}
      {tab === 'prices' && <PricesTab />}
      {tab === 'availability' && <AvailabilityTab />}
      {tab === 'searches' && <SearchesTab />}
      {tab === 'attribution' && <AttributionTab />}
      {tab === 'dictionary' && <DictionaryTab canExport={canExport} />}
    </div>
  );
}

// ── Overview ──────────────────────────────────────────────────────────────────

function OverviewTab({ canCollect }: { canCollect: boolean }) {
  const { T, muted } = useStyles();
  const { data, error, loading, reload } = useApi<Overview>('/admin/data/overview');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const collect = async (mode: 'live' | 'full') => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.post<{ message: string }>('/admin/data/collect', { mode });
      setMsg(r.message);
      reload();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;
  const running = data.runs.find((r) => !r.finishedAt);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {data.events.total === 0 && (
        <Note>No events yet. After deploying, run a full collection once: it reads every past order, account and ticket and fills the event log (marked backfilled). From then on it runs by itself every 10 minutes.</Note>
      )}
      <Grid>
        <Stat label="Events recorded" value={num(data.events.total)} hint={`${num(data.events.backfilled)} backfilled from history`} />
        <Stat label="Last 7 days" value={num(data.events.last7Days)} hint="By when they happened" />
        <Stat label="Event names" value={`${data.catalog.collector + data.catalog.appEvents} / ${data.catalog.names}`} hint={`${data.catalog.notCollected} not collected yet`} />
        <Stat label="Coverage" value={`${data.coverage.collected} collected`} hint={`${data.coverage.partial} partly · ${data.coverage.missing} missing`} />
        <Stat label="Data quality" value={data.quality.average == null ? '—' : `${data.quality.average}%`} hint={`${data.quality.failing} of ${data.quality.checks} checks find problems`} tone={data.quality.average != null && data.quality.average < 90 ? 'warn' : undefined} />
      </Grid>

      <Section
        title="Collector"
        sub="Reads the records' own timestamps every 10 minutes (last 3 hours of changes). Re-runs never duplicate."
        actions={canCollect ? (
          <>
            <Btn onClick={() => collect('live')} disabled={busy || !!running}>Collect now</Btn>
            <Btn kind="primary" onClick={() => collect('full')} disabled={busy || !!running} title="Reads every record; use once after deploying">Run a full collection</Btn>
          </>
        ) : undefined}
      >
        {msg && <div style={{ fontSize: 13, color: T.text, marginBottom: 12 }}>{msg}</div>}
        {running && <div style={{ fontSize: 13, color: T.warning, marginBottom: 12 }}>A {running.mode} collection started {when(running.startedAt)} is still running.</div>}
        <Table
          cols={['Started', 'Mode', 'Records read', 'New events', 'Result']}
          align={['left', 'left', 'right', 'right', 'left']}
          minWidth={520}
          rows={data.runs.map((r) => [
            when(r.startedAt), r.mode, num(r.scanned), num(r.inserted),
            r.error ? <Tag tone="bad" title={r.error}>failed</Tag> : r.finishedAt ? <Tag tone="good">done</Tag> : <Tag tone="warn">running</Tag>,
          ])}
          empty="Never run."
        />
      </Section>

      <Grid min={300}>
        <Section title="How sure the events are">
          {Object.entries(data.events.byClassification).length === 0 ? <div style={muted}>No events yet.</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {Object.entries(data.events.byClassification).sort((a, b) => b[1] - a[1]).map(([c, n]) => (
                <div key={c} style={{ display: 'grid', gridTemplateColumns: '110px 1fr 70px', gap: 10, alignItems: 'center' }}>
                  <ClassTag c={c} /><Bar value={n} max={data.events.total} /><span style={{ fontSize: 12, color: T.text, textAlign: 'right' }}>{num(n)}</span>
                </div>
              ))}
              <div style={{ ...muted, marginTop: 4 }}>Estimated = a time taken from the record&apos;s last change because no history exists (orders before the order log, ratings).</div>
            </div>
          )}
        </Section>
        <Section title="By area">
          {Object.entries(data.events.bySourceModule).length === 0 ? <div style={muted}>No events yet.</div> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {Object.entries(data.events.bySourceModule).sort((a, b) => b[1] - a[1]).map(([m, n]) => (
                <div key={m} style={{ display: 'grid', gridTemplateColumns: '110px 1fr 70px', gap: 10, alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: T.text }}>{m}</span><Bar value={n} max={data.events.total} /><span style={{ fontSize: 12, color: T.text, textAlign: 'right' }}>{num(n)}</span>
                </div>
              ))}
            </div>
          )}
        </Section>
      </Grid>

      {data.catalog.silent.length > 0 && (
        <Note>Collected but nothing recorded yet: {data.catalog.silent.join(', ')}. That is normal for things that have not happened yet (no tickets, no plan changes); check the source if it stays empty.</Note>
      )}
    </div>
  );
}

// ── KPIs ──────────────────────────────────────────────────────────────────────

interface Kpi { id: string; group: string; label: string; value: number | null; unit: string; formula: string; denominator: string | null; source: string; classification: string; note?: string }

function KpisTab({ canExport }: { canExport: boolean }) {
  const { T, card } = useStyles();
  const [days, setDays] = useState(30);
  const { data, error, loading } = useApi<{ kpis: Kpi[]; from: string; to: string }>(`/admin/data/kpis?days=${days}`);
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(() => {
    const m = new Map<string, Kpi[]>();
    for (const k of data?.kpis ?? []) m.set(k.group, [...(m.get(k.group) ?? []), k]);
    return [...m.entries()];
  }, [data]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <Pills options={[7, 30, 90, 365].map((d) => ({ key: d, label: `Last ${d}d` }))} value={days} onChange={setDays} />
        {canExport && <Btn onClick={() => downloadCsv(`/admin/data/export/kpis.csv?days=${days}`, `gobuyme-kpis-${days}d.csv`).catch((e) => alert(e.message))}>Export CSV</Btn>}
      </div>
      {loading && <Loading what="Working out the KPIs…" />}
      {error && <ErrorNote message={error} />}
      {groups.map(([g, list]) => (
        <div key={g}>
          <div style={{ fontSize: 12, fontWeight: 800, color: T.textSec, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: 8 }}>{g}</div>
          <Grid min={210}>
            {list.map((k) => (
              <div key={k.id} onClick={() => setOpen(open === k.id ? null : k.id)} style={{ ...card, padding: 14, cursor: 'pointer' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                  <span style={{ fontSize: 12, color: T.textSec, fontWeight: 600 }}>{k.label}</span>
                  <ClassTag c={k.classification} />
                </div>
                <div style={{ fontSize: 22, fontWeight: 800, color: k.value == null ? T.textMuted : T.text, marginTop: 6 }}>{fmtUnit(k.value, k.unit)}</div>
                {k.value == null && <div style={{ fontSize: 11, color: T.textMuted, marginTop: 4 }}>{k.note ?? `Nothing to measure in this period${k.denominator ? ` (no ${k.denominator.charAt(0).toLowerCase()}${k.denominator.slice(1)})` : ''}.`}</div>}
                {open === k.id && (
                  <div style={{ marginTop: 10, fontSize: 11, color: T.textSec, lineHeight: 1.55, borderTop: `1px solid ${T.border}`, paddingTop: 8 }}>
                    <div><b>Formula:</b> {k.formula}</div>
                    {k.denominator && <div><b>Out of:</b> {k.denominator}</div>}
                    <div><b>Source:</b> {k.source}</div>
                    {k.value != null && k.note && <div><b>Note:</b> {k.note}</div>}
                  </div>
                )}
              </div>
            ))}
          </Grid>
        </div>
      ))}
    </div>
  );
}

// ── Events ────────────────────────────────────────────────────────────────────

interface CatalogEntry { name: string; domain: string; description: string; version: number; source: string; classification: string; note: string; phase?: string | number; count: number; lastAt: string | null }
interface EventRow { id: string; name: string; occurredAt: string; actorType: string; entityType: string | null; entityId: string | null; state: string | null; classification: string; backfilled: boolean; properties: Record<string, unknown> | null }

function EventsTab() {
  const { T } = useStyles();
  const catalog = useApi<CatalogEntry[]>('/admin/data/events/catalog');
  const [name, setName] = useState('');
  const [page, setPage] = useState(1);
  const [log, setLog] = useState<{ rows: EventRow[]; total: number } | null>(null);
  const [loadingLog, setLoadingLog] = useState(false);

  const loadLog = async (n: string, p: number) => {
    setLoadingLog(true);
    try {
      const q = new URLSearchParams({ page: String(p), limit: '25' });
      if (n) q.set('name', n);
      const r = await api.get<{ data: EventRow[]; pagination: { total: number } }>(`/admin/data/events?${q}`);
      setLog({ rows: r.data, total: r.pagination.total });
    } catch {
      setLog({ rows: [], total: 0 });
    } finally {
      setLoadingLog(false);
    }
  };
  useEffect(() => { void loadLog(name, page); }, [name, page]);

  const sourceTag = (s: string) => s === 'collector' ? <Tag tone="good">collected</Tag> : s === 'app_events' ? <Tag tone="info">app analytics</Tag> : <Tag tone="warn">not yet</Tag>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Section title="Event catalogue" sub="Every event name we record. Names are never renamed; a change of meaning gets a new version." flush>
        {catalog.loading ? <div style={{ padding: 16 }}><Loading /></div> : (
          <Table
            cols={['Event', 'Area', 'What it means', 'Source', 'How sure', 'Count', 'Last']}
            align={['left', 'left', 'left', 'left', 'left', 'right', 'left']}
            minWidth={980}
            rows={(catalog.data ?? []).map((e) => [
              <span key="n" style={{ fontFamily: 'ui-monospace, monospace', color: T.text, cursor: e.source === 'collector' ? 'pointer' : 'default' }} onClick={() => e.source === 'collector' && (setName(e.name), setPage(1))}>{e.name}{e.version > 1 ? ` v${e.version}` : ''}</span>,
              e.domain,
              <span key="d">{e.description}<br /><span style={{ color: T.textMuted, fontSize: 11 }}>{e.note}{e.phase ? ` · phase ${e.phase}` : ''}</span></span>,
              sourceTag(e.source),
              <ClassTag key="c" c={e.classification} />,
              e.source === 'not_collected' ? '—' : num(e.count),
              e.lastAt ? when(e.lastAt) : '—',
            ])}
          />
        )}
      </Section>

      <Section
        title="Event log"
        sub="Newest first. Ids only: open the order or account from its own page."
        actions={(
          <select value={name} onChange={(e) => { setName(e.target.value); setPage(1); }} style={{ background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4, padding: '6px 8px', color: T.text, fontSize: 12, fontFamily: 'inherit' }}>
            <option value="">All events</option>
            {(catalog.data ?? []).filter((e) => e.source === 'collector').map((e) => <option key={e.name} value={e.name}>{e.name}</option>)}
          </select>
        )}
        flush
      >
        {loadingLog && !log ? <div style={{ padding: 16 }}><Loading /></div> : (
          <>
            <Table
              cols={['When', 'Event', 'Who', 'About', 'State', 'How sure', 'Details']}
              minWidth={900}
              rows={(log?.rows ?? []).map((r) => [
                when(r.occurredAt),
                <span key="n" style={{ fontFamily: 'ui-monospace, monospace', color: T.text }}>{r.name}</span>,
                r.actorType.toLowerCase(),
                r.entityType ? <span key="e" title={r.entityId ?? ''}>{r.entityType} {r.entityId?.slice(0, 8)}</span> : '—',
                r.state ?? '—',
                <span key="c"><ClassTag c={r.classification} />{r.backfilled ? <span style={{ fontSize: 10, color: T.textMuted }}> backfilled</span> : null}</span>,
                <span key="p" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11 }} title={r.properties ? JSON.stringify(r.properties) : ''}>
                  {r.properties ? Object.entries(r.properties).filter(([, v]) => v != null).slice(0, 4).map(([k, v]) => `${k}=${v}`).join(' ') : '—'}
                </span>,
              ])}
              empty="No events."
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 16px', fontSize: 12, color: T.textSec }}>
              <span>{num(log?.total ?? 0)} event(s)</span>
              <span style={{ display: 'flex', gap: 6 }}>
                <Btn onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Previous</Btn>
                <Btn onClick={() => setPage((p) => p + 1)} disabled={page * 25 >= (log?.total ?? 0)}>Next</Btn>
              </span>
            </div>
          </>
        )}
      </Section>
    </div>
  );
}

// ── Coverage ──────────────────────────────────────────────────────────────────

interface Domain { id: string; domain: string; source: string; owner: string; records: number | null; countLabel: string; tally: Record<string, number>; items: { item: string; status: string; where: string; note?: string; phase?: string | number }[] }

function CoverageTab() {
  const { T } = useStyles();
  const { data, loading, error } = useApi<Domain[]>('/admin/data/coverage');
  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  const statusTag = (s: string) => s === 'COLLECTED' ? <Tag tone="good">collected</Tag> : s === 'PARTIAL' ? <Tag tone="warn">partly</Tag> : <Tag tone="bad">not yet</Tag>;
  const phaseLabel = (p?: string | number) => p == null ? '' : p === 'later' ? 'later' : p === 'not_planned' ? 'not planned' : `phase ${p}`;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {(data ?? []).map((d) => (
        <Section key={d.id} title={d.domain} sub={`${d.source} · owner: ${d.owner} · ${d.records == null ? '—' : num(d.records)} ${d.countLabel}`} actions={<span style={{ fontSize: 12, color: T.textSec }}>{d.tally.COLLECTED} collected · {d.tally.PARTIAL} partly · {d.tally.MISSING} missing</span>} flush>
          <Table
            cols={['What', 'Status', 'Where it lives', 'Note']}
            minWidth={720}
            rows={d.items.map((i) => [
              <span key="i" style={{ color: T.text }}>{i.item}</span>,
              statusTag(i.status),
              <span key="w" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>{i.where}</span>,
              <span key="n">{i.note ?? ''}{i.phase != null ? <span style={{ color: T.textMuted }}>{i.note ? ' · ' : ''}{phaseLabel(i.phase)}</span> : null}</span>,
            ])}
          />
        </Section>
      ))}
    </div>
  );
}

// ── Quality ───────────────────────────────────────────────────────────────────

interface Check { id: string; dimension: string; area: string; label: string; problems: number; total: number; score: number | null; hint: string }

function QualityTab() {
  const { T } = useStyles();
  const { data, loading, error } = useApi<Check[]>('/admin/data/quality');
  if (loading) return <Loading what="Running the checks…" />;
  if (error) return <ErrorNote message={error} />;
  const tone = (s: number | null) => s == null ? 'neutral' : s >= 98 ? 'good' : s >= 90 ? 'warn' : 'bad';
  return (
    <Section title="Data quality checks" sub="Each check counts problem records out of the records it looks at. Read-only." flush>
      <Table
        cols={['Check', 'Kind', 'Area', 'Problems', 'Score', 'What to do']}
        align={['left', 'left', 'left', 'right', 'left', 'left']}
        minWidth={900}
        rows={(data ?? []).map((c) => [
          <span key="l" style={{ color: T.text, fontWeight: 600 }}>{c.label}</span>,
          c.dimension, c.area,
          `${num(c.problems)} / ${num(c.total)}`,
          c.score == null ? <Tag key="s">nothing to check</Tag> : <Tag key="s" tone={tone(c.score)}>{c.score}%</Tag>,
          <span key="h" style={{ fontSize: 11 }}>{c.hint}</span>,
        ])}
      />
    </Section>
  );
}

// ── Dictionary ────────────────────────────────────────────────────────────────

interface Model { model: string; table: string; description: string | null; fields: { name: string; type: string; required: boolean; unique: boolean; description: string | null; sensitivity: string }[] }

function DictionaryTab({ canExport }: { canExport: boolean }) {
  const { T, input } = useStyles();
  const { data, loading, error } = useApi<Model[]>('/admin/data/dictionary');
  const [q, setQ] = useState('');
  const models = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return data ?? [];
    return (data ?? []).map((m) => (m.model.toLowerCase().includes(s) || m.table.toLowerCase().includes(s) ? m : { ...m, fields: m.fields.filter((f) => f.name.toLowerCase().includes(s) || (f.description ?? '').toLowerCase().includes(s)) }))
      .filter((m) => m.fields.length > 0);
  }, [data, q]);
  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  const sens = (s: string) => s === 'restricted' ? <Tag tone="bad">restricted</Tag> : s === 'personal' ? <Tag tone="warn">personal</Tag> : <Tag>internal</Tag>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tables and fields" style={{ ...input, maxWidth: 360 }} />
        <span style={{ fontSize: 12, color: T.textSec }}>{models.length} table(s) · generated from the database schema</span>
        <span style={{ flex: 1 }} />
        {canExport && <Btn onClick={() => downloadCsv('/admin/data/export/dictionary.csv', 'gobuyme-data-dictionary.csv').catch((e) => alert(e.message))}>Export CSV</Btn>}
      </div>
      {models.slice(0, 60).map((m) => (
        <Section key={m.model} title={`${m.model} (${m.table})`} sub={m.description ?? undefined} flush>
          <Table
            cols={['Field', 'Type', 'Required', 'Sensitivity', 'Description']}
            minWidth={720}
            rows={m.fields.map((f) => [
              <span key="n" style={{ fontFamily: 'ui-monospace, monospace', color: T.text }}>{f.name}{f.unique ? ' 🔑' : ''}</span>,
              <span key="t" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>{f.type}</span>,
              f.required ? 'yes' : 'no',
              sens(f.sensitivity),
              <span key="d" style={{ fontSize: 11 }}>{f.description ?? ''}</span>,
            ])}
          />
        </Section>
      ))}
      {models.length > 60 && <Note>Showing 60 of {models.length} tables. Search to narrow it down.</Note>}
    </div>
  );
}
