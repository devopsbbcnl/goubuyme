'use client';
/**
 * Market intelligence: the tabs that record things (datasets and figures, market-size models,
 * opportunities, marketing spend). Changes are OPERATIONS-only and audited on the server.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import {
  Btn, ErrorNote, Field, Grid, Loading, Modal, Note, Pills, Section, Stat, Table, Tag,
  day, downloadCsv, naira, num, pctFmt, useApi, useStyles, when,
} from './ui';

export const STREAM_LABEL: Record<string, string> = {
  VENDOR_COMMISSION: 'Vendor commission', DELIVERY_FEES: 'Delivery fees', PROMOTED_LISTINGS: 'Promoted listings',
  ADVERTISING: 'Advertising', SUBSCRIPTIONS: 'Subscriptions', LOGISTICS_SERVICES: 'Logistics services',
};
export const SEGMENT_LABEL: Record<string, string> = {
  ALL_CONSUMERS: 'All consumers', URBAN_HOUSEHOLDS: 'Urban households', STUDENTS: 'Students', WORKING_PROFESSIONALS: 'Working professionals',
  OFFICES: 'Offices', RESTAURANTS: 'Restaurants', SUPERMARKETS: 'Supermarkets', PHARMACIES: 'Pharmacies', BAKERIES: 'Bakeries',
  DRINKS_SELLERS: 'Drinks sellers', BUTCHERS: 'Butchers', GAS_RETAILERS: 'Gas retailers', DELIVERY_RIDERS: 'Delivery riders',
};
const opt = (m: Record<string, string>) => Object.entries(m).map(([k, v]) => <option key={k} value={k}>{v}</option>);

/** A small form state helper: values, a setter per field, saving and an error. */
function useForm<T extends Record<string, unknown>>(initial: T) {
  const [v, setV] = useState<T>(initial);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof T) => (e: { target: { value: string } }) => setV((p) => ({ ...p, [k]: e.target.value }));
  const run = async (fn: () => Promise<unknown>, done: () => void) => {
    setBusy(true);
    setErr(null);
    try { await fn(); done(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return { v, setV, set, err, busy, run };
}

function Row({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>{children}</div>;
}

const numOrNull = (s: unknown) => (s === '' || s == null ? null : Number(s));
const dateOrNull = (s: unknown) => (s ? new Date(String(s)).toISOString() : null);

// ── Datasets ──────────────────────────────────────────────────────────────────

interface Point { id: string; datasetId: string; metric: string; geoLevel: string; geography: string; value: number; unit: string; period: string; notes: string | null }
interface Dataset {
  id: string; name: string; publisher: string; originalSource: string | null; url: string | null; publishedAt: string | null; periodStart: string | null; periodEnd: string | null;
  coverage: string; populationCovered: string | null; methodology: string | null; units: string | null; updateFrequency: string | null; licence: string | null;
  reliability: string; limitations: string | null; createdAt: string; points: Point[];
}

export function DatasetsTab({ canEdit }: { canEdit: boolean }) {
  const { T } = useStyles();
  const { data, loading, error, reload } = useApi<Dataset[]>('/admin/market/datasets');
  const [editing, setEditing] = useState<Dataset | 'new' | null>(null);
  const [addingTo, setAddingTo] = useState<{ ds: Dataset; point?: Point } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const del = async (path: string) => {
    if (!confirm('Delete this? It cannot be undone.')) return;
    try { await api.del(path); reload(); } catch (e) { setMsg((e as Error).message); }
  };
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  const relTone = (r: string) => (r === 'HIGH' ? 'good' : r === 'MEDIUM' ? 'info' : r === 'LOW' ? 'warn' : 'neutral');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>Record the published source first (who published it, from what, when, what it covers, how reliable, what it cannot tell us), then its figures. Figures here are always External. A dataset with figures cannot be deleted, and a figure a model uses cannot be deleted.</Note>
      {msg && <ErrorNote message={msg} />}
      {canEdit && <div><Btn kind="primary" onClick={() => setEditing('new')}>Record a dataset</Btn></div>}
      {(data ?? []).length === 0 && <Note>No datasets recorded yet.</Note>}
      {(data ?? []).map((d) => (
        <Section
          key={d.id}
          title={d.name}
          sub={<>{d.publisher}{d.originalSource ? ` · from ${d.originalSource}` : ''} · {d.coverage}{d.publishedAt ? ` · published ${day(d.publishedAt)}` : ''} · <Tag tone={relTone(d.reliability)}>{d.reliability.toLowerCase()} reliability</Tag>{d.url && <> · <a href={d.url} target="_blank" rel="noreferrer" style={{ color: T.primary }}>source</a></>}</>}
          actions={canEdit ? (
            <>
              <Btn onClick={() => setAddingTo({ ds: d })}>Add figure</Btn>
              <Btn onClick={() => setEditing(d)}>Edit</Btn>
              <Btn kind="danger" onClick={() => del(`/admin/market/datasets/${d.id}`)}>Delete</Btn>
            </>
          ) : undefined}
          flush
        >
          {(d.limitations || d.methodology) && <div style={{ padding: '10px 16px', fontSize: 12, color: T.textSec }}>{d.methodology && <div><b>Method:</b> {d.methodology}</div>}{d.limitations && <div><b>Limitations:</b> {d.limitations}</div>}</div>}
          <Table
            cols={['Metric', 'Place', 'Value', 'Unit', 'Period', 'Notes', '']}
            align={['left', 'left', 'right', 'left', 'left', 'left', 'right']}
            minWidth={760}
            rows={d.points.map((p) => [
              <span key="m" style={{ fontFamily: 'ui-monospace, monospace', color: T.text }}>{p.metric}</span>,
              `${p.geography} (${p.geoLevel.toLowerCase()})`, num(p.value, 2), p.unit, p.period, p.notes ?? '',
              canEdit ? <span key="a" style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}><Btn onClick={() => setAddingTo({ ds: d, point: p })}>Edit</Btn><Btn kind="danger" onClick={() => del(`/admin/market/points/${p.id}`)}>Delete</Btn></span> : '',
            ])}
            empty="No figures yet."
          />
        </Section>
      ))}
      {editing && <DatasetForm ds={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {addingTo && <PointForm ds={addingTo.ds} point={addingTo.point} onClose={() => setAddingTo(null)} onSaved={() => { setAddingTo(null); reload(); }} />}
    </div>
  );
}

function DatasetForm({ ds, onClose, onSaved }: { ds: Dataset | null; onClose: () => void; onSaved: () => void }) {
  const { input } = useStyles();
  const f = useForm({
    name: ds?.name ?? '', publisher: ds?.publisher ?? '', originalSource: ds?.originalSource ?? '', url: ds?.url ?? '',
    publishedAt: ds?.publishedAt?.slice(0, 10) ?? '', periodStart: ds?.periodStart?.slice(0, 10) ?? '', periodEnd: ds?.periodEnd?.slice(0, 10) ?? '',
    coverage: ds?.coverage ?? '', populationCovered: ds?.populationCovered ?? '', methodology: ds?.methodology ?? '', units: ds?.units ?? '',
    updateFrequency: ds?.updateFrequency ?? '', licence: ds?.licence ?? '', reliability: ds?.reliability ?? 'UNKNOWN', limitations: ds?.limitations ?? '',
  });
  const save = () => f.run(async () => {
    const body = { ...f.v, publishedAt: dateOrNull(f.v.publishedAt), periodStart: dateOrNull(f.v.periodStart), periodEnd: dateOrNull(f.v.periodEnd) };
    if (ds) await api.patch(`/admin/market/datasets/${ds.id}`, body); else await api.post('/admin/market/datasets', body);
  }, onSaved);
  return (
    <Modal title={ds ? 'Edit dataset' : 'Record a dataset'} onClose={onClose}>
      <Row>
        <Field label="Name"><input style={input} value={f.v.name} onChange={f.set('name')} placeholder="2022 Nigeria Demographic and Health Survey" /></Field>
        <Field label="Publisher"><input style={input} value={f.v.publisher} onChange={f.set('publisher')} placeholder="National Bureau of Statistics" /></Field>
      </Row>
      <Row>
        <Field label="Original source" hint="If the publisher took it from someone else"><input style={input} value={f.v.originalSource} onChange={f.set('originalSource')} /></Field>
        <Field label="Link"><input style={input} value={f.v.url} onChange={f.set('url')} placeholder="https://" /></Field>
      </Row>
      <Row>
        <Field label="Published"><input type="date" style={input} value={f.v.publishedAt} onChange={f.set('publishedAt')} /></Field>
        <Field label="Covers from"><input type="date" style={input} value={f.v.periodStart} onChange={f.set('periodStart')} /></Field>
        <Field label="Covers to"><input type="date" style={input} value={f.v.periodEnd} onChange={f.set('periodEnd')} /></Field>
      </Row>
      <Row>
        <Field label="Coverage" hint="Where and who"><input style={input} value={f.v.coverage} onChange={f.set('coverage')} placeholder="Nigeria, all 36 states + FCT" /></Field>
        <Field label="Population covered"><input style={input} value={f.v.populationCovered} onChange={f.set('populationCovered')} /></Field>
      </Row>
      <Field label="Methodology"><textarea style={{ ...input, minHeight: 60 }} value={f.v.methodology} onChange={f.set('methodology')} /></Field>
      <Row>
        <Field label="Units"><input style={input} value={f.v.units} onChange={f.set('units')} /></Field>
        <Field label="Updated"><input style={input} value={f.v.updateFrequency} onChange={f.set('updateFrequency')} placeholder="Every 5 years" /></Field>
        <Field label="Licence"><input style={input} value={f.v.licence} onChange={f.set('licence')} /></Field>
        <Field label="Reliability"><select style={input} value={f.v.reliability} onChange={f.set('reliability')}><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option><option value="UNKNOWN">Unknown</option></select></Field>
      </Row>
      <Field label="Limitations" hint="What it cannot tell us: age, sample size, gaps"><textarea style={{ ...input, minHeight: 60 }} value={f.v.limitations} onChange={f.set('limitations')} /></Field>
      {f.err && <ErrorNote message={f.err} />}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save} disabled={f.busy}>Save</Btn></div>
    </Modal>
  );
}

function PointForm({ ds, point, onClose, onSaved }: { ds: Dataset; point?: Point; onClose: () => void; onSaved: () => void }) {
  const { input } = useStyles();
  const f = useForm({
    metric: point?.metric ?? '', geoLevel: point?.geoLevel ?? 'COUNTRY', geography: point?.geography ?? 'Nigeria',
    value: point ? String(point.value) : '', unit: point?.unit ?? '', period: point?.period ?? '', notes: point?.notes ?? '',
  });
  const save = () => f.run(async () => {
    const body = { ...f.v, value: Number(f.v.value) };
    if (point) await api.patch(`/admin/market/points/${point.id}`, body); else await api.post(`/admin/market/datasets/${ds.id}/points`, body);
  }, onSaved);
  return (
    <Modal title={`${point ? 'Edit' : 'Add'} a figure: ${ds.name}`} onClose={onClose} width={560}>
      <Row>
        <Field label="Metric" hint="lower_snake_case, e.g. households, urban_population, food_spend_per_household_year"><input style={input} value={f.v.metric} onChange={f.set('metric')} /></Field>
        <Field label="Period" hint="The year the figure describes"><input style={input} value={f.v.period} onChange={f.set('period')} placeholder="2024" /></Field>
      </Row>
      <Row>
        <Field label="Level"><select style={input} value={f.v.geoLevel} onChange={f.set('geoLevel')}><option value="COUNTRY">Country</option><option value="STATE">State</option><option value="CITY">City</option></select></Field>
        <Field label="Place" hint="Nigeria · Lagos · Lagos/Ikeja"><input style={input} value={f.v.geography} onChange={f.set('geography')} /></Field>
      </Row>
      <Row>
        <Field label="Value"><input style={input} inputMode="decimal" value={f.v.value} onChange={f.set('value')} /></Field>
        <Field label="Unit"><input style={input} value={f.v.unit} onChange={f.set('unit')} placeholder="households, ₦ per year, %" /></Field>
      </Row>
      <Field label="Notes"><input style={input} value={f.v.notes} onChange={f.set('notes')} placeholder="Table and page in the report" /></Field>
      {point && <Note>Changing a figure marks any model built on it as not checked.</Note>}
      {f.err && <ErrorNote message={f.err} />}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save} disabled={f.busy}>Save</Btn></div>
    </Modal>
  );
}

// ── Models ────────────────────────────────────────────────────────────────────

interface CitedPoint extends Point { dataset: { name: string; publisher: string; reliability: string } }
interface Model {
  id: string; name: string; segment: string; stream: string; geoLevel: string; geography: string; year: number; unitLabel: string;
  units: number; unitsPointId: string | null; unitsAssumption: string | null; valuePerUnit: number; valuePointId: string | null; valueAssumption: string | null;
  serviceableShare: number; serviceableReason: string; obtainableShare: number; obtainableReason: string; horizonYears: number;
  methodology: string | null; confidence: string; lastValidatedAt: string | null;
  figures: { tam: number; sam: number; som: number; basis: string };
  penetration: { ours: number | null; share: number | null; note: string };
  unitsPoint: CitedPoint | null; valuePoint: CitedPoint | null;
}

export function ModelsTab({ canEdit, canExport }: { canEdit: boolean; canExport: boolean }) {
  const { T } = useStyles();
  const { data, loading, error, reload } = useApi<Model[]>('/admin/market/models');
  const [editing, setEditing] = useState<Model | 'new' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); reload(); } catch (e) { setMsg((e as Error).message); } };
  if (loading && !data) return <Loading />;
  if (error) return <ErrorNote message={error} />;
  const basisTag = (b: string) => b === 'EXTERNAL' ? <Tag tone="good">sourced</Tag> : b === 'PARTLY_ASSUMED' ? <Tag tone="warn">partly assumed</Tag> : <Tag tone="bad">assumed</Tag>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>
        <b>TAM</b> = units × annual ₦ per unit · <b>SAM</b> = TAM × serviceable share · <b>SOM</b> = SAM × obtainable share over the horizon.
        One model per segment × revenue stream × place × year. Each input cites a recorded figure or carries a written assumption; editing a model clears &quot;checked&quot;.
        The summary adds up country-level models only (latest year), so state models never double count.
      </Note>
      {msg && <ErrorNote message={msg} />}
      <div style={{ display: 'flex', gap: 8 }}>
        {canEdit && <Btn kind="primary" onClick={() => setEditing('new')}>New model</Btn>}
        {canExport && <Btn onClick={() => downloadCsv('/admin/market/export/models.csv', 'gobuyme-market-models.csv').catch((e) => setMsg(e.message))}>Export CSV</Btn>}
      </div>
      {(data ?? []).length === 0 && <Note>No models yet. Record a dataset first, then build a model on its figures.</Note>}
      {(data ?? []).map((m) => (
        <Section
          key={m.id}
          title={m.name}
          sub={<>{SEGMENT_LABEL[m.segment]} · {STREAM_LABEL[m.stream]} · {m.geography} ({m.geoLevel.toLowerCase()}) · {m.year} · {basisTag(m.figures.basis)} · confidence {m.confidence.toLowerCase()} · {m.lastValidatedAt ? <Tag tone="good">checked {day(m.lastValidatedAt)}</Tag> : <Tag tone="warn">not checked</Tag>}</>}
          actions={canEdit ? (
            <>
              {!m.lastValidatedAt && <Btn onClick={() => act(() => api.post(`/admin/market/models/${m.id}/validate`, {}))}>Mark checked</Btn>}
              <Btn onClick={() => setEditing(m)}>Edit</Btn>
              <Btn kind="danger" onClick={() => confirm('Delete this model?') && act(() => api.del(`/admin/market/models/${m.id}`))}>Delete</Btn>
            </>
          ) : undefined}
        >
          <Grid min={150}>
            <Stat label="TAM a year" value={naira(m.figures.tam)} />
            <Stat label="SAM a year" value={naira(m.figures.sam)} hint={`${pctFmt(m.serviceableShare * 100, 0)} of TAM`} />
            <Stat label={`SOM in ${m.horizonYears} yrs`} value={naira(m.figures.som)} hint={`${pctFmt(m.obtainableShare * 100, 0)} of SAM`} />
            <Stat label="Our penetration" value={m.penetration.share == null ? '—' : `${m.penetration.share}%`} hint={m.penetration.ours == null ? m.penetration.note : `${num(m.penetration.ours)} of ${num(m.units)} ${m.unitLabel}`} />
          </Grid>
          <div style={{ fontSize: 12, color: T.textSec, lineHeight: 1.6, marginTop: 12 }}>
            <div><b>Units:</b> {num(m.units)} {m.unitLabel}: {m.unitsPoint ? `${m.unitsPoint.dataset.publisher}, ${m.unitsPoint.dataset.name} (${m.unitsPoint.metric}, ${m.unitsPoint.geography}, ${m.unitsPoint.period})` : <i>assumption: {m.unitsAssumption}</i>}</div>
            <div><b>₦ per unit a year:</b> {naira(m.valuePerUnit)}: {m.valuePoint ? `${m.valuePoint.dataset.publisher}, ${m.valuePoint.dataset.name} (${m.valuePoint.metric}, ${m.valuePoint.period})` : <i>assumption: {m.valueAssumption}</i>}</div>
            <div><b>Serviceable:</b> {m.serviceableReason}</div>
            <div><b>Obtainable:</b> {m.obtainableReason}</div>
            {m.penetration.ours != null && <div style={{ color: T.textMuted }}>{m.penetration.note}</div>}
          </div>
        </Section>
      ))}
      {editing && <ModelForm model={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

function ModelForm({ model, onClose, onSaved }: { model: Model | null; onClose: () => void; onSaved: () => void }) {
  const { input, T } = useStyles();
  const ds = useApi<Dataset[]>('/admin/market/datasets');
  const points = useMemo(() => (ds.data ?? []).flatMap((d) => d.points.map((p) => ({ ...p, label: `${p.metric} · ${p.geography} · ${p.period} = ${p.value.toLocaleString()} ${p.unit} (${d.publisher})` }))), [ds.data]);
  const f = useForm({
    name: model?.name ?? '', segment: model?.segment ?? 'ALL_CONSUMERS', stream: model?.stream ?? 'VENDOR_COMMISSION', geoLevel: model?.geoLevel ?? 'COUNTRY',
    geography: model?.geography ?? 'Nigeria', year: String(model?.year ?? new Date().getFullYear()), unitLabel: model?.unitLabel ?? '',
    units: model ? String(model.units) : '', unitsPointId: model?.unitsPointId ?? '', unitsAssumption: model?.unitsAssumption ?? '',
    valuePerUnit: model ? String(model.valuePerUnit) : '', valuePointId: model?.valuePointId ?? '', valueAssumption: model?.valueAssumption ?? '',
    serviceablePct: model ? String(Math.round(model.serviceableShare * 1000) / 10) : '', serviceableReason: model?.serviceableReason ?? '',
    obtainablePct: model ? String(Math.round(model.obtainableShare * 1000) / 10) : '', obtainableReason: model?.obtainableReason ?? '',
    horizonYears: String(model?.horizonYears ?? 3), methodology: model?.methodology ?? '', confidence: model?.confidence ?? 'LOW',
  });
  const pick = (key: 'unitsPointId' | 'valuePointId', numKey: 'units' | 'valuePerUnit') => (e: { target: { value: string } }) => {
    const p = points.find((x) => x.id === e.target.value);
    f.setV((prev) => ({ ...prev, [key]: e.target.value, ...(p ? { [numKey]: String(p.value) } : {}) }));
  };
  const units = Number(f.v.units) || 0;
  const vpu = Number(f.v.valuePerUnit) || 0;
  const tam = units * vpu;
  const sam = tam * ((Number(f.v.serviceablePct) || 0) / 100);
  const som = sam * ((Number(f.v.obtainablePct) || 0) / 100);
  const save = () => f.run(async () => {
    const body = {
      ...f.v, year: Number(f.v.year), units: numOrNull(f.v.units), valuePerUnit: numOrNull(f.v.valuePerUnit), horizonYears: Number(f.v.horizonYears),
      serviceableShare: (Number(f.v.serviceablePct) || 0) / 100, obtainableShare: (Number(f.v.obtainablePct) || 0) / 100,
      unitsPointId: f.v.unitsPointId || null, valuePointId: f.v.valuePointId || null,
    };
    delete (body as Record<string, unknown>).serviceablePct;
    delete (body as Record<string, unknown>).obtainablePct;
    if (model) await api.patch(`/admin/market/models/${model.id}`, body); else await api.post('/admin/market/models', body);
  }, onSaved);
  return (
    <Modal title={model ? 'Edit market model' : 'New market model'} onClose={onClose} width={760}>
      <Row>
        <Field label="Name"><input style={input} value={f.v.name} onChange={f.set('name')} placeholder="Urban households · commission · Nigeria 2026" /></Field>
        <Field label="Segment"><select style={input} value={f.v.segment} onChange={f.set('segment')}>{opt(SEGMENT_LABEL)}</select></Field>
        <Field label="Revenue stream"><select style={input} value={f.v.stream} onChange={f.set('stream')}>{opt(STREAM_LABEL)}</select></Field>
      </Row>
      <Row>
        <Field label="Level"><select style={input} value={f.v.geoLevel} onChange={f.set('geoLevel')}><option value="COUNTRY">Country</option><option value="STATE">State</option><option value="CITY">City</option></select></Field>
        <Field label="Place"><input style={input} value={f.v.geography} onChange={f.set('geography')} /></Field>
        <Field label="Year"><input style={input} inputMode="numeric" value={f.v.year} onChange={f.set('year')} /></Field>
      </Row>
      <div style={{ fontSize: 13, fontWeight: 800, color: T.text, marginTop: 4 }}>Units</div>
      <Row>
        <Field label="What a unit is"><input style={input} value={f.v.unitLabel} onChange={f.set('unitLabel')} placeholder="urban households" /></Field>
        <Field label="From a recorded figure"><select style={input} value={f.v.unitsPointId} onChange={pick('unitsPointId', 'units')}><option value="">No figure: write the assumption</option>{points.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
        <Field label="Number of units"><input style={input} inputMode="decimal" value={f.v.units} onChange={f.set('units')} /></Field>
      </Row>
      {!f.v.unitsPointId && <Field label="Assumption for the number of units" hint="Where the number comes from and why it is reasonable"><textarea style={{ ...input, minHeight: 50 }} value={f.v.unitsAssumption} onChange={f.set('unitsAssumption')} /></Field>}
      <div style={{ fontSize: 13, fontWeight: 800, color: T.text, marginTop: 4 }}>Annual ₦ per unit for this stream</div>
      <Row>
        <Field label="From a recorded figure"><select style={input} value={f.v.valuePointId} onChange={pick('valuePointId', 'valuePerUnit')}><option value="">No figure: write the assumption</option>{points.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
        <Field label="₦ per unit a year" hint="What GoBuyMe could earn per unit, not what the unit spends"><input style={input} inputMode="decimal" value={f.v.valuePerUnit} onChange={f.set('valuePerUnit')} /></Field>
      </Row>
      {!f.v.valuePointId && <Field label="Assumption for the value" hint="E.g. food delivered a year × our commission rate, with where each number comes from"><textarea style={{ ...input, minHeight: 50 }} value={f.v.valueAssumption} onChange={f.set('valueAssumption')} /></Field>}
      <Row>
        <Field label="Serviceable share %"><input style={input} inputMode="decimal" value={f.v.serviceablePct} onChange={f.set('serviceablePct')} /></Field>
        <Field label="Obtainable share % (of SAM)"><input style={input} inputMode="decimal" value={f.v.obtainablePct} onChange={f.set('obtainablePct')} /></Field>
        <Field label="Horizon (years)"><input style={input} inputMode="numeric" value={f.v.horizonYears} onChange={f.set('horizonYears')} /></Field>
        <Field label="Confidence"><select style={input} value={f.v.confidence} onChange={f.set('confidence')}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option></select></Field>
      </Row>
      <Field label="Why this serviceable share" hint="Cities we deliver in, delivery radius, vendor coverage, regulation"><textarea style={{ ...input, minHeight: 50 }} value={f.v.serviceableReason} onChange={f.set('serviceableReason')} /></Field>
      <Field label="Why this obtainable share" hint="Marketing budget, rider capacity, competitors, partners"><textarea style={{ ...input, minHeight: 50 }} value={f.v.obtainableReason} onChange={f.set('obtainableReason')} /></Field>
      <Field label="Method notes"><textarea style={{ ...input, minHeight: 40 }} value={f.v.methodology} onChange={f.set('methodology')} /></Field>
      <Note>Preview: TAM {naira(tam)} · SAM {naira(sam)} · SOM {naira(som)}</Note>
      {f.err && <ErrorNote message={f.err} />}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save} disabled={f.busy}>Save</Btn></div>
    </Modal>
  );
}

// ── Opportunities ─────────────────────────────────────────────────────────────

interface Signal { key: string; type: string; title: string; state: string | null; supportingData: string; recommendedAction: string; team: string; recorded: { id: string; status: string } | null }
interface Opp {
  id: string; type: string; title: string; state: string | null; location: string | null; segment: string | null; supportingData: string; estimatedDemand: string | null;
  estimatedValueNaira: number | null; confidence: string; recommendedAction: string; responsibleTeam: string | null; status: string; outcome: string | null; signalKey: string | null; updatedAt: string;
}
const STATUS_TONE: Record<string, 'info' | 'warn' | 'good' | 'neutral'> = { IDENTIFIED: 'info', INVESTIGATING: 'warn', PURSUING: 'warn', WON: 'good', DROPPED: 'neutral' };

export function OpportunitiesTab({ canEdit }: { canEdit: boolean }) {
  const { T } = useStyles();
  const sig = useApi<Signal[]>('/admin/market/signals');
  const opps = useApi<Opp[]>('/admin/market/opportunities');
  const [editing, setEditing] = useState<Partial<Opp> | null>(null);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const list = (opps.data ?? []).filter((o) => filter === 'all' || !['WON', 'DROPPED'].includes(o.status));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Section title="Live signals" sub="Worked out now from our records (last 90 days; searches last 30). Flags to look at, not findings.">
        {sig.loading ? <Loading /> : sig.error ? <ErrorNote message={sig.error} /> : (sig.data ?? []).length === 0 ? <div style={{ fontSize: 13, color: T.textSec }}>No signals right now.</div> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {sig.data!.map((s) => (
              <div key={s.key} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', justifyContent: 'space-between', borderBottom: `1px solid ${T.border}`, paddingBottom: 10 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: T.text }}>{s.title} <Tag>{s.type.toLowerCase().replace(/_/g, ' ')}</Tag></div>
                  <div style={{ fontSize: 12, color: T.textSec, marginTop: 2 }}>{s.supportingData}</div>
                  <div style={{ fontSize: 12, color: T.textMuted, marginTop: 2 }}>Suggested: {s.recommendedAction}</div>
                </div>
                {s.recorded ? <Tag tone={STATUS_TONE[s.recorded.status]}>recorded · {s.recorded.status.toLowerCase()}</Tag> : canEdit && (
                  <Btn onClick={() => setEditing({ type: s.type, title: s.title, state: s.state, supportingData: s.supportingData, recommendedAction: s.recommendedAction, responsibleTeam: s.team, signalKey: s.key })}>Record</Btn>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>
      <Section
        title="Opportunities"
        sub="Recorded from a signal or by hand, and followed to an outcome. Won or dropped needs the outcome written down."
        actions={<><Pills options={[{ key: 'open' as const, label: 'Open' }, { key: 'all' as const, label: 'All' }]} value={filter} onChange={setFilter} />{canEdit && <Btn kind="primary" onClick={() => setEditing({ type: 'OTHER' })}>Add</Btn>}</>}
        flush
      >
        {opps.loading ? <div style={{ padding: 16 }}><Loading /></div> : (
          <Table
            cols={['Opportunity', 'State', 'Value', 'Confidence', 'Team', 'Status', 'Updated', '']}
            align={['left', 'left', 'right', 'left', 'left', 'left', 'left', 'right']}
            minWidth={920}
            rows={list.map((o) => [
              <span key="t"><span style={{ color: T.text, fontWeight: 600 }}>{o.title}</span><br /><span style={{ fontSize: 11 }}>{o.recommendedAction}</span>{o.outcome && <><br /><span style={{ fontSize: 11, color: T.textMuted }}>Outcome: {o.outcome}</span></>}</span>,
              o.state ?? '—', naira(o.estimatedValueNaira), o.confidence.toLowerCase(), o.responsibleTeam ?? '—',
              <Tag key="s" tone={STATUS_TONE[o.status]}>{o.status.toLowerCase()}</Tag>, when(o.updatedAt),
              canEdit ? <Btn key="e" onClick={() => setEditing(o)}>Edit</Btn> : '',
            ])}
            empty="Nothing recorded."
          />
        )}
      </Section>
      {editing && <OppForm opp={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); opps.reload(); sig.reload(); }} />}
    </div>
  );
}

function OppForm({ opp, onClose, onSaved }: { opp: Partial<Opp>; onClose: () => void; onSaved: () => void }) {
  const { input } = useStyles();
  const f = useForm({
    type: opp.type ?? 'OTHER', title: opp.title ?? '', state: opp.state ?? '', location: opp.location ?? '', segment: opp.segment ?? '',
    supportingData: opp.supportingData ?? '', estimatedDemand: opp.estimatedDemand ?? '', estimatedValueNaira: opp.estimatedValueNaira != null ? String(opp.estimatedValueNaira) : '',
    confidence: opp.confidence ?? 'LOW', recommendedAction: opp.recommendedAction ?? '', responsibleTeam: opp.responsibleTeam ?? '',
    status: opp.status ?? 'IDENTIFIED', outcome: opp.outcome ?? '', signalKey: opp.signalKey ?? '',
  });
  const save = () => f.run(async () => {
    const body = { ...f.v, estimatedValueNaira: numOrNull(f.v.estimatedValueNaira) };
    if (opp.id) await api.patch(`/admin/market/opportunities/${opp.id}`, body); else await api.post('/admin/market/opportunities', body);
  }, onSaved);
  return (
    <Modal title={opp.id ? 'Edit opportunity' : 'Record an opportunity'} onClose={onClose}>
      <Row>
        <Field label="Title"><input style={input} value={f.v.title} onChange={f.set('title')} /></Field>
        <Field label="Type"><select style={input} value={f.v.type} onChange={f.set('type')}>{['CATEGORY_GAP', 'UNMET_SEARCH', 'DOMINANT_VENDOR', 'HIGH_PRICES', 'RIDER_SHORTAGE', 'NO_RIDERS', 'OTHER'].map((t) => <option key={t} value={t}>{t.toLowerCase().replace(/_/g, ' ')}</option>)}</select></Field>
      </Row>
      <Row>
        <Field label="State"><input style={input} value={f.v.state} onChange={f.set('state')} /></Field>
        <Field label="Area"><input style={input} value={f.v.location} onChange={f.set('location')} /></Field>
        <Field label="Segment"><select style={input} value={f.v.segment} onChange={f.set('segment')}><option value="">—</option>{opt(SEGMENT_LABEL)}</select></Field>
      </Row>
      <Field label="Supporting data"><textarea style={{ ...input, minHeight: 60 }} value={f.v.supportingData} onChange={f.set('supportingData')} /></Field>
      <Row>
        <Field label="Estimated demand"><input style={input} value={f.v.estimatedDemand} onChange={f.set('estimatedDemand')} /></Field>
        <Field label="Estimated value (₦ a year)"><input style={input} inputMode="decimal" value={f.v.estimatedValueNaira} onChange={f.set('estimatedValueNaira')} /></Field>
        <Field label="Confidence"><select style={input} value={f.v.confidence} onChange={f.set('confidence')}><option value="LOW">Low</option><option value="MEDIUM">Medium</option><option value="HIGH">High</option></select></Field>
      </Row>
      <Field label="Recommended action"><textarea style={{ ...input, minHeight: 50 }} value={f.v.recommendedAction} onChange={f.set('recommendedAction')} /></Field>
      <Row>
        <Field label="Team"><input style={input} value={f.v.responsibleTeam} onChange={f.set('responsibleTeam')} /></Field>
        <Field label="Status"><select style={input} value={f.v.status} onChange={f.set('status')}>{['IDENTIFIED', 'INVESTIGATING', 'PURSUING', 'WON', 'DROPPED'].map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}</select></Field>
      </Row>
      {['WON', 'DROPPED'].includes(f.v.status) && <Field label="Outcome" hint="Required: what happened"><textarea style={{ ...input, minHeight: 50 }} value={f.v.outcome} onChange={f.set('outcome')} /></Field>}
      {f.err && <ErrorNote message={f.err} />}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save} disabled={f.busy}>Save</Btn></div>
    </Modal>
  );
}

// ── Spend and CAC ─────────────────────────────────────────────────────────────

interface Spend { id: string; channel: string; campaignName: string; sourceKey: string | null; campaignKey: string | null; state: string | null; periodStart: string; periodEnd: string; amountNaira: number; leads: number | null; notes: string | null }
interface Acq { spend: number; newCustomers: number; cac: number | null; bySource: { source: string; spend: number; newCustomers: number; cac: number | null }[]; unattributedSpend: number; newCustomersByChannel: { channel: string; n: number }[] }

export function SpendTab({ canEdit }: { canEdit: boolean }) {
  const { T } = useStyles();
  const [days, setDays] = useState(90);
  const acq = useApi<Acq>(`/admin/market/acquisition?days=${days}`);
  const spend = useApi<Spend[]>('/admin/market/spend');
  const [editing, setEditing] = useState<Spend | 'new' | null>(null);
  const reload = () => { acq.reload(); spend.reload(); };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <Note>Record what was spent on each channel and campaign. CAC = spend in the period (prorated by days) ÷ customers whose first paid order fell in it. Give a spend line the same <b>source key</b> as the campaign link&apos;s utm_source (e.g. instagram) to see CAC per source for website sign-ups. App sign-ups carry no source.</Note>
      <Pills options={[30, 90, 365].map((d) => ({ key: d, label: `Last ${d}d` }))} value={days} onChange={setDays} />
      {acq.loading && !acq.data ? <Loading /> : acq.error ? <ErrorNote message={acq.error} /> : acq.data && (
        <>
          <Grid>
            <Stat label="Spend in period" value={naira(acq.data.spend)} />
            <Stat label="New paying customers" value={num(acq.data.newCustomers)} hint={acq.data.newCustomersByChannel.map((c) => `${c.channel} ${c.n}`).join(' · ')} />
            <Stat label="CAC" value={naira(acq.data.cac)} hint={acq.data.cac == null ? 'Needs recorded spend and new customers' : undefined} />
            <Stat label="Spend with no source key" value={naira(acq.data.unattributedSpend)} />
          </Grid>
          {acq.data.bySource.length > 0 && (
            <Section title="CAC by source (website sign-ups)" flush>
              <Table cols={['Source', 'Spend', 'New customers', 'CAC']} align={['left', 'right', 'right', 'right']} minWidth={480}
                rows={acq.data.bySource.map((s) => [s.source, naira(s.spend), num(s.newCustomers), naira(s.cac)])} />
            </Section>
          )}
        </>
      )}
      <Section title="Spend recorded" actions={canEdit ? <Btn kind="primary" onClick={() => setEditing('new')}>Record spend</Btn> : undefined} flush>
        <Table
          cols={['Period', 'Channel', 'Campaign', 'Source key', 'State', 'Amount', 'Leads', '']}
          align={['left', 'left', 'left', 'left', 'left', 'right', 'right', 'right']}
          minWidth={860}
          rows={(spend.data ?? []).map((s) => [
            `${day(s.periodStart)} – ${day(s.periodEnd)}`, s.channel, <span key="c" style={{ color: T.text }}>{s.campaignName}</span>, s.sourceKey ?? '—', s.state ?? '—', naira(s.amountNaira), num(s.leads),
            canEdit ? <span key="a" style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}><Btn onClick={() => setEditing(s)}>Edit</Btn><Btn kind="danger" onClick={async () => { if (confirm('Delete this spend line?')) { await api.del(`/admin/market/spend/${s.id}`); reload(); } }}>Delete</Btn></span> : '',
          ])}
          empty="No spend recorded."
        />
      </Section>
      {editing && <SpendForm row={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}

function SpendForm({ row, onClose, onSaved }: { row: Spend | null; onClose: () => void; onSaved: () => void }) {
  const { input } = useStyles();
  const f = useForm({
    channel: row?.channel ?? '', campaignName: row?.campaignName ?? '', sourceKey: row?.sourceKey ?? '', campaignKey: row?.campaignKey ?? '', state: row?.state ?? '',
    periodStart: row?.periodStart.slice(0, 10) ?? '', periodEnd: row?.periodEnd.slice(0, 10) ?? '', amountNaira: row ? String(row.amountNaira) : '',
    leads: row?.leads != null ? String(row.leads) : '', notes: row?.notes ?? '',
  });
  const save = () => f.run(async () => {
    const body = { ...f.v, amountNaira: Number(f.v.amountNaira), leads: numOrNull(f.v.leads), periodStart: dateOrNull(f.v.periodStart), periodEnd: dateOrNull(f.v.periodEnd) };
    if (row) await api.patch(`/admin/market/spend/${row.id}`, body); else await api.post('/admin/market/spend', body);
  }, onSaved);
  return (
    <Modal title={row ? 'Edit spend' : 'Record spend'} onClose={onClose} width={600}>
      <Row>
        <Field label="Channel"><input style={input} value={f.v.channel} onChange={f.set('channel')} placeholder="Instagram ads, flyers, radio…" /></Field>
        <Field label="Campaign"><input style={input} value={f.v.campaignName} onChange={f.set('campaignName')} /></Field>
      </Row>
      <Row>
        <Field label="Source key" hint="The utm_source on the campaign link"><input style={input} value={f.v.sourceKey} onChange={f.set('sourceKey')} placeholder="instagram" /></Field>
        <Field label="Campaign key" hint="The utm_campaign"><input style={input} value={f.v.campaignKey} onChange={f.set('campaignKey')} /></Field>
        <Field label="State"><input style={input} value={f.v.state} onChange={f.set('state')} /></Field>
      </Row>
      <Row>
        <Field label="From"><input type="date" style={input} value={f.v.periodStart} onChange={f.set('periodStart')} /></Field>
        <Field label="To"><input type="date" style={input} value={f.v.periodEnd} onChange={f.set('periodEnd')} /></Field>
        <Field label="Amount (₦)"><input style={input} inputMode="decimal" value={f.v.amountNaira} onChange={f.set('amountNaira')} /></Field>
        <Field label="Leads"><input style={input} inputMode="numeric" value={f.v.leads} onChange={f.set('leads')} /></Field>
      </Row>
      <Field label="Notes"><input style={input} value={f.v.notes} onChange={f.set('notes')} /></Field>
      {f.err && <ErrorNote message={f.err} />}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><Btn onClick={onClose}>Cancel</Btn><Btn kind="primary" onClick={save} disabled={f.busy}>Save</Btn></div>
    </Modal>
  );
}
