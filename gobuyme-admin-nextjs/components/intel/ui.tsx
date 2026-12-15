'use client';
/**
 * Shared pieces for the Insights → Data intelligence, Market intelligence and Forecasts pages.
 * Plain inline styles on the theme tokens, like the rest of the admin.
 */
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { api } from '@/lib/api';

// ── Formatting ────────────────────────────────────────────────────────────────

export const naira = (n: number | null | undefined, d = 0) =>
  n == null ? '—' : `₦${n.toLocaleString('en-NG', { maximumFractionDigits: d, minimumFractionDigits: 0 })}`;
export const num = (n: number | null | undefined, d = 0) => (n == null ? '—' : n.toLocaleString('en-NG', { maximumFractionDigits: d }));
export const pctFmt = (n: number | null | undefined, d = 1) => (n == null ? '—' : `${n.toFixed(d)}%`);
export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
export const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

/** A KPI value in its unit, or "—". */
export function fmtUnit(v: number | null, unit: string): string {
  if (v == null) return '—';
  switch (unit) {
    case 'naira': return naira(v);
    case 'percent': return pctFmt(v);
    case 'minutes': return `${num(v, 1)} min`;
    case 'hours': return `${num(v, 1)} h`;
    case 'days': return `${num(v, 1)} days`;
    case 'score': return num(v, 2);
    case 'ratio': return num(v, 2);
    default: return num(v);
  }
}

// ── Data hook ─────────────────────────────────────────────────────────────────

