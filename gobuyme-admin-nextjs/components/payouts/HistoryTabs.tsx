'use client';
import { Badge } from '@/components/ui/Badge';
import { api } from '@/lib/api';
import { Cell, type Confirm, errorText, FilterBar, fmtDate, markPaidConfirm, naira, type Notice, Row, SearchBox, Table, useButtonStyles, usePaged } from './shared';

type Status = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

const STATUSES = [
  { value: '', label: 'All' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'PROCESSING', label: 'Processing' },
  { value: 'FAILED', label: 'Failed' },
  { value: 'COMPLETED', label: 'Paid' },
];
const orderRef = (id: string) => `Order ${id.slice(0, 8)}`;

interface Transfer {
  id: string; payeeName: string | null; amount: number; status: Status; orderCount: number;
  bankName: string | null; accountNumber: string | null; reference: string | null;
  failureReason: string | null; sentBy: string; createdAt: string;
}
interface Props { onConfirm: (c: Confirm) => void; onNotice: (n: Notice) => void; version: number }

export function TransfersTab({ onConfirm, onNotice, version }: Props) {
  const b = useButtonStyles();
  const list = usePaged<Transfer>(`/admin/payouts/transfers`);
  const rows = list.data?.rows ?? [];
  const after = (n: Notice) => { onNotice(n); list.reload(); };

  const check = async (t: Transfer) => {
    try {
      const res = await api.post<{ data: { status: Status; failureReason: string | null } }>(`/admin/payouts/transfers/${t.id}/check`, {});
      const label = res.data.status === 'COMPLETED' ? 'paid' : res.data.status.toLowerCase();
      after({ ok: res.data.status !== 'FAILED', text: `The transfer to ${t.payeeName ?? 'this payee'} is ${label}.${res.data.failureReason ? ` ${res.data.failureReason}` : ''}` });
    } catch (e) {
      after({ ok: false, text: errorText(e) });
    }
  };

  const retry = (t: Transfer) => onConfirm({
    title: `Retry ${naira(t.amount)} to ${t.payeeName}?`,
    action: 'Send again',
    body: 'This sends everything still owed to this payee as a new Paystack transfer, to the account saved now. It cannot be called back.',
    run: async () => {
      const res = await api.post<{ data: { outcome: string; amount: number; reason?: string } }>(`/admin/payouts/transfers/${t.id}/retry`, {});
      const ok = res.data.outcome === 'SENT' || res.data.outcome === 'COMPLETED';
      list.reload();
      return { ok, text: ok ? `${naira(res.data.amount)} is on its way.` : `Not sent: ${res.data.reason ?? res.data.outcome}` };
    },
  });

  const markPaid = (t: Transfer) => onConfirm({
    title: 'Mark as paid outside Paystack?',
    action: 'Mark as paid',
    noteLabel: 'How was it paid?',
    body: `Only do this if ${t.payeeName ?? 'the payee'} has already received ${naira(t.amount)} another way. It settles these orders and cannot be undone. Recorded in the audit log.`,
    run: async (note) => {
      const res = await api.post<{ message: string }>(`/admin/payouts/transfers/${t.id}/mark-paid`, { note });
      list.reload();
      return { ok: true, text: res.message };
    },
  });

  return (
    <>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <FilterBar value={list.status} onChange={list.setStatus} options={STATUSES} />
        <SearchBox value={list.q} onChange={list.setQ} placeholder="Search payee, account or reference" />
      </div>
      <Table key={version} headers={['Payee', 'Amount', 'Status', 'Sent by', 'Date', 'Actions']} loading={!list.data} error={list.error} count={rows.length} empty="No transfers yet." footer={list.pager}>
        {rows.map((t) => {
          // A failed transfer whose orders moved to a newer one has nothing left to act on.
          const waiting = t.status === 'FAILED' && t.orderCount > 0;
          return (
            <Row key={t.id}>
              <Cell strong sub={t.bankName ? `${t.bankName} ••${t.accountNumber?.slice(-4)}` : t.reference ?? undefined}>{t.payeeName ?? '—'}</Cell>
              <Cell strong sub={t.orderCount ? `${t.orderCount} order${t.orderCount === 1 ? '' : 's'}` : 'Retried in a newer transfer'}>{naira(t.amount)}</Cell>
              <Cell sub={t.failureReason ?? undefined}><Badge status={t.status} /></Cell>
              <Cell>{t.sentBy}</Cell>
              <Cell>{fmtDate(t.createdAt)}</Cell>
              <Cell>
                <div style={{ display: 'flex', gap: 8 }}>
                  {(t.status === 'PENDING' || t.status === 'PROCESSING') && <button style={b.plain} onClick={() => check(t)}>Check status</button>}
                  {waiting && <button style={b.primary} onClick={() => retry(t)}>Retry</button>}
                  {(waiting || t.status === 'PENDING') && <button style={b.plain} onClick={() => markPaid(t)}>Mark paid</button>}
                </div>
              </Cell>
            </Row>
          );
        })}
      </Table>
    </>
  );
}

