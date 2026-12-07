'use client';

import { useEffect, useRef, useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import LocationPickerModal from '@/components/ui/LocationPickerModal';
import api from '@/services/api';

export interface SavedAddress {
  id: string;
  label: string;
  address: string;
  city: string;
  state: string;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
}

const EMPTY_FORM = { label: '', address: '', city: '', state: '' };

const CheckIcon = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

const CloseIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

/**
 * Add or edit a delivery address in a modal, so the caller's page stays where it is
 * (checkout keeps the customer in checkout). Coordinates are required: they are confirmed
 * by geocoding the typed address, or by dropping a pin on the map.
 */
interface Props {
  open: boolean;
  editing?: SavedAddress | null;
  onClose: () => void;
  /** Called with the saved address (the server's copy when it returns one). */
  onSaved: (address: SavedAddress | null) => void;
}

// Mounted only while open, so every opening starts from a fresh form.
export default function AddressFormModal(props: Props) {
  if (!props.open) return null;
  return <AddressForm {...props} />;
}

function AddressForm({ editing = null, onClose, onSaved }: Props) {
  const toast = useToast();
  const [form, setForm] = useState(() => editing
    ? { label: editing.label, address: editing.address, city: editing.city ?? '', state: editing.state ?? '' }
    : EMPTY_FORM);
  const [latLng, setLatLng] = useState<{ lat: number; lng: number } | null>(() =>
    editing && editing.latitude != null && editing.longitude != null ? { lat: editing.latitude, lng: editing.longitude } : null);
  const [geocoding, setGeocoding] = useState(false);
  const [geocodeErr, setGeocodeErr] = useState('');
  const [saving, setSaving] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const geocodeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (geocodeTimer.current) clearTimeout(geocodeTimer.current); }, []);

  const triggerGeocode = (f: typeof form) => {
    if (geocodeTimer.current) clearTimeout(geocodeTimer.current);
    setLatLng(null);
    setGeocodeErr('');
    if (f.address.trim().length < 5 || !f.city.trim() || !f.state.trim()) return;
    setGeocoding(true);
    geocodeTimer.current = setTimeout(async () => {
      try {
        const { data } = await api.get('/geocode', {
          params: { address: f.address.trim(), city: f.city.trim(), state: f.state.trim() },
        });
        setLatLng({ lat: data.data.lat, lng: data.data.lng });
      } catch {
        setGeocodeErr('Could not confirm this location — check the address and try again.');
      } finally { setGeocoding(false); }
    }, 1200);
  };

  const setField = (key: keyof typeof form, val: string) => {
    const next = { ...form, [key]: val };
    setForm(next);
    if (key === 'address' || key === 'city' || key === 'state') triggerGeocode(next);
  };

  const handlePickOnMap = (result: { lat: number; lng: number }) => {
    setLatLng(result);
    setGeocodeErr('');
    setPickerOpen(false);
  };

  const handleSave = async () => {
    if (!form.label.trim() || !form.address.trim() || !form.city.trim() || !form.state.trim()) {
      toast('Please fill in all fields', 'error'); return;
    }
    if (!latLng) {
      toast('Location not confirmed — check the address', 'error'); return;
    }
    setSaving(true);
    try {
      const payload = {
        label: form.label.trim(), address: form.address.trim(),
        city: form.city.trim(), state: form.state.trim(),
        latitude: latLng.lat, longitude: latLng.lng,
      };
      const { data } = editing
        ? await api.put(`/addresses/${editing.id}`, payload)
        : await api.post('/addresses', payload);
      toast(editing ? 'Address updated' : 'Address added', 'success');
      onSaved((data?.data as SavedAddress | undefined) ?? null);
    } catch { toast('Could not save address', 'error'); }
    finally { setSaving(false); }
  };

  return (
    <>
      {(
        <div
          className="modal-overlay"
          onClick={e => { if (e.target === e.currentTarget) onClose(); }}
        >
          <div className="modal">
            <div className="modal-head">
              <h3>{editing ? 'Edit Address' : 'New Address'}</h3>
              <button
                onClick={onClose}
                aria-label="Close"
                style={{
                  width: 32, height: 32, borderRadius: 'var(--r)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: 'var(--muted)', background: 'var(--surface2)',
                  border: 'none', cursor: 'pointer', transition: 'background .15s',
                }}
                onMouseOver={e => (e.currentTarget.style.background = 'var(--surface3)')}
                onMouseOut={e => (e.currentTarget.style.background = 'var(--surface2)')}
              >
                <CloseIcon />
              </button>
            </div>

            <div className="modal-body">
              <div className="form-group">
                <label className="label">Label</label>
                <input
                  className="input"
                  placeholder="e.g. Home, Office, Mum's house"
                  value={form.label}
                  onChange={e => setField('label', e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="label">Street Address</label>
                <div style={{ position: 'relative' }}>
                  <input
                    className="input"
                    placeholder="e.g. 12 Aba Road, Trans Amadi"
                    value={form.address}
                    onChange={e => setField('address', e.target.value)}
                    style={{
                      paddingRight: 44,
                      borderColor: latLng ? 'var(--brand)' : geocodeErr ? 'var(--error)' : undefined,
                    }}
                  />
                  <span style={{
                    position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>
                    {geocoding && (
                      <span style={{
                        width: 14, height: 14, border: '2px solid var(--line)',
                        borderTopColor: 'var(--brand)', borderRadius: '50%',
                        display: 'inline-block', animation: 'spin .6s linear infinite',
                      }} />
                    )}
                    {!geocoding && latLng && (
                      <span style={{
                        width: 20, height: 20, borderRadius: '50%',
                        background: 'var(--brand)', color: '#fff',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}>
                        <CheckIcon />
                      </span>
                    )}
                  </span>
                </div>
                {geocodeErr && (
                  <p className="input-error" style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    {geocodeErr}
                    <button
                      type="button"
                      onClick={() => setPickerOpen(true)}
                      style={{ color: 'var(--brand)', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, padding: 0 }}
                    >
                      Pick on map
                    </button>
                  </p>
                )}
                {latLng && !geocodeErr && (
                  <p style={{ fontSize: 12, color: 'var(--success)', marginTop: 5, fontWeight: 600 }}>
                    Location confirmed
                  </p>
                )}
                {!geocodeErr && (
                  <button
                    type="button"
                    onClick={() => setPickerOpen(true)}
                    style={{ color: 'var(--brand)', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, padding: 0, marginTop: 5 }}
                  >
                    {latLng ? 'Adjust pin on map' : 'Pick on map'}
                  </button>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="label">City</label>
                  <input
                    className="input"
                    placeholder="Port Harcourt"
                    value={form.city}
                    onChange={e => setField('city', e.target.value)}
                  />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="label">State</label>
                  <input
                    className="input"
                    placeholder="Rivers"
                    value={form.state}
                    onChange={e => setField('state', e.target.value)}
                  />
                </div>
              </div>

              <p className="muted" style={{ fontSize: 12, marginTop: 12, lineHeight: 1.5 }}>
                Location is confirmed automatically once address, city, and state are filled in. Coordinates are required for delivery fee calculation.
              </p>
            </div>

            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={onClose}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={handleSave}
                disabled={saving || geocoding}
              >
                {saving ? <><span className="spin" style={{ borderColor: 'rgba(255,255,255,.3)', borderTopColor: '#fff' }} />Saving…</> : editing ? 'Save Changes' : 'Add Address'}
              </button>
            </div>
          </div>
        </div>
      )}

      <LocationPickerModal
        open={pickerOpen}
        initial={latLng}
        onCancel={() => setPickerOpen(false)}
        onConfirm={handlePickOnMap}
      />
    </>
  );
}
