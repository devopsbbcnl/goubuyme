'use client';
import { useEffect, useState } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/api';
import { type Account, Cell, type Confirm, errorText, FilterBar, markPaidConfirm, naira, type Notice, Row, Table, useButtonStyles, useData } from './shared';

interface Balance {
  payee: string; name: string; type: 'Vendor' | 'Rider' | 'Company';
  amount: number; cashAmount: number; orderCount: number; account: Account | null; payable: boolean;
}
interface Props { onConfirm: (c: Confirm) => void; onNotice: (n: Notice) => void; version: number }

export function BalancesTab({ onConfirm, onNotice, version }: Props) {
  const b = useButtonStyles();
  const { data, error, reload } = useData<Balance[]>(`/admin/payouts/balances?v=${version}`);
  const [type, setType] = useState<'' | Balance['type']>('');
  const [editing, setEditing] = useState<Balance | null>(null);
  const rows = (data ?? []).filter((r) => !type || r.type === type);

  const payOut = (r: Balance) => onConfirm({
    title: `Pay ${naira(r.amount)} to ${r.name}?`,
    action: 'Send payout',
    body: (
      <>
        This sends a real Paystack transfer to {r.account?.accountName} at {r.account?.bankName} (••{r.account?.accountNumber.slice(-4)}) for {r.orderCount} order{r.orderCount === 1 ? '' : 's'}. It cannot be called back.
        {r.cashAmount > 0 && <p><strong>{naira(r.cashAmount)} of this is from cash orders.</strong> Check the rider has handed that cash to GoBuyMe first.</p>}
      </>
    ),
    run: async () => {
      const res = await api.patch<{ message: string }>(`/admin/payouts/${r.payee}/pay`, {});
      return { ok: true, text: res.message };
    },
  });

  return (
    <>
      <FilterBar value={type} onChange={setType} options={[{ value: '', label: 'All' }, { value: 'Vendor', label: 'Vendors' }, { value: 'Rider', label: 'Riders' }, { value: 'Company', label: 'Logistics companies' }]} />
      <Table headers={['Payee', 'Owed', 'Payout account', 'Actions']} loading={!data} error={error} count={rows.length} empty="Nobody is owed anything.">
        {rows.map((r) => (
          <Row key={r.payee}>
            <Cell strong sub={`${r.type} · ${r.orderCount} order${r.orderCount === 1 ? '' : 's'}`}>{r.name}</Cell>
            <Cell strong sub={r.cashAmount > 0 ? `${naira(r.cashAmount)} from cash orders` : undefined}>{naira(r.amount)}</Cell>
            <Cell sub={r.account ? `${r.account.bankName} ••${r.account.accountNumber.slice(-4)}` : undefined}>{r.account?.accountName ?? 'Not set'}</Cell>
            <Cell>
              <div style={{ display: 'flex', gap: 8 }}>
                <button style={b.plain} onClick={() => setEditing(r)}>{r.account ? 'Change account' : 'Add account'}</button>
                <button style={{ ...b.primary, opacity: r.payable ? 1 : 0.45 }} disabled={!r.payable} title={r.payable ? undefined : 'Needs a bank account'} onClick={() => payOut(r)}>Pay out</button>
                <button style={b.plain} onClick={() => onConfirm(markPaidConfirm(r))}>Mark paid</button>
              </div>
            </Cell>
          </Row>
        ))}
      </Table>
      <AccountModal row={editing} onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); onNotice({ ok: true, text }); reload(); }} />
    </>
  );
}

function AccountModal({ row, onClose, onSaved }: { row: Balance | null; onClose: () => void; onSaved: (message: string) => void }) {
  const { theme: T } = useTheme();
  const b = useButtonStyles();
  const [banks, setBanks] = useState<{ name: string; code: string }[]>([]);
  const [bankCode, setBankCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = { padding: '9px 12px', borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface, color: T.text, fontSize: 13, fontFamily: 'inherit' };

  useEffect(() => {
    if (!row) return;
    setBankCode(''); setAccountNumber(''); setAccountName(''); setError(null);
    api.get<{ data: { name: string; code: string }[] }>('/admin/payouts/banks').then((r) => setBanks(r.data)).catch((e) => setError(errorText(e)));
  }, [row]);

  // The name is looked up from the bank and shown before anything is saved.
  useEffect(() => {
    setAccountName('');
    if (!bankCode || accountNumber.length !== 10) return;
    let live = true;
    setError(null);
    api.get<{ data: { accountName: string } }>(`/payments/resolve-account?account_number=${accountNumber}&bank_code=${bankCode}`)
      .then((r) => { if (live) setAccountName(r.data.accountName); })
      .catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [bankCode, accountNumber]);

  const save = async () => {
    if (!row) return;
    setBusy(true);
    setError(null);
    try {
      const bankName = banks.find((x) => x.code === bankCode)?.name;
      const res = await api.put<{ message: string }>(`/admin/payouts/accounts/${row.payee}`, { bankCode, bankName, accountNumber });
      onSaved(res.message);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={!!row} onClose={() => { if (!busy) onClose(); }} title={row ? `Payout account: ${row.name}` : undefined} width={460}>
      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p style={{ margin: 0, fontSize: 13, color: T.textSec, lineHeight: 1.6 }}>Only enter details the payee gave you. They are notified of the change. Saving sends no money.</p>
        <select value={bankCode} onChange={(e) => setBankCode(e.target.value)} style={field} aria-label="Bank">
          <option value="">{banks.length ? 'Choose a bank…' : 'Loading banks…'}</option>
          {banks.map((x, i) => <option key={`${x.code}-${i}`} value={x.code}>{x.name}</option>)}
        </select>
        <input value={accountNumber} onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ''))} maxLength={10} inputMode="numeric" placeholder="10-digit account number" aria-label="Account number" style={field} />
        {accountName && <div style={{ fontSize: 14, fontWeight: 800, color: T.success }}>{accountName}</div>}
        {error && <div role="alert" style={{ fontSize: 13, color: T.error }}>{error}</div>}
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button style={b.plain} onClick={onClose} disabled={busy}>Cancel</button>
          <button style={{ ...b.primary, opacity: accountName && !busy ? 1 : 0.5 }} disabled={!accountName || busy} onClick={save}>{busy ? 'Saving…' : 'Save account'}</button>
        </div>
      </div>
    </Modal>
  );
}
