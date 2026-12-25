'use client';
/**
 * Staff editing a store on the vendor's behalf: menu items (with drinks and option groups),
 * open/close, weekly hours and temporary closures. Everything goes through
 * /admin/vendors/:id/manage/*, which reuses the vendor's own rules and writes an audit row per change.
 * The vendor is told that support changed their store.
 */
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { uploadImage } from '@/lib/upload';

type Theme = Record<string, string>;

export interface EditableItem {
  id: string; name: string; description: string | null; price: number;
  image: string | null; category: string | null;
  isAvailable: boolean; isFeatured: boolean; stockQuantity: number;
  drinkOptions: { id: string; name: string; price: number; isAvailable: boolean }[];
  optionGroups: { id: string; name: string; required: boolean; items: { id: string; name: string; extraPrice: number; isAvailable: boolean }[] }[];
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const money = (n: number) => `₦${Math.round(n).toLocaleString()}`;
const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

export const manageBase = (vendorId: string) => `/admin/vendors/${vendorId}/manage`;

function useStyles(T: Theme) {
  const input: React.CSSProperties = {
    background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4, padding: '8px 10px',
    color: T.text, fontSize: 13, outline: 'none', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box',
  };
  const btn = (kind: 'primary' | 'ghost' | 'danger' = 'ghost'): React.CSSProperties => ({
    padding: '7px 12px', borderRadius: 4, fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
    border: kind === 'ghost' ? `1px solid ${T.border}` : 'none',
    background: kind === 'primary' ? T.primary : kind === 'danger' ? T.errorBg : T.surface2,
    color: kind === 'primary' ? '#fff' : kind === 'danger' ? T.error : T.text,
    whiteSpace: 'nowrap',
  });
  const label: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: T.textSec, marginBottom: 4, display: 'block' };
  return { input, btn, label };
}

/** A two-click delete, so nothing is removed by a stray click. */
export function ConfirmButton({ T, label = 'Delete', onConfirm, disabled }: { T: Theme; label?: string; onConfirm: () => void; disabled?: boolean }) {
  const [asking, setAsking] = useState(false);
  const { btn } = useStyles(T);
  if (!asking) return <button type="button" disabled={disabled} style={btn('danger')} onClick={e => { e.stopPropagation(); setAsking(true); }}>{label}</button>;
  return (
    <span style={{ display: 'inline-flex', gap: 4 }} onClick={e => e.stopPropagation()}>
      <button type="button" style={btn('danger')} onClick={() => { setAsking(false); onConfirm(); }}>Yes, {label.toLowerCase()}</button>
      <button type="button" style={btn()} onClick={() => setAsking(false)}>Cancel</button>
    </span>
  );
}

/** Shown above every editor so staff remember the vendor sees what they change. */
export function EditingNotice({ T }: { T: Theme }) {
  return (
    <div style={{ fontSize: 12, color: T.textSec, background: T.warningBg, border: `1px solid ${T.warning}`, borderRadius: 4, padding: '8px 12px', marginBottom: 12, lineHeight: 1.5 }}>
      You are editing this store on the vendor&apos;s behalf. Changes go live straight away, are recorded in the audit log under your name,
      and the vendor is told that GoBuyMe support updated their store.
    </div>
  );
}

// ─── Menu item editor ─────────────────────────────────────────────────────────

