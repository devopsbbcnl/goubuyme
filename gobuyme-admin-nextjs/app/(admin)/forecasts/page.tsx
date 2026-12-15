'use client';
/**
 * Insights → Forecasts. Simple, explainable rules on our own records; every forecast is checked
 * against what actually happened so each rule's accuracy is measured, not assumed.
 */
import { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { Btn, ErrorNote, Grid, Loading, Note, PageHead, Section, Stat, Table, Tabs, Tag, day, downloadCsv, num, useApi, useStyles, when } from '@/components/intel/ui';

type Kind = 'CHURN' | 'REORDER' | 'STOCKOUT' | 'DEMAND_ORDERS';
type TabKey = 'overview' | Kind | 'anomalies';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Accuracy' },
  { key: 'CHURN', label: 'Churn risk' },
  { key: 'REORDER', label: 'Next orders' },
  { key: 'STOCKOUT', label: 'Sell-outs' },
  { key: 'DEMAND_ORDERS', label: 'Order demand' },
  { key: 'anomalies', label: 'Anomalies' },
];
const KIND_LABEL: Record<string, string> = { REORDER: 'Next order', CHURN: 'Churn risk', STOCKOUT: 'Sell-out', DEMAND_ORDERS: 'Order demand (7 days)' };
const RULE: Record<string, string> = {
  REORDER: 'Last paid order + the customer\'s median gap between orders (2+ gaps), else everyone\'s median gap. Range: 25th–75th percentile. Not made when the customer is already overdue (churn risk covers that). Checked when they next order.',
  CHURN: 'Chance of no paid order in the next 60 days from how overdue the customer is against their usual gap: 10% up to the usual gap, rising to 90% at three times it. Checked after 60 days (or as soon as they order).',
  STOCKOUT: 'Days until stock runs out at the last 28 days\' sales rate (items that would sell out within 90 days). Checked when the stock reaches 0.',
  DEMAND_ORDERS: 'Paid orders next 7 days = average of the last four weeks, per state and nationally (needs 4 weeks of history). Checked by counting.',
};

interface AccRow { kind: string; modelVersion: string; open: number; resolved: number; expired: number; n: number; mae?: number; bias?: number; insideRange?: number; brier?: number; hitRate?: number; mape?: number | null }
interface Overview { accuracy: AccRow[]; lastRunAt: string | null; versions: Record<string, string> }

export default function ForecastsPage() {
  const { user } = useAuth();
  const canRun = user?.role === 'SUPER_ADMIN' || user?.role === 'OPERATIONS_ADMIN';
  const canExport = user?.role === 'SUPER_ADMIN';
  const [tab, setTab] = useState<TabKey>('overview');
  const ov = useApi<Overview>('/admin/forecasts/overview');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api.post<{ data: { made: Record<string, number>; skipped: Record<string, string> } }>('/admin/forecasts/run', {});
      const made = Object.entries(r.data.made).map(([k, v]) => `${KIND_LABEL[k] ?? k} ${v}`).join(', ') || 'nothing new';
      const skipped = Object.values(r.data.skipped).join(' ');
      setMsg(`Made: ${made}.${skipped ? ` ${skipped}` : ''}`);
      ov.reload();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHead
        title="Forecasts"
        sub="Simple rules on our own records, each checked against what happened. Forecasts are made every morning at 04:00; a new rule runs alongside the old one until its recorded accuracy is better."
        actions={<>
          {canRun && <Btn onClick={run} disabled={busy}>{busy ? 'Working…' : 'Check and forecast now'}</Btn>}
          {canExport && <Btn onClick={() => downloadCsv('/admin/forecasts/export/predictions.csv', 'gobuyme-predictions.csv').catch((e) => setMsg(e.message))}>Export CSV</Btn>}
        </>}
      />
      {msg && <Note>{msg}</Note>}
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'overview' && <AccuracyTab data={ov.data} loading={ov.loading} error={ov.error} />}
      {(tab === 'CHURN' || tab === 'REORDER' || tab === 'STOCKOUT' || tab === 'DEMAND_ORDERS') && <KindTab kind={tab} />}
      {tab === 'anomalies' && <AnomaliesTab />}
    </div>
  );
}

