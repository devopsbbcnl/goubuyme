'use client';
import Image from 'next/image';
import { useState, useEffect, FormEvent, CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';

type Step = 'password' | 'code' | 'setup';
interface SetupInfo { qrCode: string; manualKey: string; email: string }

const homeFor = (role: string) => (role === 'SOCIAL_MEDIA' ? '/smois' : role === 'STAFF' ? '/my-hr' : '/dashboard');
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 6);

export default function LoginPage() {
  const { theme: T } = useTheme();
  const { login, completeMfaSetup, user, loading } = useAuth();
  const router = useRouter();

  const [step, setStep] = useState<Step>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [emailCode, setEmailCode] = useState('');
  const [setupToken, setSetupToken] = useState('');
  const [setup, setSetup] = useState<SetupInfo | null>(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!loading && user) router.replace(homeFor(user.role));
  }, [loading, user, router]);

  const startSetup = async (token: string) => {
    const res = await fetch('/api/auth/mfa/enroll/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ setupToken: token }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message ?? 'Could not start two-factor setup.');
    setSetup(data.data as SetupInfo);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      if (step === 'setup') {
        const u = await completeMfaSetup(setupToken, code, emailCode);
        router.replace(homeFor(u.role));
        return;
      }
      const result = await login(email, password, step === 'code' ? code : undefined);
      if (result.step === 'done') {
        router.replace(homeFor(result.user.role));
      } else if (result.step === 'mfa') {
        setStep('code');
        setCode('');
        if (result.message) setError(result.message);
      } else {
        setSetupToken(result.setupToken);
        setStep('setup');
        setCode('');
        await startSetup(result.setupToken);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmitting(false);
    }
  };

  const backToPassword = () => {
    setStep('password');
    setCode('');
    setEmailCode('');
    setSetup(null);
    setSetupToken('');
    setPassword('');
    setError('');
  };

  if (loading) return null;

  const label: CSSProperties = { display: 'block', fontSize: 12, fontWeight: 700, color: T.textSec, marginBottom: 6 };
  const input: CSSProperties = {
    width: '100%', boxSizing: 'border-box',
    background: T.surface2, border: `1px solid ${T.border}`,
    borderRadius: 4, padding: '10px 14px',
    color: T.text, fontSize: 16, outline: 'none',
    fontFamily: 'inherit',
  };
  const codeInput: CSSProperties = { ...input, letterSpacing: 6, textAlign: 'center', fontSize: 20, fontWeight: 700 };
  const note: CSSProperties = { fontSize: 13, color: T.textSec, lineHeight: 1.5, marginBottom: 16 };

  const subtitle =
    step === 'code' ? 'Two-factor sign-in' : step === 'setup' ? 'Set up two-factor sign-in' : 'Sign in to your admin account';
  const buttonText = submitting
    ? (step === 'setup' ? 'Turning on…' : step === 'code' ? 'Checking…' : 'Signing in…')
    : (step === 'setup' ? 'Turn on and sign in' : step === 'code' ? 'Verify' : 'Sign In');
  const canSubmit =
    !submitting && (step !== 'code' || code.length === 6) && (step !== 'setup' || (!!setup && code.length === 6 && emailCode.length === 6));

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: T.bg, fontFamily: 'var(--font-jakarta), sans-serif', padding: '24px 0',
    }}>
      <div style={{ width: '100%', maxWidth: 400, padding: '0 20px' }}>
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: 32 }}>
          <Image src="/icon.png" alt="GoBuyMe" width={64} height={64} style={{ borderRadius: 14, marginBottom: 16 }} />
          <div style={{ fontSize: 20, fontWeight: 800, color: T.text }}>GoBuyMe Admin</div>
          <div style={{ fontSize: 13, color: T.textSec, marginTop: 4 }}>{subtitle}</div>
        </div>

        {/* Card */}
        <div style={{
          background: T.surface, border: `1px solid ${T.border}`,
          borderRadius: 4, padding: 28,
        }}>
          <form onSubmit={handleSubmit}>
            {step === 'password' && (
              <>
                <div style={{ marginBottom: 16 }}>
                  <label style={label}>Email</label>
                  <input
                    type="email" value={email} onChange={e => setEmail(e.target.value)} required
                    autoComplete="username" placeholder="Enter username or email" style={input}
                  />
                </div>
                <div style={{ marginBottom: 20 }}>
                  <label style={label}>Password</label>
                  <input
                    type="password" value={password} onChange={e => setPassword(e.target.value)} required
                    autoComplete="current-password" placeholder="••••••••" style={input}
                  />
                </div>
              </>
            )}

            {step === 'code' && (
              <>
                <p style={note}>Open your authenticator app and enter the 6-digit code for GoBuyMe Admin.</p>
                <div style={{ marginBottom: 20 }}>
                  <label style={label}>Authenticator code</label>
                  <input
                    value={code} onChange={e => setCode(digits(e.target.value))} required autoFocus
                    inputMode="numeric" autoComplete="one-time-code" placeholder="000000" style={codeInput}
                  />
                </div>
              </>
            )}

            {step === 'setup' && (
              <>
                <p style={note}>
                  Admin accounts now need a code from an authenticator app (Google Authenticator, Microsoft
                  Authenticator, 1Password, Authy) every time you sign in.
                </p>
                {!setup ? (
                  <p style={note}>Preparing your setup…</p>
                ) : (
                  <>
                    <div style={{ fontSize: 13, fontWeight: 700, color: T.text, marginBottom: 8 }}>1. Scan this with your app</div>
                    <div style={{ textAlign: 'center', marginBottom: 8 }}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- data URL from the backend */}
                      <img src={setup.qrCode} alt="Authenticator QR code" width={180} height={180}
                        style={{ background: '#fff', padding: 8, borderRadius: 4 }} />
                    </div>
                    <div style={{ fontSize: 12, color: T.textSec, marginBottom: 16, wordBreak: 'break-all', textAlign: 'center' }}>
                      Can&apos;t scan? Enter this key: <span style={{ fontFamily: 'monospace', color: T.text }}>{setup.manualKey}</span>
                    </div>

                    <div style={{ fontSize: 13, fontWeight: 700, color: T.text, marginBottom: 8 }}>2. Enter the code your app shows</div>
                    <div style={{ marginBottom: 16 }}>
                      <input
                        value={code} onChange={e => setCode(digits(e.target.value))} required
                        inputMode="numeric" autoComplete="one-time-code" placeholder="000000" style={codeInput}
                      />
                    </div>

                    <div style={{ fontSize: 13, fontWeight: 700, color: T.text, marginBottom: 8 }}>3. Enter the code we emailed you</div>
                    <p style={{ ...note, marginBottom: 8 }}>Sent to {setup.email}. It expires in 10 minutes.</p>
                    <div style={{ marginBottom: 20 }}>
                      <input
                        value={emailCode} onChange={e => setEmailCode(digits(e.target.value))} required
                        inputMode="numeric" placeholder="000000" style={codeInput}
                      />
                    </div>
                  </>
                )}
              </>
            )}

            {error && (
              <div style={{
                background: `${T.error}15`, border: `1px solid ${T.error}40`,
                borderRadius: 4, padding: '10px 14px',
                fontSize: 13, color: T.error, marginBottom: 16,
              }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={!canSubmit}
              style={{
                width: '100%', padding: '11px', borderRadius: 4,
                background: canSubmit ? T.primary : T.surface3,
                border: 'none', color: '#fff', fontSize: 14, fontWeight: 700,
                fontFamily: 'inherit', cursor: canSubmit ? 'pointer' : 'not-allowed',
              }}
            >
              {buttonText}
            </button>

            {step !== 'password' && (
              <button
                type="button" onClick={backToPassword}
                style={{
                  width: '100%', marginTop: 10, padding: '9px', borderRadius: 4, background: 'transparent',
                  border: 'none', color: T.textSec, fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
                }}
              >
                Back to sign in
              </button>
            )}
          </form>
        </div>
      </div>
    </div>
  );
}
