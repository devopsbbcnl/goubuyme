'use client';

/**
 * Payout bank account: shows the saved account and adds or updates it. Shared by vendor settings,
 * rider earnings and the logistics company Payouts page. The account name is looked up from the bank (GET /payments/resolve-account)
 * rather than typed, the same as the mobile app, so payouts go to the person the bank has on file.
 */
import { useState, useEffect } from 'react';
import { useToast } from '@/components/ui/Toast';
import api from '@/services/api';

export const BANKS = [
  { name: 'Access Bank',       code: '044' },
  { name: 'Ecobank Nigeria',   code: '050' },
  { name: 'FCMB',              code: '214' },
  { name: 'Fidelity Bank',     code: '070' },
  { name: 'First Bank',        code: '011' },
  { name: 'GTBank',            code: '058' },
  { name: 'Heritage Bank',     code: '030' },
  { name: 'Keystone Bank',     code: '082' },
  { name: 'Kuda Bank',         code: '50211' },
  { name: 'Moniepoint MFB',    code: '50515' },
  { name: 'OPay',              code: '999992' },
  { name: 'PalmPay',           code: '999991' },
  { name: 'Polaris Bank',      code: '076' },
  { name: 'Stanbic IBTC',      code: '221' },
  { name: 'Sterling Bank',     code: '232' },
  { name: 'UBA',               code: '033' },
  { name: 'Union Bank',        code: '032' },
  { name: 'Unity Bank',        code: '215' },
  { name: 'Wema Bank',         code: '035' },
  { name: 'Zenith Bank',       code: '057' },
];

const apiMessage = (e: unknown) => (e as { response?: { data?: { message?: string } } })?.response?.data?.message;

interface Account { bankName: string; accountNumber: string; accountName: string }

export function PayoutAccountForm({ endpoint, onSaved }: {
  /** '/vendors/me/payout-account', '/riders/me/payout-account' or '/company/me/payout-account'. */
  endpoint: string;
  onSaved?: (account: Account) => void;
}) {
  const toast = useToast();
  const [loading, setLoading]     = useState(true);
  const [saving, setSaving]       = useState(false);
  const [checking, setChecking]   = useState(false);
  const [existing, setExisting]   = useState<Account | null>(null);
  const [open, setOpen]           = useState(false);
  const [bankCode, setBankCode]   = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName]     = useState('');
  const [mfaCode, setMfaCode]     = useState('');

  useEffect(() => {
    api.get(endpoint)
      .then(r => setExisting(r.data.data ?? null))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [endpoint]);

  const bank = BANKS.find(b => b.code === bankCode);

  const reset = () => { setBankCode(''); setAccountNumber(''); setAccountName(''); setMfaCode(''); };

  const check = async () => {
    if (!bank || accountNumber.length !== 10) { toast('Choose a bank and enter the 10-digit account number', 'error'); return; }
    setChecking(true);
    try {
      const res = await api.get('/payments/resolve-account', { params: { account_number: accountNumber, bank_code: bank.code } });
      setAccountName(res.data.data?.accountName ?? '');
    } catch (e) {
      setAccountName('');
      toast(apiMessage(e) ?? 'We could not find that account. Check the number and bank.', 'error');
    } finally { setChecking(false); }
  };

  const save = async () => {
    if (!bank || !accountName) { toast('Check the account first', 'error'); return; }
    setSaving(true);
    try {
      const headers: Record<string, string> = {};
      if (mfaCode) headers['x-mfa-code'] = mfaCode;
      const { data } = await api.post(endpoint, {
        bankName: bank.name, bankCode: bank.code, accountNumber, accountName,
      }, { headers });
      const saved = { bankName: bank.name, accountNumber: `****${accountNumber.slice(-4)}`, accountName };
      setExisting(saved);
      setOpen(false);
      onSaved?.(saved);
      toast(data.message ?? 'Payout account saved', 'success');
    } catch (e) { toast(apiMessage(e) ?? 'Save failed', 'error'); }
    finally { setSaving(false); }
  };

  if (loading) return <div className="sk" style={{ height: 60 }} />;

  return (
    <div>
      {existing && !open && (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', background: 'var(--surface2)', borderRadius: 4, marginBottom: 12 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{existing.accountName}</div>
            <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{existing.bankName} · {existing.accountNumber}</div>
          </div>
          <span className="badge badge-success" style={{ fontSize: 11 }}>Registered</span>
        </div>
      )}

      {!open ? (
        <button className="btn btn-ghost btn-sm" onClick={() => { reset(); setOpen(true); }}>
          {existing ? '✏️ Update Bank Details' : '+ Add Payout Account'}
        </button>
      ) : (
        <div>
          <div className="form-grid-2">
            <div className="form-group" style={{ gridColumn: '1 / -1' }}>
              <label className="label">Bank *</label>
              <select className="select" value={bankCode} onChange={e => { setBankCode(e.target.value); setAccountName(''); }}>
                <option value="">Select bank…</option>
                {BANKS.map(b => <option key={b.code} value={b.code}>{b.name}</option>)}
              </select>
            </div>
            <div className="form-group">
              <label className="label">Account Number *</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input" type="text" inputMode="numeric" maxLength={10} placeholder="10-digit NUBAN"
                  value={accountNumber}
                  onChange={e => { setAccountNumber(e.target.value.replace(/\D/g, '')); setAccountName(''); }}
                />
                <button className="btn btn-ghost btn-sm" type="button" onClick={check} disabled={checking || !bank || accountNumber.length !== 10}>
                  {checking ? <span className="spin" /> : 'Check'}
                </button>
              </div>
            </div>
            <div className="form-group">
              <label className="label">Account Name</label>
              <input className="input" value={accountName} readOnly placeholder="Filled in by your bank after Check" />
            </div>
            <div className="form-group">
              <label className="label">Authenticator Code <span className="muted" style={{ fontSize: 11 }}>(if 2FA enabled)</span></label>
              <input className="input" type="text" inputMode="numeric" maxLength={6} placeholder="Optional" value={mfaCode} onChange={e => setMfaCode(e.target.value.replace(/\D/g, ''))} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            <button className="btn btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn btn-primary" disabled={saving || !accountName} onClick={save}>
              {saving ? <><span className="spin" />Saving…</> : 'Save Payout Account'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
