'use client';
import { useState, useEffect } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { Pagination } from '@/components/ui/Pagination';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/api';

type ActionType =
  | 'VENDOR_APPROVED' | 'VENDOR_REGISTERED' | 'VENDOR_SUSPENDED'
  | 'RIDER_APPROVED' | 'RIDER_SUSPENDED'
  | 'ORDER_CANCELLED' | 'ORDER_DELIVERED'
  | 'OFFER_CREATED' | 'SETTINGS_UPDATED' | 'PAYOUT_SENT';

interface AuditLog {
  id: string;
  action: ActionType;
  entity: string;
  entityId: string;
  meta: Record<string, unknown> | string | null;
  ip: string | null;
  createdAt: string;
  actorType: string;
  agentKey: string | null;
  user: { id: string; name: string; email: string; role: string } | null;
}

const words = (v: string) => v.replace(/_/g, ' ');
const label = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim();
const show = (v: unknown) => (typeof v === 'object' ? JSON.stringify(v) : String(v));

// An agent acting on its own has no user; a system job has neither.
const authorName = (log: AuditLog) =>
  log.user?.name ?? (log.agentKey ? `Agent: ${words(log.agentKey)}` : words(log.actorType));

const formatMeta = (meta: AuditLog['meta']): string => {
  if (!meta) return '';
  if (typeof meta === 'string') return meta;
  return Object.entries(meta)
    .filter(([, v]) => v !== null && v !== undefined)
    .map(([k, v]) => `${label(k)}: ${show(v)}`)
    .join(' · ');
};

const timeAgo = (iso: string) => {
  const diffMs = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diffMs / 60_000);
  const h = Math.floor(diffMs / 3_600_000);
  const d = Math.floor(h / 24);
  if (d >= 1) return `${d} day${d !== 1 ? 's' : ''} ago`;
  if (h >= 1) return `${h} hr ago`;
  if (m >= 1) return `${m} min ago`;
  return 'Just now';
};

