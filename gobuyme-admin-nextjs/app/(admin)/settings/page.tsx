'use client';
import { useState, useEffect } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { AdminTourHelpButton, ReplayAdminTourButton, useAdminAutoTour } from '@/components/tour/AdminTour';

interface SettingsApi {
  deliveryBaseFee: number;
  deliveryPerKmRate: number;
  deliveryMaxFee: number;
  maxDeliveryRadiusKm: number;
  cancellationWindowMinutes: number;
  customerCancellationWindowMinutes: number;
  riderPoolWaitBoostMinutes?: number;
  maintenanceMode: boolean;
  requirePickupPin?: boolean;
  tier1CommissionPercent: number;
  tier2CommissionPercent: number;
  minAppVersion: string;
  latestAppVersion: string;
  storeUrlAndroid: string;
  storeUrlIos: string;
  appReleaseNotes: string;
  supportWhatsapp: string;
}

interface SettingsState {
  deliveryBaseFee: string;
  deliveryPerKmRate: string;
  deliveryMaxFee: string;
  maxDeliveryRadiusKm: string;
  cancellationWindowMinutes: string;
  customerCancellationWindowMinutes: string;
  riderPoolWaitBoostMinutes: string;
  maintenanceMode: boolean;
  requirePickupPin: boolean;
  tier1CommissionPercent: string;
  tier2CommissionPercent: string;
  minAppVersion: string;
  latestAppVersion: string;
  storeUrlAndroid: string;
  storeUrlIos: string;
  appReleaseNotes: string;
  supportWhatsapp: string;
}

const EMPTY: SettingsState = {
  deliveryBaseFee: '',
  deliveryPerKmRate: '',
  deliveryMaxFee: '',
  maxDeliveryRadiusKm: '',
  cancellationWindowMinutes: '',
  customerCancellationWindowMinutes: '',
  riderPoolWaitBoostMinutes: '',
  maintenanceMode: false,
  requirePickupPin: false,
  tier1CommissionPercent: '',
  tier2CommissionPercent: '',
  minAppVersion: '',
  latestAppVersion: '',
  storeUrlAndroid: '',
  storeUrlIos: '',
  appReleaseNotes: '',
  supportWhatsapp: '',
};

const toState = (s: SettingsApi | undefined): SettingsState => {
  if (!s) {
    return EMPTY;
  }
  return {
    deliveryBaseFee: String(s.deliveryBaseFee ?? ''),
    deliveryPerKmRate: String(s.deliveryPerKmRate ?? ''),
    deliveryMaxFee: String(s.deliveryMaxFee ?? ''),
    maxDeliveryRadiusKm: String(s.maxDeliveryRadiusKm ?? ''),
    cancellationWindowMinutes: String(s.cancellationWindowMinutes ?? ''),
    customerCancellationWindowMinutes: String(s.customerCancellationWindowMinutes ?? ''),
    riderPoolWaitBoostMinutes: String(s.riderPoolWaitBoostMinutes ?? ''),
    maintenanceMode: Boolean(s.maintenanceMode),
    requirePickupPin: Boolean(s.requirePickupPin),
    tier1CommissionPercent: String(s.tier1CommissionPercent ?? ''),
    tier2CommissionPercent: String(s.tier2CommissionPercent ?? ''),
    minAppVersion: s.minAppVersion ?? '',
    latestAppVersion: s.latestAppVersion ?? '',
    storeUrlAndroid: s.storeUrlAndroid ?? '',
    storeUrlIos: s.storeUrlIos ?? '',
    appReleaseNotes: s.appReleaseNotes ?? '',
    supportWhatsapp: s.supportWhatsapp ?? '',
  };
};

