'use client';
import { useCallback, useEffect, useState } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { Modal } from '@/components/ui/Modal';

type Kind = 'free_delivery' | 'percent' | 'flat';

interface Offer {
  id: string;
  title: string;
  description: string | null;
  code: string | null;
  discount: number;
  isPercent: boolean;
  minOrder: number;
  vendorId: string | null;
  vendorName: string | null;
  expiresAt: string | null;
  isActive: boolean;
  firstOrderOnly: boolean;
  isFeatured: boolean;
  createdAt: string;
  redemptions: number;
  discountLabel: string;
  type: Kind;
}

interface Draft {
  title: string;
  description: string;
  code: string;
  kind: Kind;
  amount: string;
  minOrder: string;
  expiresAt: string;
  isActive: boolean;
  firstOrderOnly: boolean;
  isFeatured: boolean;
}

const EMPTY: Draft = {
  title: '', description: '', code: '', kind: 'free_delivery', amount: '', minOrder: '',
  expiresAt: '', isActive: true, firstOrderOnly: false, isFeatured: false,
};

const toDraft = (o: Offer): Draft => ({
  title: o.title,
  description: o.description ?? '',
  code: o.code ?? '',
  kind: o.type,
  amount: o.type === 'free_delivery' ? '' : String(o.discount),
  minOrder: o.minOrder ? String(o.minOrder) : '',
  expiresAt: o.expiresAt ? o.expiresAt.slice(0, 10) : '',
  isActive: o.isActive,
  firstOrderOnly: o.firstOrderOnly,
  isFeatured: o.isFeatured,
});

const isLive = (o: Offer) => o.isActive && (!o.expiresAt || new Date(o.expiresAt) > new Date());