export default function AuditPage() {
  const { theme: T } = useTheme();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(20);
  const [selected, setSelected] = useState<AuditLog | null>(null);

  useEffect(() => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), limit: String(perPage) });
    api.get<{ data: AuditLog[]; pagination: { total: number } }>(`/admin/audit?${params}`)
      .then(res => { setLogs(res.data); setTotal(res.pagination.total); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [page, perPage]);

  const actionColor: Partial<Record<ActionType, string>> & { default: string } = {
    VENDOR_APPROVED:   T.success,
    VENDOR_REGISTERED: T.textSec,
    VENDOR_SUSPENDED:  T.error,
    RIDER_APPROVED:    T.success,
    RIDER_SUSPENDED:   T.warning,
    ORDER_CANCELLED:   T.error,
    ORDER_DELIVERED:   T.success,
    OFFER_CREATED:     T.info,
    SETTINGS_UPDATED:  T.info,
    PAYOUT_SENT:       T.success,
    default:           T.textSec,
  };

  const actionBg: Partial<Record<ActionType, string>> & { default: string } = {
    VENDOR_APPROVED:   T.successBg,
    VENDOR_REGISTERED: T.surface3,
    VENDOR_SUSPENDED:  T.errorBg,
    RIDER_APPROVED:    T.successBg,
    RIDER_SUSPENDED:   T.warningBg,
    ORDER_CANCELLED:   T.errorBg,
    ORDER_DELIVERED:   T.successBg,
    OFFER_CREATED:     T.infoBg,
    SETTINGS_UPDATED:  T.infoBg,
    PAYOUT_SENT:       T.successBg,
    default:           T.surface3,
  };

  const getColor = (action: string) => actionColor[action as ActionType] ?? actionColor.default;
  const getBg = (action: string) => actionBg[action as ActionType] ?? actionBg.default;


  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <div style={{ fontSize: 20, fontWeight: 800, color: T.text }}>Audit Logs</div>
        <div style={{ fontSize: 13, color: T.textSec, marginTop: 2 }}>
          {loading ? 'Loading…' : `${total} total events`}
        </div>
      </div>

      <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, overflow: 'hidden' }}>
        {loading ? (
          <div style={{ padding: '32px 20px', textAlign: 'center', fontSize: 13, color: T.textSec }}>Loading…</div>
        ) : logs.length === 0 ? (
          <div style={{ padding: '32px 20px', textAlign: 'center', fontSize: 13, color: T.textSec }}>No audit logs found.</div>
        ) : logs.map((log, i) => (
          <div
            key={log.id}
            role="button"
            tabIndex={0}
            onClick={() => setSelected(log)}
            onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelected(log); } }}
            style={{
              display: 'flex', alignItems: 'flex-start', gap: 16, padding: '16px 20px', cursor: 'pointer',
              borderTop: i > 0 ? `1px solid ${T.border}` : 'none',
            }}
          >
            <div style={{
              width: 8, height: 8, borderRadius: '50%', flexShrink: 0, marginTop: 6,
              background: getColor(log.action),
            }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <span style={{
                  fontSize: 11, fontWeight: 700,
                  color: getColor(log.action),
                  background: getBg(log.action),
                  borderRadius: 4, padding: '2px 8px', whiteSpace: 'nowrap',
                }}>{words(log.action)}</span>
                <span style={{ fontSize: 12, color: T.textMuted }}>
                  {log.entity} <span style={{ color: T.primary, fontWeight: 600 }}>#{log.entityId}</span>
                </span>
              </div>
              <div style={{ fontSize: 13, color: T.textSec, marginTop: 5, lineHeight: 1.4 }}>{formatMeta(log.meta)}</div>
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div style={{ fontSize: 11, color: T.textMuted, whiteSpace: 'nowrap' }}>{timeAgo(log.createdAt)}</div>
              <div style={{ fontSize: 11, color: T.textSec, marginTop: 3 }}>by {authorName(log)}</div>
            </div>
          </div>
        ))}
        <Pagination
          total={total}
          page={page}
          perPage={perPage}
          onPageChange={setPage}
          onPerPageChange={(size) => { setPerPage(size); setPage(1); }}
        />
      </div>

      <Modal open={!!selected} onClose={() => setSelected(null)} title="Audit log details" width={620}>
        {selected && (
          <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 20 }}>
            {[
              {
                title: 'Event',
                rows: [
                  ['Action', words(selected.action)],
                  ['Date and time', new Date(selected.createdAt).toLocaleString('en-NG', { dateStyle: 'full', timeStyle: 'medium' })],
                  ['Record type', selected.entity],
                  ['Record ID', selected.entityId],
                  ['Log ID', selected.id],
                ],
              },
              {
                title: 'Author',
                rows: [
                  ['Name', authorName(selected)],
                  ['Email', selected.user?.email],
                  ['Account role', selected.user && words(selected.user.role)],
                  ['Acted as', words(selected.actorType)],
                  ['Agent', selected.agentKey && words(selected.agentKey)],
                  ['User ID', selected.user?.id],
                  ['IP address', selected.ip],
                ],
              },
              {
                title: 'Details',
                rows: !selected.meta ? []
                  : typeof selected.meta === 'string' ? [['Note', selected.meta]]
                  : Object.entries(selected.meta).map(([k, v]) => [
                      label(k),
                      v === null ? null : typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v),
                    ]),
              },
            ].map(section => (
              <div key={section.title}>
                <div style={{ fontSize: 11, fontWeight: 800, color: T.textMuted, textTransform: 'uppercase', marginBottom: 6 }}>
                  {section.title}
                </div>
                {section.rows.length === 0 ? (
                  <div style={{ fontSize: 13, color: T.textSec }}>No extra details were recorded.</div>
                ) : section.rows.map(([name, value]) => (
                  <div key={String(name)} style={{ display: 'flex', gap: 12, padding: '7px 0', borderTop: `1px solid ${T.border}` }}>
                    <div style={{ width: 130, flexShrink: 0, fontSize: 12, color: T.textSec, textTransform: 'capitalize' }}>{name}</div>
                    <div style={{ flex: 1, minWidth: 0, fontSize: 13, color: T.text, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      {value || '—'}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
