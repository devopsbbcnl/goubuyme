'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import Script from 'next/script';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import { useToast } from '@/components/ui/Toast';
import api from '@/services/api';
import { trackAdEvent } from '@/services/marketingTags';

const AGE_DECLINED_MESSAGE =
  'To create an account, please confirm you are 18 or older and accept the Terms of Service and Privacy Policy.';

const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ?? '';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: Record<string, unknown>) => void;
          renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void;
        };
      };
    };
  }
}

interface Props {
  next?: string;
  label?: 'signin_with' | 'signup_with' | 'continue_with';
}

export default function GoogleSignInButton({ next = '/', label = 'continue_with' }: Props) {
  const { login } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const containerRef = useRef<HTMLDivElement>(null);
  const [scriptReady, setScriptReady] = useState(false);
  const [err, setErr] = useState('');

  // A first-time Google sign-up must declare age and accept the terms before the account is created.
  const [pendingToken, setPendingToken] = useState<string | null>(null);
  const [adult, setAdult] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [creating, setCreating] = useState(false);

  const signIn = useCallback(async (idToken: string, declared: boolean) => {
    setErr('');
    try {
      const { data } = await api.post('/auth/google', {
        idToken,
        ...(declared ? { confirmedAdult: true, acceptedTerms: true } : {}),
      });
      setPendingToken(null);
      // `declared` is only sent on the "create account" step, so this counts new sign-ups, not sign-ins.
      if (declared) trackAdEvent('CompleteRegistration', { method: 'google', content_name: 'customer' });
      const d = data.data;
      login({
        id: d.user.id, name: d.user.name, email: d.user.email,
        phone: d.user.phone, avatar: d.user.avatar,
        role: d.user.role?.toLowerCase() ?? null,
      });
      toast('Signed in with Google!', 'success');
      router.replace(next);
    } catch (e: unknown) {
      const axiosErr = e as { response?: { data?: { message?: string; errors?: { code?: string }[] } } };
      if (axiosErr.response?.data?.errors?.some(x => x.code === 'AGE_CONFIRMATION_REQUIRED')) {
        setAdult(false);
        setAgreed(false);
        setPendingToken(idToken);
        return;
      }
      setErr(axiosErr.response?.data?.message ?? 'Google sign-in failed. Please try again.');
    }
  }, [login, next, router, toast]);

  const createAccount = async () => {
    if (!pendingToken) return;
    setCreating(true);
    try { await signIn(pendingToken, true); } finally { setCreating(false); }
  };

  // Closing without confirming leaves no account, so say why on the page.
  const declineAge = useCallback(() => {
    if (creating) return;
    setPendingToken(null);
    setAdult(false);
    setAgreed(false);
    setErr(AGE_DECLINED_MESSAGE);
  }, [creating]);

  useEffect(() => {
    if (!pendingToken) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') declineAge(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingToken, declineAge]);

  const handleCredential = useCallback(
    (response: { credential: string }) => signIn(response.credential, false),
    [signIn],
  );

  useEffect(() => {
    if (!scriptReady || !GOOGLE_CLIENT_ID || !containerRef.current || !window.google) return;

    // React 18 Strict Mode (dev) mounts, cleans up, then re-mounts every component once.
    // Without clearing the container first, renderButton() appends a second <div> button
    // into the same node on the re-mount, so two independent GSI click handlers end up
    // stacked in one spot — clicking triggers two popup opens and the browser blocks the
    // second one ("Opening multiple popups was blocked due to lack of user activation").
    containerRef.current.innerHTML = '';

    window.google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: handleCredential,
    });

    window.google.accounts.id.renderButton(containerRef.current, {
      theme: 'outline',
      size: 'large',
      width: 360,
      text: label,
      shape: 'rectangular',
    });
  }, [scriptReady, handleCredential, label]);

  if (!GOOGLE_CLIENT_ID) return null;

  return (
    <div>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onReady={() => setScriptReady(true)}
      />
      <div ref={containerRef} style={{ display: 'flex', justifyContent: 'center' }} />
      {pendingToken && (
        <div className="modal-overlay" onClick={e => { if (e.target === e.currentTarget) declineAge(); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-labelledby="age-consent-title">
            <div className="modal-head">
              <h3 id="age-consent-title">One last step</h3>
              <button type="button" onClick={declineAge} className="icon-btn" style={{ color: 'var(--muted)' }} aria-label="Close">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'left' }}>
              <p style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.6, margin: 0 }}>
                You're creating a new GoBuyMe account with Google. Please confirm the two points below to finish.
              </p>
              <label style={{ display: 'flex', gap: 10, fontSize: 14, lineHeight: 1.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={adult} onChange={e => setAdult(e.target.checked)}
                  style={{ marginTop: 3, accentColor: 'var(--brand)', width: 16, height: 16, flexShrink: 0 }} />
                I confirm that I am 18 years of age or older.
              </label>
              <label style={{ display: 'flex', gap: 10, fontSize: 14, lineHeight: 1.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)}
                  style={{ marginTop: 3, accentColor: 'var(--brand)', width: 16, height: 16, flexShrink: 0 }} />
                <span>
                  I agree to the <a href="/terms" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--brand)', fontWeight: 700 }}>Terms of Service</a>{' '}
                  and <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--brand)', fontWeight: 700 }}>Privacy Policy</a>.
                </span>
              </label>
              <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                <button type="button" className="btn btn-primary" style={{ flex: 1 }} disabled={!adult || !agreed || creating}
                  onClick={() => void createAccount()}>{creating ? 'Creating account…' : 'Create account'}</button>
                <button type="button" className="btn" onClick={declineAge} disabled={creating}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {err && <div className="input-error" style={{ marginTop: 10, fontSize: 13, textAlign: 'center' }}>{err}</div>}
    </div>
  );
}