export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    setLoading(true);
    setError(null);
    api.get<{ data: T }>(path)
      .then((r) => { if (alive) setData(r.data); })
      .catch((e: Error) => { if (alive) { setError(e.message); setData(null); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [path, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}

export async function downloadCsv(path: string, fallbackName: string) {
  const res = await fetch(`/api/proxy${path}`);
  if (!res.ok) throw new Error('Could not export. Only a super admin can export.');
  const blob = await res.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fallbackName;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ── Layout ────────────────────────────────────────────────────────────────────

export function useStyles() {
  const { theme: T } = useTheme();
  const card: CSSProperties = { background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, padding: 20 };
  const th: CSSProperties = { padding: '10px 14px', fontSize: 11, fontWeight: 700, color: T.textSec, textAlign: 'left', textTransform: 'uppercase', letterSpacing: '0.4px', whiteSpace: 'nowrap', background: T.surface2 };
  const td: CSSProperties = { padding: '10px 14px', fontSize: 12, color: T.textSec, borderTop: `1px solid ${T.border}`, verticalAlign: 'top' };
  const input: CSSProperties = { background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4, padding: '8px 10px', color: T.text, fontSize: 13, fontFamily: 'inherit', width: '100%', boxSizing: 'border-box' };
  const muted: CSSProperties = { fontSize: 12, color: T.textMuted };
  return { T, card, th, td, input, muted };
}

export function PageHead({ title, sub, actions }: { title: string; sub: string; actions?: ReactNode }) {
  const { T } = useStyles();
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
      <div style={{ maxWidth: 760 }}>
        <div style={{ fontSize: 20, fontWeight: 800, color: T.text }}>{title}</div>
        <div style={{ fontSize: 13, color: T.textSec, marginTop: 2 }}>{sub}</div>
      </div>
      {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
    </div>
  );
}

export function Tabs<K extends string>({ tabs, value, onChange }: { tabs: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  const { T } = useStyles();
  return (
    <div style={{ display: 'flex', gap: 4, background: T.surface2, borderRadius: 4, padding: 3, flexWrap: 'wrap', alignSelf: 'flex-start' }}>
      {tabs.map((t) => (
        <button key={t.key} onClick={() => onChange(t.key)} style={{
          padding: '6px 12px', borderRadius: 3, border: 'none',
          background: value === t.key ? T.primary : 'transparent',
          color: value === t.key ? '#fff' : T.textSec,
          fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
        }}>{t.label}</button>
      ))}
    </div>
  );
}

export function Pills<K extends string | number>({ options, value, onChange }: { options: { key: K; label: string }[]; value: K; onChange: (k: K) => void }) {
  const { T } = useStyles();
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {options.map((o) => (
        <button key={String(o.key)} onClick={() => onChange(o.key)} style={{
          padding: '6px 11px', borderRadius: 4,
          border: value === o.key ? `1px solid ${T.primary}` : `1px solid transparent`,
          background: value === o.key ? T.primaryTint : T.surface2,
          color: value === o.key ? T.primary : T.textSec,
          fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
        }}>{o.label}</button>
      ))}
    </div>
  );
}

export function Btn({ children, onClick, kind = 'secondary', disabled, title }: { children: ReactNode; onClick?: () => void; kind?: 'primary' | 'secondary' | 'danger'; disabled?: boolean; title?: string }) {
  const { T } = useStyles();
  const bg = kind === 'primary' ? T.primary : kind === 'danger' ? T.errorBg : T.surface2;
  const fg = kind === 'primary' ? '#fff' : kind === 'danger' ? T.error : T.text;
  return (
    <button onClick={onClick} disabled={disabled} title={title} style={{
      padding: '8px 14px', borderRadius: 4, border: kind === 'secondary' ? `1px solid ${T.border}` : 'none',
      background: bg, color: fg, fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
      cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.55 : 1, whiteSpace: 'nowrap',
    }}>{children}</button>
  );
}

export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'neutral';

export function Tag({ children, tone = 'neutral', title }: { children: ReactNode; tone?: Tone; title?: string }) {
  const { T } = useStyles();
  const map: Record<Tone, [string, string]> = {
    good: [T.success, T.successBg], warn: [T.warning, T.warningBg], bad: [T.error, T.errorBg],
    info: [T.info, T.infoBg], neutral: [T.textSec, T.surface3],
  };
  const [fg, bg] = map[tone];
  return <span title={title} style={{ fontSize: 11, fontWeight: 700, color: fg, background: bg, borderRadius: 4, padding: '2px 7px', whiteSpace: 'nowrap', display: 'inline-block' }}>{children}</span>;
}

const CLASS_TONE: Record<string, Tone> = {
  ACTUAL: 'good', MEASURED: 'good', VERIFIED: 'good', REPORTED: 'info', ESTIMATED: 'warn',
  PREDICTED: 'info', EXTERNAL: 'neutral', UNVERIFIED: 'bad',
};
const CLASS_HINT: Record<string, string> = {
  ACTUAL: 'Written by the system when it happened',
  MEASURED: 'Measured by a clock or device',
  VERIFIED: 'Checked by a person or third party',
  REPORTED: 'What someone told us',
  ESTIMATED: 'Worked out from other records',
  PREDICTED: 'A forecast',
  EXTERNAL: 'From a published dataset',
  UNVERIFIED: 'Not checked yet',
};
export const ClassTag = ({ c }: { c: string }) => <Tag tone={CLASS_TONE[c] ?? 'neutral'} title={CLASS_HINT[c]}>{c.toLowerCase()}</Tag>;

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: string; tone?: Tone }) {
  const { T, card } = useStyles();
  const color = tone === 'bad' ? T.error : tone === 'warn' ? T.warning : tone === 'good' ? T.success : T.text;
  return (
    <div style={{ ...card, padding: 16 }} title={hint}>
      <div style={{ fontSize: 12, color: T.textSec, fontWeight: 600 }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 800, color, marginTop: 4 }}>{value}</div>
      {hint && <div style={{ fontSize: 11, color: T.textMuted, marginTop: 4 }}>{hint}</div>}
    </div>
  );
}

export const Grid = ({ children, min = 170 }: { children: ReactNode; min?: number }) => (
  <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fit, minmax(${min}px, 1fr))`, gap: 12 }}>{children}</div>
);

export function Section({ title, sub, actions, children, flush }: { title: string; sub?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean }) {
  const { T, card } = useStyles();
  return (
    <div style={{ ...card, padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '14px 18px', borderBottom: `1px solid ${T.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 700, color: T.text }}>{title}</div>
          {sub && <div style={{ fontSize: 12, color: T.textMuted, marginTop: 2 }}>{sub}</div>}
        </div>
        {actions && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>{actions}</div>}
      </div>
      <div style={flush ? {} : { padding: 18 }}>{children}</div>
    </div>
  );
}

