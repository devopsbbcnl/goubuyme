'use client';
import { CSSProperties, useState } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { api } from '@/lib/api';
import { uploadImage } from '@/lib/upload';

type ImageField = 'ninImageUrl' | 'selfieUrl' | 'vehicleImageUrl';

const IMAGES: { field: ImageField; label: string }[] = [
  { field: 'ninImageUrl', label: 'NIN slip / ID card' },
  { field: 'selfieUrl', label: 'Selfie' },
  { field: 'vehicleImageUrl', label: 'Vehicle photo' },
];

export interface EditableRider {
  id: string; vehicleType: string; plateNumber: string | null;
  user: { name: string; phone: string | null };
  document: {
    ninNumber: string;
    guarantorName: string | null; guarantorPhone: string | null; guarantorAddress: string | null;
    ninImageUrl: string | null; selfieUrl: string | null; vehicleImageUrl: string | null;
  } | null;
}

/** Edit a rider's details and documents on their behalf. Only what changed is sent. */
export function RiderEditForm({ rider, onCancel, onSaved }: { rider: EditableRider; onCancel: () => void; onSaved: () => void }) {
  const { theme: T } = useTheme();
  const doc = rider.document;
  const initial = {
    name: rider.user.name, phone: rider.user.phone ?? '',
    vehicleType: rider.vehicleType, plateNumber: rider.plateNumber ?? '',
    ninNumber: '',
    guarantorName: doc?.guarantorName ?? '', guarantorPhone: doc?.guarantorPhone ?? '', guarantorAddress: doc?.guarantorAddress ?? '',
  };
  const [form, setForm] = useState(initial);
  const [images, setImages] = useState<Partial<Record<ImageField, string>>>({});
  const [uploading, setUploading] = useState<ImageField | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const upload = async (field: ImageField, file: File) => {
    setUploading(field);
    setError('');
    try {
      const reference = await uploadImage(file, 'kyc');
      setImages(i => ({ ...i, [field]: reference }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      setUploading(null);
    }
  };

  const changed = (keys: (keyof typeof initial)[]) =>
    Object.fromEntries(keys.filter(k => form[k].trim() !== initial[k]).map(k => [k, form[k].trim()]));

  const save = async () => {
    const profile = changed(['name', 'phone', 'vehicleType', 'plateNumber']);
    const documents = { ...changed(['ninNumber', 'guarantorName', 'guarantorPhone', 'guarantorAddress']), ...images };
    if (!Object.keys(profile).length && !Object.keys(documents).length) { onCancel(); return; }
    setSaving(true);
    setError('');
    try {
      if (Object.keys(profile).length) await api.patch(`/admin/riders/${rider.id}`, profile);
      if (Object.keys(documents).length) await api.patch(`/admin/riders/${rider.id}/document`, documents);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  const input: CSSProperties = {
    background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4, padding: '9px 12px',
    color: T.text, fontSize: 13, outline: 'none', fontFamily: 'inherit', width: '100%', boxSizing: 'border-box',
  };
  const label: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12, fontWeight: 700, color: T.textSec };
  const grid: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 };
  const field = (key: keyof typeof initial, title: string, placeholder = '') => (
    <label style={label}>
      {title}
      <input style={input} value={form[key]} placeholder={placeholder} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))} />
    </label>
  );
  const busy = saving || uploading !== null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ fontSize: 12, color: T.textSec }}>
        Email and password can only be changed by the rider. Changing documents or guarantor details sends them back to review.
      </div>
      <div style={grid}>
        {field('name', 'Full name')}
        {field('phone', 'Phone')}
        {field('vehicleType', 'Vehicle type')}
        {field('plateNumber', 'Plate number')}
        {field('ninNumber', 'NIN (11 digits)', doc?.ninNumber ? `On record: ${doc.ninNumber}. Type to replace` : 'Not on record')}
        {field('guarantorName', 'Guarantor full name')}
        {field('guarantorPhone', 'Guarantor phone')}
        {field('guarantorAddress', 'Guarantor address')}
      </div>
      <div style={grid}>
        {IMAGES.map(({ field: key, label: title }) => (
          <label key={key} style={label}>
            {title}
            <input
              type="file" accept="image/jpeg,image/png,image/webp" disabled={busy}
              onChange={e => { const file = e.target.files?.[0]; if (file) void upload(key, file); }}
              style={{ ...input, fontWeight: 400 }}
            />
            <span style={{ fontWeight: 400 }}>
              {uploading === key ? 'Uploading…' : images[key] ? 'New photo ready to save' : doc?.[key] ? 'On record. Choose a file to replace' : 'Not on record'}
            </span>
          </label>
        ))}
      </div>
      {error && <div style={{ fontSize: 13, color: T.error }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={save} disabled={busy} style={{ padding: '9px 18px', borderRadius: 4, border: 'none', background: T.primary, color: '#fff', fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        <button onClick={onCancel} disabled={saving} style={{ padding: '9px 18px', borderRadius: 4, border: `1px solid ${T.border}`, background: 'none', color: T.text, fontSize: 12, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>
          Cancel
        </button>
      </div>
    </div>
  );
}
