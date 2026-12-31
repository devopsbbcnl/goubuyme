'use client';
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { Modal } from '@/components/ui/Modal';
import { Pagination } from '@/components/ui/Pagination';
import { api } from '@/lib/api';

export const naira = (n: number | null | undefined) => (n == null ? '—' : `₦${n.toLocaleString()}`);
export const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

export interface Notice { text: string; ok: boolean }
export interface Account { bankName: string; accountNumber: string; accountName: string }

/** Loads one GET. `reload` fetches again after an action. */
export function useData<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    setError(null);
    api.get<{ data: T }>(path)
      .then((r) => { if (live) setData(r.data); })
      .catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [path, version]);
  return { data, error, reload: useCallback(() => setVersion((v) => v + 1), []) };
}

export function useButtonStyles() {
  const { theme: T } = useTheme();
  const base: CSSProperties = { padding: '6px 12px', borderRadius: 4, fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap' };
  return {
    primary: { ...base, border: 'none', background: T.primary, color: '#fff' } as CSSProperties,
    plain: { ...base, border: `1px solid ${T.border}`, background: T.surface, color: T.text } as CSSProperties,
  };
}

export function FilterBar<V extends string>({ options, value, onChange }: { options: { value: V; label: string }[]; value: V; onChange: (v: V) => void }) {
  const { theme: T } = useTheme();
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} aria-pressed={value === o.value} style={{
          padding: '7px 14px', borderRadius: 4, fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
          border: `1px solid ${value === o.value ? T.primary : 'transparent'}`,
          background: value === o.value ? T.primaryTint : T.surface2,
          color: value === o.value ? T.primary : T.textSec,
        }}>{o.label}</button>
      ))}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const { theme: T } = useTheme();
  return (
    <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} style={{
      padding: '8px 12px', borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface, color: T.text,
      fontSize: 13, fontFamily: 'inherit', minWidth: 240,
    }} />
  );
}

export function Banner({ notice, onClose }: { notice: Notice | null; onClose: () => void }) {
  const { theme: T } = useTheme();
  if (!notice) return null;
  const color = notice.ok ? T.success : T.error;
  return (
    <div role={notice.ok ? 'status' : 'alert'} style={{ background: notice.ok ? T.successBg : T.errorBg, border: `1px solid ${color}`, borderRadius: 4, padding: '10px 14px', fontSize: 13, color, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
      <span>{notice.text}</span>
      <button onClick={onClose} aria-label="Dismiss" style={{ background: 'none', border: 'none', color, fontSize: 16, fontWeight: 700, cursor: 'pointer', lineHeight: 1 }}>×</button>
    </div>
  );
}

export function Table({ headers, loading, error, empty, count, children, footer }: {
  headers: string[]; loading: boolean; error: string | null; empty: string; count: number; children: ReactNode; footer?: ReactNode;
}) {
  const { theme: T } = useTheme();
  const message = error ?? (loading ? 'Loading…' : count === 0 ? empty : null);
  return (
    <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, overflow: 'hidden' }}>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: T.surface2 }}>
              {headers.map((h, i) => (
                <th key={i} style={{ padding: '11px 14px', fontSize: 11, fontWeight: 700, color: T.textSec, textAlign: 'left', textTransform: 'uppercase', letterSpacing: '0.4px', whiteSpace: 'nowrap' }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {message ? (
              <tr><td colSpan={headers.length} style={{ padding: '24px 16px', textAlign: 'center', fontSize: 13, color: error ? T.error : T.textSec }}>{message}</td></tr>
            ) : children}
          </tbody>
        </table>
      </div>
      {!message && footer}
    </div>
  );
}

export function Cell({ children, sub, strong }: { children: ReactNode; sub?: ReactNode; strong?: boolean }) {
  const { theme: T } = useTheme();
  return (
    <td style={{ padding: '12px 14px', fontSize: 13, color: T.text, fontWeight: strong ? 700 : 500, verticalAlign: 'top' }}>
      {children}
      {sub && <div style={{ fontSize: 11, color: T.textMuted, fontWeight: 500, marginTop: 2, maxWidth: 260 }}>{sub}</div>}
    </td>
  );
}

export function Row({ children }: { children: ReactNode }) {
  const { theme: T } = useTheme();
  return <tr style={{ borderTop: `1px solid ${T.border}` }}>{children}</tr>;
}

export interface Paged<R> { rows: R[]; total: number; page: number; limit: number }

/** A server-paged list with a status filter and search. */
export function usePaged<R>(path: string) {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const query = new URLSearchParams({ page: String(page), limit: String(perPage), ...(status ? { status } : {}), ...(q ? { q } : {}) });
  const data = useData<Paged<R>>(`${path}?${query}`);
  return {
    ...data,
    status, setStatus: (s: string) => { setStatus(s); setPage(1); },
    q, setQ: (s: string) => { setQ(s); setPage(1); },
    pager: <Pagination total={data.data?.total ?? 0} page={page} perPage={perPage} onPageChange={setPage} onPerPageChange={(n) => { setPerPage(n); setPage(1); }} />,
  };
}

export interface Confirm {
  title: string;
  body: ReactNode;
  action: string;
  /** Asks for a short note and passes it to `run`. */
  noteLabel?: string;
  run: (note: string) => Promise<Notice>;
}

/** For money already settled outside Paystack. Records it; nothing is sent. */
export function markPaidConfirm(input: { payee: string; name: string; amount: number; orderId?: string; done?: () => void }): Confirm {
  return {
    title: `Mark ${naira(input.amount)} to ${input.name} as paid?`,
    action: 'Mark as paid',
    noteLabel: 'How was it paid? (e.g. bank transfer, date, reference)',
    body: 'Only do this if they have already received this money outside Paystack. No money is sent, it cannot be undone, and they are notified. Recorded in the audit log.',
    run: async (note) => {
      const res = await api.post<{ message: string }>('/admin/payouts/mark-paid', { payee: input.payee, orderId: input.orderId, amount: input.amount, note });
      input.done?.();
      return { ok: true, text: res.message };
    },
  };
}

/** Every action that moves or records money goes through this. */
export function ConfirmModal({ confirm, onClose, onDone }: { confirm: Confirm | null; onClose: () => void; onDone: (n: Notice) => void }) {
  const { theme: T } = useTheme();
  const b = useButtonStyles();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => { setError(null); setNote(''); }, [confirm]);

  const go = async () => {
    if (!confirm) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await confirm.run(note.trim()));
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={!!confirm} onClose={() => { if (!busy) onClose(); }} title={confirm?.title} width={460}>
      {confirm && (
        <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontSize: 13, color: T.textSec, lineHeight: 1.6 }}>{confirm.body}</div>
          {confirm.noteLabel && (
            <label style={{ fontSize: 12, fontWeight: 700, color: T.textSec, display: 'flex', flexDirection: 'column', gap: 6 }}>
              {confirm.noteLabel}
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} style={{ padding: '9px 12px', borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface, color: T.text, fontSize: 13, fontFamily: 'inherit' }} />
            </label>
          )}
          {error && <div role="alert" style={{ fontSize: 13, color: T.error }}>{error}</div>}
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
            <button onClick={onClose} disabled={busy} style={b.plain}>Cancel</button>
            <button onClick={go} disabled={busy || (!!confirm.noteLabel && note.trim().length < 3)} style={{ ...b.primary, opacity: busy || (confirm.noteLabel && note.trim().length < 3) ? 0.5 : 1 }}>
              {busy ? 'Working…' : confirm.action}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