export default function OffersPage() {
  const { theme: T } = useTheme();
  const { user } = useAuth();
  const canEdit = user?.role === 'SUPER_ADMIN';

  const [rows, setRows] = useState<Offer[] | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [editing, setEditing] = useState<Offer | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ data: Offer[] }>('/admin/offers');
      setRows(res.data);
    } catch (e) {
      setRows(prev => prev ?? []);
      setMessage({ text: e instanceof Error ? e.message : 'Failed to load offers.', ok: false });
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const openNew = () => { setDraft(EMPTY); setFormError(''); setEditing('new'); };
  const openEdit = (o: Offer) => { setDraft(toDraft(o)); setFormError(''); setEditing(o); };
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(d => ({ ...d, [k]: v }));

  const save = async () => {
    setFormError('');
    if (draft.kind !== 'free_delivery' && !(Number(draft.amount) > 0)) { setFormError('Enter the discount amount.'); return; }
    if (draft.isFeatured && !draft.code.trim()) { setFormError('A featured offer needs a code.'); return; }
    const body = {
      title: draft.title,
      description: draft.description,
      code: draft.code.trim().toUpperCase() || null,
      discount: draft.kind === 'free_delivery' ? 0 : Number(draft.amount),
      isPercent: draft.kind === 'percent',
      minOrder: draft.minOrder ? Number(draft.minOrder) : 0,
      // End of the chosen day, so "expires 31 Dec" works all of 31 Dec.
      expiresAt: draft.expiresAt ? new Date(`${draft.expiresAt}T23:59:59`).toISOString() : null,
      isActive: draft.isActive,
      firstOrderOnly: draft.firstOrderOnly,
      isFeatured: draft.isFeatured,
    };
    setSaving(true);
    try {
      if (editing === 'new') await api.post('/admin/offers', body);
      else if (editing) await api.patch(`/admin/offers/${editing.id}`, body);
      setEditing(null);
      setMessage({ text: 'Offer saved.', ok: true });
      void load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Could not save the offer.');
    } finally { setSaving(false); }
  };

  const quick = async (o: Offer, patch: Partial<Pick<Offer, 'isActive' | 'isFeatured'>>, done: string) => {
    setBusyId(o.id); setMessage(null);
    try {
      await api.patch(`/admin/offers/${o.id}`, patch);
      setMessage({ text: done, ok: true });
      void load();
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'Could not update the offer.', ok: false });
    } finally { setBusyId(null); }
  };

  const input = { padding: '9px 12px', borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface2, color: T.text, fontSize: 13, width: '100%', boxSizing: 'border-box' as const };
  const label = { fontSize: 12, fontWeight: 700, color: T.textSec, marginBottom: 6, display: 'block' };
  const chip = (text: string, fg: string, bg: string) => (
    <span style={{ fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 4, color: fg, background: bg }}>{text}</span>
  );
  const featured = rows?.find(o => o.isFeatured && isLive(o));

  return (
    <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 280 }}>
          <h1 style={{ fontSize: 22, fontWeight: 800, color: T.text, margin: 0 }}>Offers & Codes</h1>
          <div style={{ fontSize: 13, color: T.textSec, marginTop: 4, maxWidth: 720 }}>
            Promo codes customers enter at checkout, on web and in the app. Each customer can use a code once.
            The <b>featured</b> offer is advertised on the website: the landing page, the shop&apos;s top bar and the sign-up page.
          </div>
        </div>
        {canEdit && (
          <button onClick={openNew} style={{ padding: '10px 16px', borderRadius: 4, border: 0, background: T.primary, color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer' }}>
            + New offer
          </button>
        )}
      </div>

      <div style={{ padding: '12px 14px', borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface, fontSize: 13, color: T.textSec }}>
        {featured
          ? <>On the website now: <b style={{ color: T.text }}>{featured.title}</b> with code <b style={{ color: T.text }}>{featured.code}</b>.</>
          : <>No offer is featured, so the website shows no offer. Feature one below to advertise it.</>}
      </div>

      {message && (
        <div role="status" style={{ padding: '10px 14px', borderRadius: 4, fontSize: 13, fontWeight: 600, background: message.ok ? T.successBg : T.errorBg, color: message.ok ? T.success : T.error }}>
          {message.text}
        </div>
      )}

      {rows === null ? (
        <div style={{ color: T.textMuted, fontSize: 13 }}>Loading…</div>
      ) : rows.length === 0 ? (
        <div style={{ padding: 40, textAlign: 'center', borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface, color: T.textSec, fontSize: 14 }}>
          No offers yet.
        </div>
      ) : (
        <div style={{ borderRadius: 4, border: `1px solid ${T.border}`, background: T.surface, overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ textAlign: 'left', color: T.textSec, fontSize: 12 }}>
                {['Offer', 'Code', 'Discount', 'Who can use it', 'Expires', 'Used', 'Status', ''].map(h => (
                  <th key={h} style={{ padding: '10px 14px', borderBottom: `1px solid ${T.border}`, fontWeight: 700 }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(o => {
                const live = isLive(o);
                const expired = !!o.expiresAt && new Date(o.expiresAt) <= new Date();
                return (
                  <tr key={o.id} style={{ borderBottom: `1px solid ${T.border}`, color: T.text }}>
                    <td style={{ padding: '10px 14px' }}>
                      <div style={{ fontWeight: 700 }}>{o.title}</div>
                      {o.description && <div style={{ fontSize: 12, color: T.textSec, marginTop: 2 }}>{o.description}</div>}
                    </td>
                    <td style={{ padding: '10px 14px', fontWeight: 700 }}>{o.code ?? <span style={{ color: T.textMuted }}>No code</span>}</td>
                    <td style={{ padding: '10px 14px' }}>
                      {o.discountLabel}
                      {o.minOrder > 0 && <div style={{ fontSize: 12, color: T.textSec }}>Min. order ₦{o.minOrder.toLocaleString()}</div>}
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 12, color: T.textSec }}>
                      {o.firstOrderOnly ? 'New customers (first order)' : 'Any customer'}
                      <div>{o.vendorName ? `At ${o.vendorName} only` : 'At every vendor'}</div>
                    </td>
                    <td style={{ padding: '10px 14px', fontSize: 12, color: expired ? T.error : T.textSec }}>
                      {o.expiresAt ? new Date(o.expiresAt).toLocaleDateString('en-GB', { dateStyle: 'medium' }) : 'Never'}
                    </td>
                    <td style={{ padding: '10px 14px' }}>{o.redemptions}</td>
                    <td style={{ padding: '10px 14px' }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {live ? chip('LIVE', T.success, T.successBg) : chip(expired ? 'EXPIRED' : 'OFF', T.textSec, T.surface2)}
                        {o.isFeatured && chip('FEATURED', '#fff', T.primary)}
                      </div>
                    </td>
                    <td style={{ padding: '10px 14px', whiteSpace: 'nowrap' }}>
                      {canEdit && (
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button onClick={() => openEdit(o)} style={smallBtn(T.border, T.text)}>Edit</button>
                          <button disabled={busyId === o.id} onClick={() => quick(o, { isActive: !o.isActive }, o.isActive ? `${o.title} switched off.` : `${o.title} switched on.`)} style={smallBtn(T.border, T.text)}>
                            {o.isActive ? 'Switch off' : 'Switch on'}
                          </button>
                          {!o.isFeatured && o.code && !o.vendorId && (
                            <button disabled={busyId === o.id} onClick={() => quick(o, { isFeatured: true }, `${o.title} is now on the website.`)} style={smallBtn(T.primary, T.primary)}>
                              Feature
                            </button>
                          )}
                          {o.isFeatured && (
                            <button disabled={busyId === o.id} onClick={() => quick(o, { isFeatured: false }, `${o.title} removed from the website.`)} style={smallBtn(T.border, T.textSec)}>
                              Unfeature
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!editing} onClose={() => setEditing(null)} title={editing === 'new' ? 'New offer' : 'Edit offer'} width={560}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label style={label}>Title (customers see this)</label>
            <input style={input} value={draft.title} maxLength={80} onChange={e => set('title', e.target.value)} placeholder="Free delivery on your first order" />
          </div>
          <div>
            <label style={label}>Description (optional)</label>
            <input style={input} value={draft.description} maxLength={200} onChange={e => set('description', e.target.value)} placeholder="New customers get free delivery on their first order." />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label style={label}>Code</label>
              <input style={{ ...input, textTransform: 'uppercase' }} value={draft.code} maxLength={20} onChange={e => set('code', e.target.value.replace(/\s/g, ''))} placeholder="FIRST" />
            </div>
            <div>
              <label style={label}>Type</label>
              <select style={input} value={draft.kind} onChange={e => set('kind', e.target.value as Kind)}>
                <option value="free_delivery">Free delivery</option>
                <option value="percent">% off the food</option>
                <option value="flat">₦ off the food</option>
              </select>
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
            {draft.kind !== 'free_delivery' && (
              <div>
                <label style={label}>{draft.kind === 'percent' ? 'Percent off' : 'Naira off'}</label>
                <input style={input} type="number" min={1} max={draft.kind === 'percent' ? 100 : undefined} value={draft.amount} onChange={e => set('amount', e.target.value)} />
              </div>
            )}
            <div>
              <label style={label}>Minimum order (₦)</label>
              <input style={input} type="number" min={0} value={draft.minOrder} onChange={e => set('minOrder', e.target.value)} placeholder="0" />
            </div>
            <div>
              <label style={label}>Expires (optional)</label>
              <input style={input} type="date" value={draft.expiresAt} onChange={e => set('expiresAt', e.target.value)} />
            </div>
          </div>
          {[
            { k: 'firstOrderOnly' as const, text: 'New customers only (first paid order)' },
            { k: 'isFeatured' as const, text: 'Feature on the website (replaces the current featured offer)' },
            { k: 'isActive' as const, text: 'Switched on' },
          ].map(({ k, text }) => (
            <label key={k} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 13, color: T.text, cursor: 'pointer' }}>
              <input type="checkbox" checked={draft[k]} onChange={e => set(k, e.target.checked)} style={{ width: 16, height: 16, accentColor: T.primary }} />
              {text}
            </label>
          ))}
          {editing !== 'new' && editing?.vendorId && (
            <div style={{ fontSize: 12, color: T.textSec }}>This code only works at {editing.vendorName ?? 'one vendor'}, so it can&apos;t be featured.</div>
          )}
          {formError && <div style={{ padding: '10px 14px', borderRadius: 4, fontSize: 13, fontWeight: 600, background: T.errorBg, color: T.error }}>{formError}</div>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button onClick={() => setEditing(null)} style={{ padding: '9px 16px', borderRadius: 4, border: `1px solid ${T.border}`, background: 'transparent', color: T.text, fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
            <button disabled={saving} onClick={save} style={{ padding: '9px 16px', borderRadius: 4, border: 0, background: T.primary, color: '#fff', fontWeight: 700, cursor: 'pointer', opacity: saving ? 0.6 : 1 }}>
              {saving ? 'Saving…' : 'Save offer'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

const smallBtn = (border: string, color: string) => ({
  padding: '6px 10px', borderRadius: 4, border: `1px solid ${border}`, background: 'transparent', color, fontWeight: 700, fontSize: 12, cursor: 'pointer',
});