/** A scrollable table. `cols` are header labels; rows are arrays of cells. */
export function Table({ cols, rows, empty = 'Nothing yet.', minWidth = 640, align }: { cols: string[]; rows: ReactNode[][]; empty?: string; minWidth?: number; align?: ('left' | 'right' | 'center')[] }) {
  const { th, td } = useStyles();
  return (
    <div style={{ overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
      <table style={{ width: '100%', minWidth, borderCollapse: 'collapse' }}>
        <thead><tr>{cols.map((c, i) => <th key={c + i} style={{ ...th, textAlign: align?.[i] ?? 'left' }}>{c}</th>)}</tr></thead>
        <tbody>
          {rows.length === 0
            ? <tr><td colSpan={cols.length} style={{ ...td, textAlign: 'center', padding: 24 }}>{empty}</td></tr>
            : rows.map((r, i) => <tr key={i}>{r.map((cell, j) => <td key={j} style={{ ...td, textAlign: align?.[j] ?? 'left' }}>{cell}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}

export function Loading({ what = 'Loading…' }: { what?: string }) {
  const { T } = useStyles();
  return <div style={{ fontSize: 13, color: T.textSec, padding: 8 }}>{what}</div>;
}

export function ErrorNote({ message }: { message: string }) {
  const { T } = useStyles();
  return <div style={{ fontSize: 13, color: T.error, background: T.errorBg, borderRadius: 4, padding: '10px 12px' }}>{message}</div>;
}

export function Note({ children }: { children: ReactNode }) {
  const { T } = useStyles();
  return <div style={{ fontSize: 12, color: T.textSec, background: T.surface2, borderRadius: 4, padding: '10px 12px', lineHeight: 1.5 }}>{children}</div>;
}

/** Horizontal bar for a share of a maximum. */
export function Bar({ value, max, tone }: { value: number; max: number; tone?: Tone }) {
  const { T } = useStyles();
  const color = tone === 'bad' ? T.error : tone === 'warn' ? T.warning : tone === 'good' ? T.success : T.primary;
  return (
    <div style={{ height: 8, background: T.surface3, borderRadius: 4, overflow: 'hidden', minWidth: 60 }}>
      <div style={{ height: '100%', width: `${max > 0 ? Math.min(100, (value / max) * 100) : 0}%`, background: color, borderRadius: 4 }} />
    </div>
  );
}

// ── Forms ─────────────────────────────────────────────────────────────────────

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const { T } = useStyles();
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: T.textSec }}>{label}</span>
      {children}
      {hint && <span style={{ fontSize: 11, color: T.textMuted }}>{hint}</span>}
    </label>
  );
}

export function Modal({ title, onClose, children, width = 640 }: { title: string; onClose: () => void; children: ReactNode; width?: number }) {
  const { T } = useStyles();
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '40px 12px', overflowY: 'auto' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, width: '100%', maxWidth: width }}>
        <div style={{ padding: '14px 18px', borderBottom: `1px solid ${T.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: T.text }}>{title}</div>
          <button onClick={onClose} aria-label="Close" style={{ background: 'none', border: 'none', color: T.textSec, fontSize: 18, cursor: 'pointer' }}>×</button>
        </div>
        <div style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>{children}</div>
      </div>
    </div>
  );
}