export function MenuItemEditor({ vendorId, item, categories, T, onClose, onSaved }: {
  vendorId: string; item: EditableItem | null; categories: string[]; T: Theme;
  onClose: () => void; onSaved: () => void;
}) {
  const { input, btn, label } = useStyles(T);
  const base = manageBase(vendorId);
  const [current, setCurrent] = useState<EditableItem | null>(item);
  const [form, setForm] = useState({
    name: item?.name ?? '', description: item?.description ?? '', price: item ? String(item.price) : '',
    category: item?.category ?? '', stockQuantity: item ? String(item.stockQuantity) : '0',
    isAvailable: item?.isAvailable ?? true, isFeatured: item?.isFeatured ?? false, image: item?.image ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [drink, setDrink] = useState({ name: '', price: '' });
  const [group, setGroup] = useState({ name: '', required: false });
  const [optionDraft, setOptionDraft] = useState<Record<string, { name: string; extraPrice: string }>>({});

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm(f => ({ ...f, [k]: v }));

  // Reload the item after an option change so the lists show what the server holds.
  const refresh = async (id: string) => {
    const res = await api.get<{ data: EditableItem[] }>(`${base}/menu`);
    const fresh = res.data.find(i => i.id === id);
    if (fresh) setCurrent(fresh);
    onSaved();
  };

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    try { await fn(); } catch (e) { setError(errText(e)); }
  };

  const save = async () => {
    const price = Number(form.price);
    const stock = Number(form.stockQuantity);
    if (!form.name.trim()) return setError('Item name is required.');
    if (!(price > 0)) return setError('Enter a price above 0.');
    if (!Number.isInteger(stock) || stock < 0) return setError('Stock must be a whole number, 0 or more.');
    setSaving(true);
    setError('');
    const body = {
      name: form.name.trim(), description: form.description.trim() || null, price,
      category: form.category.trim() || null, stockQuantity: stock,
      isAvailable: form.isAvailable, isFeatured: form.isFeatured, image: form.image || null,
    };
    try {
      if (current) {
        await api.patch(`${base}/menu/${current.id}`, body);
        onSaved();
        onClose();
      } else {
        const res = await api.post<{ data: EditableItem }>(`${base}/menu`, body);
        // Stay open on the new item so drinks and choices can be added next.
        setCurrent(res.data);
        onSaved();
      }
    } catch (e) {
      setError(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError('');
    try { set('image', await uploadImage(file, 'menu')); } catch (e) { setError(errText(e)); } finally { setUploading(false); }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={current ? `Edit ${current.name}` : 'Add menu item'}
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)', zIndex: 1000, display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '40px 16px', overflowY: 'auto' }}>
      <div onClick={e => e.stopPropagation()}
        style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, width: '100%', maxWidth: 620, padding: 20 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: T.text }}>{current ? `Edit ${current.name}` : 'Add menu item'}</div>
          <button type="button" onClick={onClose} style={btn()} aria-label="Close">Close</button>
        </div>
        <EditingNotice T={T} />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={label} htmlFor="mi-name">Name</label>
            <input id="mi-name" style={input} value={form.name} onChange={e => set('name', e.target.value)} />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={label} htmlFor="mi-desc">Description</label>
            <textarea id="mi-desc" style={{ ...input, minHeight: 64, resize: 'vertical' }} value={form.description} onChange={e => set('description', e.target.value)} />
          </div>
          <div>
            <label style={label} htmlFor="mi-price">Price (₦)</label>
            <input id="mi-price" style={input} inputMode="decimal" value={form.price} onChange={e => set('price', e.target.value)} />
          </div>
          <div>
            <label style={label} htmlFor="mi-stock">Stock quantity</label>
            <input id="mi-stock" style={input} inputMode="numeric" value={form.stockQuantity} onChange={e => set('stockQuantity', e.target.value)} />
          </div>
          <div>
            <label style={label} htmlFor="mi-cat">Category</label>
            <input id="mi-cat" style={input} list="mi-cats" value={form.category} onChange={e => set('category', e.target.value)} />
            <datalist id="mi-cats">{categories.map(c => <option key={c} value={c} />)}</datalist>
          </div>
          <div>
            <span style={label}>Photo</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {form.image
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={form.image} alt="" style={{ width: 40, height: 40, borderRadius: 4, objectFit: 'cover' }} />
                : <div style={{ width: 40, height: 40, borderRadius: 4, background: T.surface3 }} />}
              <label style={{ ...btn(), display: 'inline-block' }}>
                {uploading ? 'Uploading…' : form.image ? 'Change' : 'Upload'}
                <input type="file" accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }} disabled={uploading}
                  onChange={e => pickImage(e.target.files?.[0])} />
              </label>
              {form.image && <button type="button" style={btn()} onClick={() => set('image', '')}>Remove</button>}
            </div>
          </div>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: T.text }}>
            <input type="checkbox" checked={form.isAvailable} onChange={e => set('isAvailable', e.target.checked)} />
            Listed (customers can order it)
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, color: T.text }}>
            <input type="checkbox" checked={form.isFeatured} onChange={e => set('isFeatured', e.target.checked)} />
            Featured
          </label>
        </div>

        {error && <div role="alert" style={{ marginTop: 12, fontSize: 12, color: T.error }}>{error}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <button type="button" style={btn('primary')} disabled={saving || uploading} onClick={save}>
            {saving ? 'Saving…' : current ? 'Save changes' : 'Add item'}
          </button>
        </div>

        {current && (
          <div style={{ marginTop: 20, borderTop: `1px solid ${T.border}`, paddingTop: 16 }}>
            {!item && <div style={{ fontSize: 12, color: T.success, marginBottom: 12 }}>Item added. You can add drinks and choices below, or close.</div>}

            <div style={{ fontSize: 11, fontWeight: 700, color: T.textSec, marginBottom: 6 }}>DRINKS (OPTIONAL, PRICED SEPARATELY)</div>
            {current.drinkOptions.map(d => (
              <div key={d.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                <span style={{ flex: 1, fontSize: 13, color: d.isAvailable ? T.text : T.textMuted }}>{d.name} · {money(d.price)}{!d.isAvailable && ' (hidden)'}</span>
                <button type="button" style={btn()} onClick={() => run(async () => {
                  await api.patch(`${base}/menu/${current.id}/drink-options/${d.id}`, { isAvailable: !d.isAvailable });
                  await refresh(current.id);
                })}>{d.isAvailable ? 'Hide' : 'Show'}</button>
                <ConfirmButton T={T} label="Remove" onConfirm={() => run(async () => {
                  await api.del(`${base}/menu/${current.id}/drink-options/${d.id}`);
                  await refresh(current.id);
                })} />
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
              <input style={input} placeholder="Drink name" aria-label="Drink name" value={drink.name} onChange={e => setDrink(x => ({ ...x, name: e.target.value }))} />
              <input style={{ ...input, width: 120 }} placeholder="Price ₦" aria-label="Drink price" inputMode="decimal" value={drink.price} onChange={e => setDrink(x => ({ ...x, price: e.target.value }))} />
              <button type="button" style={btn()} onClick={() => run(async () => {
                if (!drink.name.trim() || drink.price === '' || Number(drink.price) < 0) throw new Error('Enter a drink name and price.');
                await api.post(`${base}/menu/${current.id}/drink-options`, { name: drink.name.trim(), price: Number(drink.price) });
                setDrink({ name: '', price: '' });
                await refresh(current.id);
              })}>Add drink</button>
            </div>

            <div style={{ fontSize: 11, fontWeight: 700, color: T.textSec, marginBottom: 6 }}>CHOICES AND ADD-ONS</div>
            {current.optionGroups.map(g => {
              const draft = optionDraft[g.id] ?? { name: '', extraPrice: '' };
              return (
                <div key={g.id} style={{ background: T.surface2, borderRadius: 4, padding: 10, marginBottom: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <span style={{ flex: 1, fontSize: 13, fontWeight: 700, color: T.text }}>{g.name}{g.required ? ' · Required' : ' · Optional'}</span>
                    <ConfirmButton T={T} label="Remove group" onConfirm={() => run(async () => {
                      await api.del(`${base}/menu/${current.id}/option-groups/${g.id}`);
                      await refresh(current.id);
                    })} />
                  </div>
                  {g.items.map(o => (
                    <div key={o.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
                      <span style={{ flex: 1, fontSize: 12, color: o.isAvailable ? T.text : T.textMuted }}>
                        {o.name}{o.extraPrice > 0 ? ` · +${money(o.extraPrice)}` : ''}{!o.isAvailable && ' (hidden)'}
                      </span>
                      <button type="button" style={btn()} onClick={() => run(async () => {
                        await api.patch(`${base}/menu/${current.id}/option-groups/${g.id}/items/${o.id}`, { isAvailable: !o.isAvailable });
                        await refresh(current.id);
                      })}>{o.isAvailable ? 'Hide' : 'Show'}</button>
                      <ConfirmButton T={T} label="Remove" onConfirm={() => run(async () => {
                        await api.del(`${base}/menu/${current.id}/option-groups/${g.id}/items/${o.id}`);
                        await refresh(current.id);
                      })} />
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                    <input style={input} placeholder="Choice name" aria-label={`New choice for ${g.name}`} value={draft.name}
                      onChange={e => setOptionDraft(d => ({ ...d, [g.id]: { ...draft, name: e.target.value } }))} />
                    <input style={{ ...input, width: 120 }} placeholder="Extra ₦" aria-label="Extra price" inputMode="decimal" value={draft.extraPrice}
                      onChange={e => setOptionDraft(d => ({ ...d, [g.id]: { ...draft, extraPrice: e.target.value } }))} />
                    <button type="button" style={btn()} onClick={() => run(async () => {
                      if (!draft.name.trim()) throw new Error('Enter a choice name.');
                      await api.post(`${base}/menu/${current.id}/option-groups/${g.id}/items`, { name: draft.name.trim(), extraPrice: Number(draft.extraPrice) || 0 });
                      setOptionDraft(d => ({ ...d, [g.id]: { name: '', extraPrice: '' } }));
                      await refresh(current.id);
                    })}>Add</button>
                  </div>
                </div>
              );
            })}
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input style={input} placeholder="New group, e.g. Choose your protein" aria-label="New option group name" value={group.name} onChange={e => setGroup(x => ({ ...x, name: e.target.value }))} />
              <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, color: T.text, whiteSpace: 'nowrap' }}>
                <input type="checkbox" checked={group.required} onChange={e => setGroup(x => ({ ...x, required: e.target.checked }))} /> Required
              </label>
              <button type="button" style={btn()} onClick={() => run(async () => {
                if (!group.name.trim()) throw new Error('Enter a group name.');
                await api.post(`${base}/menu/${current.id}/option-groups`, { name: group.name.trim(), required: group.required });
                setGroup({ name: '', required: false });
                await refresh(current.id);
              })}>Add group</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Open/close, hours and closures ───────────────────────────────────────────

export interface Availability {
  timezone: string;
  availabilityOverride: 'AUTO' | 'FORCE_OPEN' | 'FORCE_CLOSED';
  businessHours: { dayOfWeek: number; openTime: string; closeTime: string }[];
  temporaryClosures: { id: string; startAt: string; endAt: string | null; reason: string | null }[];
  availability: { isOpen: boolean; reason?: string } | null;
}

type Slot = { dayOfWeek: number; openTime: string; closeTime: string };

export function StoreHoursEditor({ vendorId, T, onChanged }: { vendorId: string; T: Theme; onChanged?: (latest: Availability) => void }) {
  const { input, btn, label } = useStyles(T);
  const base = manageBase(vendorId);
  const [data, setData] = useState<Availability | null>(null);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [closure, setClosure] = useState({ endAt: '', reason: '' });

  const load = async (): Promise<Availability | null> => {
    try {
      const res = await api.get<{ data: Availability }>(`${base}/availability`);
      setData(res.data);
      setSlots(res.data.businessHours.map(h => ({ dayOfWeek: h.dayOfWeek, openTime: h.openTime, closeTime: h.closeTime })));
      setDirty(false);
      return res.data;
    } catch (e) {
      setError(errText(e));
      return null;
    }
  };
  useEffect(() => { void load(); }, [vendorId]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true); setError(''); setNote('');
    try {
      await fn();
      const latest = await load();
      if (latest) onChanged?.(latest);
      if (done) setNote(done);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <div style={{ fontSize: 12, color: error ? T.error : T.textSec }}>{error || 'Loading store hours…'}</div>;

  const editSlot = (i: number, patch: Partial<Slot>) => { setSlots(s => s.map((x, j) => (j === i ? { ...x, ...patch } : x))); setDirty(true); };
  const MODES: [Availability['availabilityOverride'], string][] = [
    ['AUTO', 'Follow opening hours'], ['FORCE_OPEN', 'Always open'], ['FORCE_CLOSED', 'Closed'],
  ];

  return (
    <div>
      <EditingNotice T={T} />
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: data.availability?.isOpen ? T.success : T.textSec }}>
          Store is {data.availability?.isOpen ? 'open' : 'closed'} now
        </span>
        {MODES.map(([mode, text]) => (
          <button key={mode} type="button" disabled={busy}
            style={{ ...btn(data.availabilityOverride === mode ? 'primary' : 'ghost') }}
            onClick={() => run(() => api.patch(`${base}/availability`, { mode }), 'Open/closed mode updated.')}>{text}</button>
        ))}
      </div>

      <span style={label}>Weekly opening hours ({data.timezone})</span>
      {DAYS.map((day, d) => {
        const daySlots = slots.map((s, i) => ({ s, i })).filter(x => x.s.dayOfWeek === d);
        return (
          <div key={day} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', padding: '6px 0', borderTop: `1px solid ${T.border}` }}>
            <span style={{ width: 90, fontSize: 12, color: T.text, fontWeight: 600 }}>{day}</span>
            {daySlots.length === 0 && <span style={{ fontSize: 12, color: T.textMuted }}>Closed</span>}
            {daySlots.map(({ s, i }) => (
              <span key={i} style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
                <input type="time" aria-label={`${day} opens`} style={{ ...input, width: 110, padding: '5px 8px' }} value={s.openTime} onChange={e => editSlot(i, { openTime: e.target.value })} />
                <span style={{ color: T.textSec }}>–</span>
                <input type="time" aria-label={`${day} closes`} style={{ ...input, width: 110, padding: '5px 8px' }} value={s.closeTime} onChange={e => editSlot(i, { closeTime: e.target.value })} />
                <button type="button" style={btn()} aria-label={`Remove ${day} slot`} onClick={() => { setSlots(x => x.filter((_, j) => j !== i)); setDirty(true); }}>×</button>
              </span>
            ))}
            <button type="button" style={btn()} onClick={() => { setSlots(x => [...x, { dayOfWeek: d, openTime: '09:00', closeTime: '21:00' }]); setDirty(true); }}>+ Hours</button>
          </div>
        );
      })}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 10 }}>
        {dirty && <button type="button" style={btn()} disabled={busy} onClick={() => void load()}>Undo</button>}
        <button type="button" style={btn('primary')} disabled={busy || !dirty}
          onClick={() => run(() => api.put(`${base}/business-hours`, { hours: slots }), 'Opening hours saved.')}>Save hours</button>
      </div>

      <div style={{ marginTop: 18 }}>
        <span style={label}>Temporary closures</span>
        {data.temporaryClosures.length === 0 && <div style={{ fontSize: 12, color: T.textMuted, marginBottom: 8 }}>None.</div>}
        {data.temporaryClosures.map(c => (
          <div key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
            <span style={{ flex: 1, fontSize: 12, color: T.text }}>
              {new Date(c.startAt).toLocaleString('en-NG')} → {c.endAt ? new Date(c.endAt).toLocaleString('en-NG') : 'until reopened'}{c.reason ? ` · ${c.reason}` : ''}
            </span>
            <ConfirmButton T={T} label="End closure" disabled={busy} onConfirm={() => run(() => api.del(`${base}/temporary-closures/${c.id}`), 'Closure removed.')} />
          </div>
        ))}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div>
            <label style={label} htmlFor="tc-end">Closed until (empty = until reopened)</label>
            <input id="tc-end" type="datetime-local" style={{ ...input, width: 220 }} value={closure.endAt} onChange={e => setClosure(c => ({ ...c, endAt: e.target.value }))} />
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <label style={label} htmlFor="tc-reason">Reason (optional)</label>
            <input id="tc-reason" style={input} value={closure.reason} onChange={e => setClosure(c => ({ ...c, reason: e.target.value }))} />
          </div>
          <button type="button" style={btn()} disabled={busy} onClick={() => run(async () => {
            await api.post(`${base}/temporary-closures`, {
              endAt: closure.endAt ? new Date(closure.endAt).toISOString() : null,
              ...(closure.reason.trim() ? { reason: closure.reason.trim() } : {}),
            });
            setClosure({ endAt: '', reason: '' });
          }, 'Store closed temporarily.')}>Close store now</button>
        </div>
      </div>

      {error && <div role="alert" style={{ marginTop: 10, fontSize: 12, color: T.error }}>{error}</div>}
      {note && <div role="status" style={{ marginTop: 10, fontSize: 12, color: T.success }}>{note}</div>}
    </div>
  );
}