export default function SettingsPage() {
  const { theme: T } = useTheme();
  const { user } = useAuth();
  const [cfg, setCfg] = useState<SettingsState>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const canSave = user?.role === 'SUPER_ADMIN';

  useEffect(() => {
    api.get<{ data: SettingsApi }>('/admin/settings')
      .then(res => {
        // Backend responses are enveloped: { status, message, data }
        setCfg(toState(res.data));
      })
      .catch(err => {
        setError(err instanceof Error ? err.message : 'Failed to load settings');
        setCfg(EMPTY);
      })
      .finally(() => setLoading(false));
  }, []);

  const set = (key: keyof SettingsState, val: string | boolean) =>
    setCfg(c => ({ ...c, [key]: val }));

  const save = async () => {
    if (!canSave) {
      setError('Only Super Admins can update platform settings.');
      return;
    }

    setSaving(true);
    setSaved(false);
    setError('');

    try {
      // Each field is independent: empty inputs are simply not sent, leaving the saved value unchanged.
      const payload: Record<string, number | boolean | string> = { maintenanceMode: cfg.maintenanceMode, requirePickupPin: cfg.requirePickupPin };
      const numericKeys = [
        'deliveryBaseFee', 'deliveryPerKmRate', 'deliveryMaxFee',
        'maxDeliveryRadiusKm', 'cancellationWindowMinutes', 'customerCancellationWindowMinutes',
        'riderPoolWaitBoostMinutes', 'tier1CommissionPercent', 'tier2CommissionPercent',
      ] as const;
      for (const key of numericKeys) {
        const raw = cfg[key].trim();
        if (raw === '') continue;
        const n = Number(raw);
        if (!Number.isFinite(n)) continue;
        payload[key] =
          key === 'cancellationWindowMinutes' || key === 'customerCancellationWindowMinutes' || key === 'riderPoolWaitBoostMinutes'
            ? Math.round(n)
            : n;
      }
      // Version gate: empty versions / Play link are left unchanged; the App Store link may be cleared.
      for (const key of ['minAppVersion', 'latestAppVersion', 'storeUrlAndroid'] as const) {
        const raw = cfg[key].trim();
        if (raw !== '') payload[key] = raw;
      }
      if (cfg.supportWhatsapp.trim()) payload.supportWhatsapp = cfg.supportWhatsapp.trim();
      payload.storeUrlIos = cfg.storeUrlIos.trim();
      payload.appReleaseNotes = cfg.appReleaseNotes.trim();
      const res = await api.patch<{ data: SettingsApi }>('/admin/settings', payload);
      setCfg(toState(res.data));
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const inputStyle = {
    background: T.surface2,
    border: `1px solid ${T.border}`,
    borderRadius: 4,
    padding: '9px 12px',
    color: T.text,
    fontSize: 13,
    outline: 'none',
    width: '100%',
    fontFamily: 'inherit',
    boxSizing: 'border-box' as const,
  };

  const labelStyle = {
    fontSize: 12,
    fontWeight: 700,
    color: T.textSec,
    marginBottom: 6,
    display: 'block' as const,
  };

  const sectionStyle = {
    background: T.surface,
    border: `1px solid ${T.border}`,
    borderRadius: 4,
    overflow: 'hidden' as const,
  };

  const sectionHeader = {
    padding: '14px 20px',
    borderBottom: `1px solid ${T.border}`,
    fontSize: 13,
    fontWeight: 700,
    color: T.text,
    background: T.surface2,
  };

  const sectionBody = {
    padding: '20px',
    display: 'grid' as const,
    gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
    gap: 16,
  };

  useAdminAutoTour('admin.settings', !loading);

  if (loading) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 200, fontSize: 13, color: T.textSec }}>
        Loading settings...
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 20, fontWeight: 800, color: T.text }}>Settings</div>
            <AdminTourHelpButton tourId="admin.settings" />
          </div>
          <div style={{ fontSize: 13, color: T.textSec, marginTop: 2 }}>
            Live platform configuration
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <ReplayAdminTourButton />
        <button
          onClick={save}
          disabled={saving || !canSave}
          style={{
            padding: '10px 22px',
            borderRadius: 4,
            border: 'none',
            background: !canSave ? T.surface3 : saved ? T.success : T.primary,
            color: '#fff',
            fontSize: 13,
            fontWeight: 700,
            fontFamily: 'inherit',
            cursor: saving || !canSave ? 'not-allowed' : 'pointer',
            transition: 'background 0.2s',
          }}
        >
          {saving ? 'Saving...' : saved ? 'Saved' : 'Save Changes'}
        </button>
        </div>
      </div>

      {error && (
        <div style={{
          background: `${T.error}15`,
          border: `1px solid ${T.error}40`,
          borderRadius: 4,
          padding: '10px 14px',
          fontSize: 13,
          color: T.error,
        }}>
          {error}
        </div>
      )}

      {!canSave && (
        <div style={{
          background: T.surface,
          border: `1px solid ${T.border}`,
          borderRadius: 4,
          padding: '10px 14px',
          fontSize: 13,
          color: T.textSec,
        }}>
          Settings are read-only for your role. Super Admin access is required to save changes.
        </div>
      )}


      <div style={sectionStyle} data-tour="settings.delivery">
        <div style={sectionHeader}>Delivery Pricing</div>
        <div style={{ ...sectionBody, gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
          <div>
            <label style={labelStyle}>Base Fee (Naira)</label>
            <input style={inputStyle} type="number" min="0" value={cfg.deliveryBaseFee} onChange={e => set('deliveryBaseFee', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>Per KM Rate (Naira)</label>
            <input style={inputStyle} type="number" min="0" value={cfg.deliveryPerKmRate} onChange={e => set('deliveryPerKmRate', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>Max Fee (Naira)</label>
            <input style={inputStyle} type="number" min="0" value={cfg.deliveryMaxFee} onChange={e => set('deliveryMaxFee', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>Max Radius (km)</label>
            <input style={inputStyle} type="number" min="1" value={cfg.maxDeliveryRadiusKm} onChange={e => set('maxDeliveryRadiusKm', e.target.value)} />
          </div>
        </div>
      </div>

      <div style={sectionStyle} data-tour="settings.commission">
        <div style={sectionHeader}>Commission Tiers</div>
        <div style={sectionBody}>
          <div>
            <label style={labelStyle}>Tier 1 — Starter Commission (%)</label>
            <input style={inputStyle} type="number" min="0" max="50" step="0.1" value={cfg.tier1CommissionPercent} onChange={e => set('tier1CommissionPercent', e.target.value)} />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 5 }}>
              Platform cut per order for Starter Plan vendors. No promotions access.
            </div>
          </div>
          <div>
            <label style={labelStyle}>Tier 2 — Growth Commission (%)</label>
            <input style={inputStyle} type="number" min="0" max="50" step="0.1" value={cfg.tier2CommissionPercent} onChange={e => set('tier2CommissionPercent', e.target.value)} />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 5 }}>
              Platform cut per order for Growth Plan vendors. Includes promotion cards.
            </div>
          </div>
          <div style={{ gridColumn: '1 / -1', fontSize: 11, color: T.textMuted }}>
            Rate changes apply to new orders only — existing orders keep the commission captured at checkout.
          </div>
        </div>
      </div>

      <div style={sectionStyle} data-tour="settings.policy">
        <div style={sectionHeader}>Order Policy</div>
        <div style={sectionBody}>
          <div>
            <label style={labelStyle}>Customer Cancellation Window (minutes)</label>
            <input
              style={inputStyle}
              type="number"
              min="0"
              max="240"
              value={cfg.customerCancellationWindowMinutes}
              onChange={e => set('customerCancellationWindowMinutes', e.target.value)}
            />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 5 }}>
              How long after placing an order a customer may cancel it themselves — allowed only
              until the vendor accepts. Set to 0 to disable customer self-cancellation.
            </div>
          </div>
          <div>
            <label style={labelStyle}>Cancellation Window (minutes)</label>
            <input
              style={inputStyle}
              type="number"
              min="0"
              max="240"
              value={cfg.cancellationWindowMinutes}
              onChange={e => set('cancellationWindowMinutes', e.target.value)}
            />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 5 }}>
              General cancellation grace period. Vendor no-response auto-cancel is handled
              separately by the escalation service.
            </div>
          </div>
          <div>
            <label style={labelStyle}>Rider Job Pool Wait Boost (minutes)</label>
            <input
              style={inputStyle}
              type="number"
              min="0"
              max="240"
              value={cfg.riderPoolWaitBoostMinutes}
              onChange={e => set('riderPoolWaitBoostMinutes', e.target.value)}
            />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 5 }}>
              Riders see jobs nearest pickup first. A job that has waited this long for a rider moves
              to the top, marked &ldquo;Waiting&rdquo;, so far-away jobs aren&apos;t left behind. Set to 0 to turn off.
            </div>
          </div>
        </div>
      </div>

      <div style={sectionStyle}>
        <div style={sectionHeader}>Customer Support</div>
        <div style={sectionBody}>
          <div>
            <label style={labelStyle}>Support WhatsApp Number</label>
            <input
              style={inputStyle}
              type="text"
              inputMode="tel"
              placeholder="0707 890 1075 or +234 707 890 1075"
              value={cfg.supportWhatsapp}
              onChange={e => set('supportWhatsapp', e.target.value)}
            />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 5 }}>
              Used by the chat button on the website and in the mobile app. Saved in international
              format. The mobile app picks up a change the next time it is opened.
            </div>
          </div>
        </div>
      </div>

      <div style={sectionStyle} data-tour="settings.appVersion">
        <div style={sectionHeader}>Mobile App Version</div>
        <div style={sectionBody}>
          <div>
            <label style={labelStyle}>Minimum Version (forced update)</label>
            <input style={inputStyle} type="text" placeholder="1.0.0" value={cfg.minAppVersion} onChange={e => set('minAppVersion', e.target.value)} />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 5 }}>
              Apps older than this are blocked until the user updates. Format x.y.z.
            </div>
          </div>
          <div>
            <label style={labelStyle}>Latest Version (gentle prompt)</label>
            <input style={inputStyle} type="text" placeholder="1.0.0" value={cfg.latestAppVersion} onChange={e => set('latestAppVersion', e.target.value)} />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 5 }}>
              Apps older than this are asked to update once, and can dismiss it. Cannot be below the minimum.
            </div>
          </div>
          <div>
            <label style={labelStyle}>Play Store Link</label>
            <input style={inputStyle} type="text" placeholder="https://play.google.com/store/apps/details?id=…" value={cfg.storeUrlAndroid} onChange={e => set('storeUrlAndroid', e.target.value)} />
          </div>
          <div>
            <label style={labelStyle}>App Store Link</label>
            <input style={inputStyle} type="text" placeholder="Leave empty until the iOS app is published" value={cfg.storeUrlIos} onChange={e => set('storeUrlIos', e.target.value)} />
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={labelStyle}>What's New in the Latest Version</label>
            <textarea
              style={{ ...inputStyle, minHeight: 110, resize: 'vertical', lineHeight: 1.5 }}
              maxLength={1000}
              placeholder={'One change per line, in plain words. For example:\nShare your store link with customers\nFixed: promo image sometimes failed to upload'}
              value={cfg.appReleaseNotes}
              onChange={e => set('appReleaseNotes', e.target.value)}
            />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 5 }}>
              Shown to users in the app's update prompt as a list: new features and bugs fixed. Required, and must be
              rewritten, every time the latest version changes.
            </div>
          </div>
          <div style={{ gridColumn: '1 / -1', fontSize: 11, color: T.textMuted }}>
            Raise the minimum only after the new build is live in the store. Phones that cannot reach the
            server are never locked out.
          </div>
        </div>
      </div>

      <div style={sectionStyle}>
        <div style={sectionHeader}>Platform Controls</div>
        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', gap: 0 }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 0',
          }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: T.error }}>
                Maintenance Mode
              </div>
              <div style={{ fontSize: 11, color: T.textMuted, marginTop: 3 }}>
                Blocks customer, vendor, and rider API actions while admin access remains available.
              </div>
            </div>
            <button
              onClick={() => set('maintenanceMode', !cfg.maintenanceMode)}
              style={{
                width: 44,
                height: 24,
                borderRadius: 999,
                border: 'none',
                cursor: 'pointer',
                background: cfg.maintenanceMode ? T.error : T.surface3,
                position: 'relative',
                flexShrink: 0,
                transition: 'background 0.2s',
              }}
            >
              <span style={{
                position: 'absolute',
                top: 3,
                width: 18,
                height: 18,
                borderRadius: 9,
                background: '#fff',
                transition: 'left 0.2s',
                left: cfg.maintenanceMode ? 23 : 3,
              }} />
            </button>
          </div>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '14px 0',
            borderTop: `1px solid ${T.border}`,
          }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, color: T.text }}>
                Require Pickup Code
              </div>
              <div style={{ fontSize: 11, color: T.textMuted, marginTop: 3, maxWidth: 520 }}>
                Only the vendor can mark an order picked up, by entering the code shown in the assigned rider&apos;s app.
                Turn on only after riders and vendors have the app version that shows and accepts the code,
                or riders on older versions will be stuck at pickup.
              </div>
            </div>
            <button
              onClick={() => set('requirePickupPin', !cfg.requirePickupPin)}
              style={{
                width: 44,
                height: 24,
                borderRadius: 999,
                border: 'none',
                cursor: 'pointer',
                background: cfg.requirePickupPin ? T.primary : T.surface3,
                position: 'relative',
                flexShrink: 0,
                transition: 'background 0.2s',
              }}
            >
              <span style={{
                position: 'absolute',
                top: 3,
                width: 18,
                height: 18,
                borderRadius: 9,
                background: '#fff',
                transition: 'left 0.2s',
                left: cfg.requirePickupPin ? 23 : 3,
              }} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