function AccuracyTab({ data, loading, error }: { data: Overview | null; loading: boolean; error: string | null }) {
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  if (!data) return null;
  const fig = (r: AccRow) => {
    if (r.n === 0) return 'Not checked yet';
    if (r.kind === 'CHURN') return `Brier ${r.brier} · right ${r.hitRate}% of the time`;
    if (r.kind === 'DEMAND_ORDERS') return `Off by ${r.mape ?? '—'}% on average · bias ${r.bias}`;
    return `Off by ${r.mae} days on average · bias ${r.bias} · ${r.insideRange}% inside the range`;
  };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {data.accuracy.length === 0 && <Note>No forecasts yet. They start the morning after deploying (or press &quot;Check and forecast now&quot;), and gain accuracy figures as outcomes arrive: next orders and sell-outs as they happen, churn after 60 days, demand after 7.</Note>}
      <Section title="How good each rule has been" sub={`Last forecast ${when(data.lastRunAt)}. Bias above 0 means things happen later (or more) than forecast. Brier: 0 is perfect, 0.25 is a coin toss.`} flush>
        <Table
          cols={['Forecast', 'Rule version', 'Open', 'Checked', 'Expired', 'Accuracy']}
          align={['left', 'left', 'right', 'right', 'right', 'left']}
          rows={data.accuracy.map((r) => [KIND_LABEL[r.kind] ?? r.kind, <span key="v" style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>{r.modelVersion}</span>, num(r.open), num(r.resolved), num(r.expired), fig(r)])}
          empty="Nothing yet."
        />
      </Section>
      <Grid min={260}>
        {Object.entries(RULE).map(([k, v]) => <Section key={k} title={KIND_LABEL[k]} sub={data.versions[k]}><div style={{ fontSize: 12, lineHeight: 1.55 }}>{v}</div></Section>)}
      </Grid>
    </div>
  );
}

interface Pred {
  id: string; kind: string; subjectType: string; subjectId: string; subjectName: string; forecastAt: string; periodEnd: string; predictedValue: number; predictedDate: string | null;
  lowValue: number | null; highValue: number | null; confidence: number | null; inputs: Record<string, unknown> | null; status: string; actualValue: number | null; error: number | null; resolvedAt: string | null;
}