interface LedgerRow {
  id: string; orderId: string; vendorName: string; subtotal: number; vendorCommission: number; vendorEarns: number;
  riderEarns: number | null; riderCommission: number | null; totalCommission: number; status: Status; createdAt: string;
}

export function EarningsTab({ version }: { version: number }) {
  const list = usePaged<LedgerRow>('/admin/payouts/earnings');
  const rows = list.data?.rows ?? [];
  return (
    <>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <FilterBar value={list.status} onChange={list.setStatus} options={STATUSES} />
        <SearchBox value={list.q} onChange={list.setQ} placeholder="Search vendor or order id" />
      </div>
      <Table key={version} headers={['Vendor', 'Items total', 'Vendor earns', 'Rider earns', 'GoBuyMe commission', 'Vendor status', 'Delivered']} loading={!list.data} error={list.error} count={rows.length} empty="No earnings recorded yet." footer={list.pager}>
        {rows.map((r) => (
          <Row key={r.id}>
            <Cell strong sub={orderRef(r.orderId)}>{r.vendorName}</Cell>
            <Cell>{naira(r.subtotal)}</Cell>
            <Cell strong>{naira(r.vendorEarns)}</Cell>
            <Cell>{naira(r.riderEarns)}</Cell>
            <Cell sub={`Vendor ${naira(r.vendorCommission)} · Rider ${naira(r.riderCommission)}`}>{naira(r.totalCommission)}</Cell>
            <Cell><Badge status={r.status} /></Cell>
            <Cell>{fmtDate(r.createdAt)}</Cell>
          </Row>
        ))}
      </Table>
    </>
  );
}

interface RiderRow {
  id: string; orderId: string; payee: string; riderName: string; riderPhone: string | null; companyName: string | null;
  amount: number; deliveryFee: number; status: Status; payable: boolean; failureReason: string | null; createdAt: string;
}

export function RiderPayTab({ onConfirm, version }: Props) {
  const b = useButtonStyles();
  const list = usePaged<RiderRow>('/admin/payouts/rider-pay');
  const rows = list.data?.rows ?? [];

  const send = (r: RiderRow) => onConfirm({
    title: `Send ${naira(r.amount)} for ${r.riderName}?`,
    action: 'Send now',
    body: `This sends a real Paystack transfer to ${r.companyName ? `${r.companyName}, the rider's company` : r.riderName} for ${orderRef(r.orderId)}. If it was a cash order, check the cash has come in first. It cannot be called back.`,
    run: async () => {
      const res = await api.post<{ data: { outcome: string; reason?: string } }>(`/admin/payouts/rider-pay/${r.id}/send`, {});
      const ok = res.data.outcome === 'SENT' || res.data.outcome === 'COMPLETED';
      list.reload();
      return { ok, text: ok ? `${naira(r.amount)} is on its way.` : `Not sent: ${res.data.reason ?? res.data.outcome}` };
    },
  });

  return (
    <>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'space-between' }}>
        <FilterBar value={list.status} onChange={list.setStatus} options={STATUSES} />
        <SearchBox value={list.q} onChange={list.setQ} placeholder="Search rider or order id" />
      </div>
      <Table key={version} headers={['Rider', 'Amount', 'Status', 'Date', 'Actions']} loading={!list.data} error={list.error} count={rows.length} empty="No rider pay yet." footer={list.pager}>
        {rows.map((r) => (
          <Row key={r.id}>
            <Cell strong sub={r.companyName ? `Paid to ${r.companyName}` : r.riderPhone ?? undefined}>{r.riderName}</Cell>
            <Cell strong sub={`of ${naira(r.deliveryFee)} delivery · ${orderRef(r.orderId)}`}>{naira(r.amount)}</Cell>
            <Cell sub={r.status === 'COMPLETED' ? undefined : !r.payable ? 'No bank account yet' : r.failureReason ?? undefined}><Badge status={r.status} /></Cell>
            <Cell>{fmtDate(r.createdAt)}</Cell>
            <Cell>
              {(r.status === 'PENDING' || r.status === 'FAILED') && (
                <button style={{ ...b.primary, opacity: r.payable ? 1 : 0.45 }} disabled={!r.payable} title={r.payable ? undefined : 'Needs a bank account'} onClick={() => send(r)}>Send now</button>
              )}
              {(r.status === 'PENDING' || r.status === 'FAILED') && (
                <button style={{ ...b.plain, marginLeft: 8 }} onClick={() => onConfirm(markPaidConfirm({ payee: r.payee, name: r.companyName ?? r.riderName, amount: r.amount, orderId: r.orderId, done: list.reload }))}>Mark paid</button>
              )}
            </Cell>
          </Row>
        ))}
      </Table>
    </>
  );
}