function KindTab({ kind }: { kind: Kind }) {
  const { T } = useStyles();
  const open = useApi<Pred[]>(`/admin/forecasts/latest?kind=${kind}`);
  const done = useApi<Pred[]>(`/admin/forecasts/resolved?kind=${kind}`);
  const who = (p: Pred) => p.subjectType === 'customer'
    ? <a key="w" href={`/crm/profiles/${p.subjectId}`} style={{ color: T.primary, textDecoration: 'none' }}>{p.subjectName}</a>
    : <span key="w" style={{ color: T.text }}>{p.subjectName}</span>;
  const value = (p: Pred, v: number | null) => v == null ? '—' : kind === 'CHURN' ? `${Math.round(v * 100)}%` : kind === 'DEMAND_ORDERS' ? num(v, 1) : `${num(v, 1)} days`;
  const conf = (c: number | null) => c == null ? '—' : <Tag tone={c >= 0.6 ? 'good' : c >= 0.3 ? 'info' : 'warn'}>{c >= 0.6 ? 'more history' : c >= 0.3 ? 'some history' : 'little history'}</Tag>;
  const openCols = kind === 'DEMAND_ORDERS' ? ['State', 'Next 7 days', 'Range', 'Last 4 weeks', 'Made'] : kind === 'CHURN' ? ['Customer', 'Chance of not ordering in 60 days', 'Days since last order', 'Usual gap (days)', 'History', 'Made'] : ['Subject', 'Forecast', 'Range', 'Expected', 'History', 'Made'];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>{RULE[kind]}{kind === 'CHURN' && ' Use it to decide who to win back (CRM → Marketing automations); it is a flag, not a verdict on a customer.'}</Note>
      <Section title={kind === 'CHURN' ? 'Highest risk first' : kind === 'DEMAND_ORDERS' ? 'Busiest first' : 'Soonest first'} sub="Each subject's latest open forecast." flush>
        {open.loading ? <div style={{ padding: 16 }}><Loading /></div> : open.error ? <ErrorNote message={open.error} /> : (
          <Table
            cols={openCols}
            minWidth={760}
            rows={(open.data ?? []).map((p) => kind === 'DEMAND_ORDERS'
              ? [who(p), num(p.predictedValue, 1), `${num(p.lowValue)}–${num(p.highValue)}`, ((p.inputs?.last4Weeks as number[]) ?? []).join(' · '), day(p.forecastAt)]
              : kind === 'CHURN'
                ? [who(p), <Tag key="c" tone={p.predictedValue >= 0.7 ? 'bad' : p.predictedValue >= 0.4 ? 'warn' : 'good'}>{value(p, p.predictedValue)}</Tag>, num(p.inputs?.daysSinceLast as number, 1), num(p.inputs?.typicalGapDays as number, 1), conf(p.confidence), day(p.forecastAt)]
                : [who(p), value(p, p.predictedValue), `${num(p.lowValue, 1)}–${num(p.highValue, 1)} days`, day(p.predictedDate), conf(p.confidence), day(p.forecastAt)])}
            empty="No open forecasts of this kind."
          />
        )}
      </Section>
      <Section title="Checked against what happened" flush>
        {done.loading ? <div style={{ padding: 16 }}><Loading /></div> : (
          <Table
            cols={['Made', 'Subject', 'Forecast', 'What happened', 'Error', 'Status']}
            minWidth={700}
            rows={(done.data ?? []).map((p) => [
              day(p.forecastAt), p.subjectType === 'customer' ? <a key="s" href={`/crm/profiles/${p.subjectId}`} style={{ color: T.primary, textDecoration: 'none' }}>customer</a> : p.subjectId === 'all' ? 'Nigeria' : p.subjectType === 'state' ? p.subjectId : p.subjectType,
              value(p, p.predictedValue),
              p.status === 'EXPIRED' ? '—' : kind === 'CHURN' ? (p.actualValue === 1 ? 'Did not order' : 'Ordered') : value(p, p.actualValue),
              p.error == null ? '—' : num(p.error, 2), <Tag key="t" tone={p.status === 'RESOLVED' ? 'good' : 'neutral'}>{p.status.toLowerCase()}</Tag>,
            ])}
            empty="None checked yet."
          />
        )}
      </Section>
    </div>
  );
}

interface Anomaly { key: string; type: string; title: string; detail: string; severity: 'high' | 'medium'; at: string }

function AnomaliesTab() {
  const { T } = useStyles();
  const { data, loading, error } = useApi<Anomaly[]>('/admin/forecasts/anomalies');
  if (loading) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>Worked out now: price changes of 30%+ this week, vendors who missed or rejected 3+ orders this week, payment failures in the last 24 hours at twice the usual rate, and a state&apos;s orders yesterday under half its usual day. Flags to look at, not findings.</Note>
      <Grid>
        <Stat label="Flags" value={num((data ?? []).length)} />
        <Stat label="High" value={num((data ?? []).filter((a) => a.severity === 'high').length)} tone={(data ?? []).some((a) => a.severity === 'high') ? 'bad' : undefined} />
      </Grid>
      <Section title="Anomalies" flush>
        <Table
          cols={['', 'What', 'Detail', 'When']}
          minWidth={640}
          rows={(data ?? []).map((a) => [
            <Tag key="s" tone={a.severity === 'high' ? 'bad' : 'warn'}>{a.severity}</Tag>,
            <span key="t" style={{ color: T.text, fontWeight: 600 }}>{a.title}</span>, a.detail, when(a.at),
          ])}
          empty="Nothing unusual right now."
        />
      </Section>
    </div>
  );
}
