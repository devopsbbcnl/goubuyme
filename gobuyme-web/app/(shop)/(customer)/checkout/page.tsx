'use client';

import { Suspense, useState, useEffect, useRef, KeyboardEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { useCart } from '@/context/CartContext';
import AddressFormModal from '@/components/address/AddressFormModal';
import { useToast } from '@/components/ui/Toast';
import api from '@/services/api';
import { track } from '@/services/analytics';
import { trackAdEvent, rememberPendingPurchase } from '@/services/marketingTags';
import GoogleSignInButton from '@/components/auth/GoogleSignInButton';
import { useAutoTour } from '@/components/tour/useTour';
import { TourHelpButton } from '@/components/tour/HelpBits';

interface Address { id: string; label: string; address: string; city: string; }

// ── Password rules ────────────────────────────────────────────────────────────
const PW_RULES = [
  { key: 'length', label: 'At least 8 characters', test: (v: string) => v.length >= 8 },
  { key: 'upper',  label: 'One uppercase letter',  test: (v: string) => /[A-Z]/.test(v) },
  { key: 'lower',  label: 'One lowercase letter',  test: (v: string) => /[a-z]/.test(v) },
  { key: 'number', label: 'One number',            test: (v: string) => /[0-9]/.test(v) },
  { key: 'symbol', label: 'One symbol',            test: (v: string) => /[^A-Za-z0-9]/.test(v) },
];
const isStrongPw = (v: string) => PW_RULES.every(r => r.test(v));

function formatPhone(s: string): string {
  let d = s.replace(/\D/g, '');
  if (!d) return '';
  while (d.startsWith('234') && d.length > 10) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return `+234${d}`;
}

// ── Inline Auth Panel ─────────────────────────────────────────────────────────
type AuthStage = 'login' | 'signup' | 'otp';

function GuestAuthPanel() {
  const { login } = useAuth();
  const toast = useToast();
  const [stage, setStage] = useState<AuthStage>('login');

  // Login
  const [lEmail, setLEmail] = useState('');
  const [lPw, setLPw] = useState('');
  const [lShowPw, setLShowPw] = useState(false);
  const [lLoading, setLLoading] = useState(false);
  const [lErr, setLErr] = useState('');

  // Signup
  const [sName, setSName] = useState('');
  const [sEmail, setSEmail] = useState('');
  const [sPhone, setSPhone] = useState('');
  const [sPw, setSPw] = useState('');
  const [sCPw, setSCPw] = useState('');
  const [sShowPw, setSShowPw] = useState(false);
  const [sLoading, setSLoading] = useState(false);
  const [sErr, setSErr] = useState('');
  const [sAdult, setSAdult] = useState(false);
  const [sAgreed, setSAgreed] = useState(false);

  // OTP
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpResending, setOtpResending] = useState(false);
  const [otpErr, setOtpErr] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(60);
  const otpInputs = useRef<(HTMLInputElement | null)[]>([]);
  const pendingEmail  = useRef('');
  const pendingPw     = useRef('');
  // The OTP endpoints are keyed by userId (returned by register, and by login
  // when the email is still unverified), not by email.
  const pendingUserId = useRef('');

  const startOtpStage = (userId: string, email: string, password: string) => {
    pendingUserId.current = userId;
    pendingEmail.current  = email;
    pendingPw.current     = password;
    setOtp(['', '', '', '', '', '']);
    setOtpCooldown(60);
    setOtpErr('');
    setStage('otp');
  };

  useEffect(() => {
    if (stage !== 'otp' || otpCooldown <= 0) return;
    const t = setTimeout(() => setOtpCooldown(c => c - 1), 1000);
    return () => clearTimeout(t);
  }, [stage, otpCooldown]);

  // ── Login ──
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLErr('');
    setLLoading(true);
    try {
      const { data } = await api.post('/auth/login', { email: lEmail.trim().toLowerCase(), password: lPw });
      const d = data.data;
      login({ id: d.user.id, name: d.user.name, email: d.user.email, phone: d.user.phone, avatar: d.user.avatar, role: d.user.role?.toLowerCase() ?? null });
      toast('Welcome back!', 'success');
    } catch (err: any) {
      const status = err?.response?.status;
      const msg    = err?.response?.data?.message;
      const pending = err?.response?.data?.errors?.[0];
      if (status === 403 && pending?.requiresVerification && pending.userId) {
        // Unverified account: the backend just emailed a code — verify it here.
        startOtpStage(pending.userId, lEmail.trim().toLowerCase(), lPw);
        toast('Verify your email to continue. We sent you a code.', 'success');
        return;
      }
      if (status === 404) setLErr('No account found with this email.');
      else if (status === 401) setLErr('Incorrect password. Please try again.');
      else setLErr(msg ?? 'Login failed. Please check your credentials.');
    } finally { setLLoading(false); }
  };

  // ── Signup ──
  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sPw !== sCPw) { setSErr('Passwords do not match.'); return; }
    if (!isStrongPw(sPw)) { setSErr('Password must meet all strength requirements.'); return; }
    if (!sAdult) { setSErr('You must be 18 or older to create a GoBuyMe account.'); return; }
    if (!sAgreed) { setSErr('You must agree to the Terms of Service and Privacy Policy.'); return; }
    setSErr('');
    setSLoading(true);
    try {
      const phone = formatPhone(sPhone);
      const { data } = await api.post('/auth/register', {
        name: sName.trim(), email: sEmail.trim().toLowerCase(), password: sPw,
        role: 'CUSTOMER',
        ...(phone ? { phone } : {}),
        // Both boxes are required to submit (backend rejects sign-up without the 18+ declaration).
        acceptedTerms: true,
        confirmedAdult: true,
      });
      startOtpStage(data.data.userId, sEmail.trim().toLowerCase(), sPw);
      toast('Account created! Check your email for the code.', 'success');
    } catch (err: any) {
      const msg = err?.response?.data?.message ?? '';
      if (msg.toLowerCase().includes('email already') || err?.response?.status === 409) {
        setSErr('An account with this email already exists. Sign in instead.');
      } else {
        setSErr(msg || 'Registration failed. Please try again.');
      }
    } finally { setSLoading(false); }
  };

  // ── OTP helpers ──
  const handleOtpChange = (i: number, val: string) => {
    const d = val.replace(/\D/g, '').slice(-1);
    const next = [...otp]; next[i] = d; setOtp(next);
    if (d && i < 5) otpInputs.current[i + 1]?.focus();
  };

  const handleOtpKey = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otp[i] && i > 0) otpInputs.current[i - 1]?.focus();
  };

  const handleOtpPaste = (e: React.ClipboardEvent) => {
    const paste = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (paste.length === 6) { setOtp(paste.split('')); otpInputs.current[5]?.focus(); }
  };

  const handleVerifyOtp = async () => {
    const code = otp.join('');
    if (code.length < 6) { setOtpErr('Enter all 6 digits.'); return; }
    setOtpErr('');
    setOtpLoading(true);
    try {
      const { data } = await api.post('/auth/verify-otp', { userId: pendingUserId.current, otp: code });
      const d = data.data;
      if (d?.user) {
        login({ id: d.user.id, name: d.user.name, email: d.user.email, phone: d.user.phone, role: 'customer' });
        toast('Email verified! You\'re now signed in.', 'success');
      } else {
        // Fallback: auto-login with known credentials
        const res = await api.post('/auth/login', { email: pendingEmail.current, password: pendingPw.current });
        const r = res.data.data;
        login({ id: r.user.id, name: r.user.name, email: r.user.email, phone: r.user.phone, role: 'customer' });
        toast('Email verified! You\'re now signed in.', 'success');
      }
    } catch (err: any) {
      setOtpErr(err?.response?.data?.message ?? 'Invalid or expired code. Please try again.');
    } finally { setOtpLoading(false); }
  };

  const handleResendOtp = async () => {
    setOtpResending(true);
    try {
      await api.post('/auth/resend-otp', { userId: pendingUserId.current });
      setOtp(['', '', '', '', '', '']);
      setOtpCooldown(60);
      toast('New code sent!', 'success');
    } catch (err: any) {
      // e.g. 429 "Please wait 45s…" from the resend cooldown
      toast(err?.response?.data?.message ?? 'Failed to resend. Try again.', 'error');
    }
    finally { setOtpResending(false); }
  };

  return (
    <div className="card card-pad" style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
      <h3 style={{ fontSize: 16, fontWeight: 800, marginBottom: 20 }}>Your Account</h3>

      {stage !== 'otp' ? (
        <>
          {/* Tab switcher */}
          <div style={{ display: 'flex', background: 'var(--surface2)', borderRadius: 'var(--r)', padding: 3, gap: 3, marginBottom: 24 }}>
            {(['login', 'signup'] as AuthStage[]).map(s => (
              <button
                key={s}
                type="button"
                onClick={() => { setStage(s); setLErr(''); setSErr(''); }}
                style={{
                  flex: 1, height: 38, borderRadius: 'calc(var(--r) - 1px)',
                  fontWeight: stage === s ? 700 : 500,
                  fontSize: 14,
                  background: stage === s ? 'var(--surface)' : 'transparent',
                  color: stage === s ? 'var(--text)' : 'var(--muted)',
                  boxShadow: stage === s ? 'var(--shadow-sm)' : 'none',
                  transition: 'all .15s',
                }}
              >
                {s === 'login' ? 'Sign In' : 'Create Account'}
              </button>
            ))}
          </div>

          {/* Login form */}
          {stage === 'login' && (
            <form onSubmit={handleLogin}>
              <div className="form-group">
                <label className="label">Email address</label>
                <input className="input" type="email" value={lEmail} onChange={e => { setLEmail(e.target.value); setLErr(''); }} placeholder="you@example.com" required />
              </div>
              <div className="form-group">
                <label className="label">Password</label>
                <div style={{ position: 'relative' }}>
                  <input className="input" type={lShowPw ? 'text' : 'password'} value={lPw} onChange={e => { setLPw(e.target.value); setLErr(''); }} placeholder="••••••••" required style={{ paddingRight: 52 }} />
                  <button type="button" onClick={() => setLShowPw(s => !s)} style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)', fontSize: 13 }}>
                    {lShowPw ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
              {lErr && <div className="input-error" style={{ marginBottom: 14 }}>{lErr}</div>}
              <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={lLoading}>
                {lLoading ? <><span className="spin" />Signing in…</> : 'Sign In & Continue'}
              </button>
              <p style={{ textAlign: 'center', marginTop: 16, fontSize: 13, color: 'var(--muted)' }}>
                Don't have an account?{' '}
                <button type="button" onClick={() => { setStage('signup'); setLErr(''); }} style={{ color: 'var(--brand)', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', fontSize: 13 }}>
                  Create one
                </button>
              </p>
            </form>
          )}

          {stage === 'login' && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '20px 0' }}>
                <div style={{ flex: 1, height: 1, background: 'var(--line)' }} />
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>OR</span>
                <div style={{ flex: 1, height: 1, background: 'var(--line)' }} />
              </div>
              <GoogleSignInButton next="/checkout" label="signin_with" />
            </>
          )}

          {/* Signup form */}
          {stage === 'signup' && (
            <form onSubmit={handleSignup}>
              <div className="form-group">
                <label className="label">Full name</label>
                <input className="input" type="text" value={sName} onChange={e => { setSName(e.target.value); setSErr(''); }} placeholder="Chioma Adaeze" required />
              </div>
              <div className="form-group">
                <label className="label">Email address</label>
                <input className="input" type="email" value={sEmail} onChange={e => { setSEmail(e.target.value); setSErr(''); }} placeholder="you@example.com" required />
              </div>
              <div className="form-group">
                <label className="label">Phone number <span style={{ color: 'var(--muted)', fontWeight: 400 }}>(optional)</span></label>
                <input className="input" type="tel" value={sPhone} onChange={e => setSPhone(e.target.value)} placeholder="+234 800 000 0000" />
              </div>
              <div className="form-group">
                <label className="label">Password</label>
                <div style={{ position: 'relative' }}>
                  <input className="input" type={sShowPw ? 'text' : 'password'} value={sPw} onChange={e => { setSPw(e.target.value); setSErr(''); }} placeholder="Create a strong password" required style={{ paddingRight: 52 }} />
                  <button type="button" onClick={() => setSShowPw(s => !s)} style={{ position: 'absolute', right: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)', fontSize: 13 }}>
                    {sShowPw ? 'Hide' : 'Show'}
                  </button>
                </div>
                {/* Password strength indicator */}
                {sPw.length > 0 && (
                  <div style={{ marginTop: 8, padding: '10px 12px', background: 'var(--surface2)', borderRadius: 'var(--r)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {PW_RULES.map(r => {
                      const ok = r.test(sPw);
                      return (
                        <div key={r.key} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12 }}>
                          <span style={{ color: ok ? 'var(--success)' : 'var(--muted)', fontSize: 14, lineHeight: 1 }}>{ok ? '✓' : '○'}</span>
                          <span style={{ color: ok ? 'var(--success)' : 'var(--muted)', fontWeight: ok ? 600 : 400 }}>{r.label}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <div className="form-group">
                <label className="label">Confirm password</label>
                <input className="input" type="password" value={sCPw} onChange={e => { setSCPw(e.target.value); setSErr(''); }} placeholder="Repeat password" required />
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, margin: '4px 0 12px' }}>
                <input
                  type="checkbox"
                  id="checkout-adult"
                  checked={sAdult}
                  onChange={e => { setSAdult(e.target.checked); setSErr(''); }}
                  style={{ marginTop: 3, accentColor: 'var(--brand)', flexShrink: 0, width: 16, height: 16, cursor: 'pointer' }}
                />
                <label htmlFor="checkout-adult" style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.5, cursor: 'pointer' }}>
                  I confirm that I am 18 years of age or older.
                </label>
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, margin: '0 0 16px' }}>
                <input
                  type="checkbox"
                  id="checkout-agree"
                  checked={sAgreed}
                  onChange={e => { setSAgreed(e.target.checked); setSErr(''); }}
                  style={{ marginTop: 3, accentColor: 'var(--brand)', flexShrink: 0, width: 16, height: 16, cursor: 'pointer' }}
                />
                <label htmlFor="checkout-agree" style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.5, cursor: 'pointer' }}>
                  I agree to the{' '}
                  <Link href="/terms" target="_blank" style={{ color: 'var(--brand)', fontWeight: 700 }}>Terms of Service</Link>
                  {' '}and{' '}
                  <Link href="/privacy" target="_blank" style={{ color: 'var(--brand)', fontWeight: 700 }}>Privacy Policy</Link>.
                </label>
              </div>
              {sErr && <div className="input-error" style={{ marginBottom: 14 }}>{sErr}</div>}
              <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={sLoading || !sAdult || !sAgreed}>
                {sLoading ? <><span className="spin" />Creating account…</> : 'Create Account & Continue'}
              </button>
              <p style={{ textAlign: 'center', marginTop: 16, fontSize: 13, color: 'var(--muted)' }}>
                Already have an account?{' '}
                <button type="button" onClick={() => { setStage('login'); setSErr(''); }} style={{ color: 'var(--brand)', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', fontSize: 13 }}>
                  Sign in
                </button>
              </p>
            </form>
          )}
        </>
      ) : (
        /* OTP step */
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>📧</div>
          <h4 style={{ fontSize: 18, fontWeight: 800, marginBottom: 6 }}>Check your email</h4>
          <p className="muted" style={{ fontSize: 13, marginBottom: 4 }}>We sent a 6-digit code to</p>
          <p style={{ fontWeight: 700, fontSize: 14, marginBottom: 24 }}>{pendingEmail.current}</p>

          <div className="otp-row" onPaste={handleOtpPaste}>
            {otp.map((v, i) => (
              <input
                key={i}
                ref={el => { otpInputs.current[i] = el; }}
                className="otp-input"
                type="text"
                inputMode="numeric"
                maxLength={1}
                value={v}
                onChange={e => handleOtpChange(i, e.target.value)}
                onKeyDown={handleOtpKey(i)}
                style={{ borderColor: otpErr ? 'var(--error)' : undefined }}
                autoFocus={i === 0}
              />
            ))}
          </div>

          {otpErr && <div className="input-error" style={{ marginBottom: 16, textAlign: 'center' }}>{otpErr}</div>}

          <button className="btn btn-primary btn-block btn-lg" onClick={handleVerifyOtp} disabled={otpLoading} style={{ marginBottom: 16 }}>
            {otpLoading ? <><span className="spin" />Verifying…</> : 'Verify & Continue'}
          </button>

          <p className="muted" style={{ fontSize: 13, marginBottom: 8 }}>
            Didn't get the code?{' '}
            {otpCooldown > 0 ? (
              <span>Resend in {otpCooldown}s</span>
            ) : (
              <button onClick={handleResendOtp} disabled={otpResending} style={{ color: 'var(--brand)', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', fontSize: 13 }}>
                {otpResending ? 'Sending…' : 'Resend'}
              </button>
            )}
          </p>
          <button type="button" onClick={() => setStage('login')} style={{ color: 'var(--muted)', background: 'none', border: 'none', cursor: 'pointer', fontSize: 13 }}>
            ← Back to Sign In
          </button>
        </div>
      )}
    </div>
  );
}

// ── CheckoutContent ───────────────────────────────────────────────────────────
function CheckoutContent() {
  const { user, loading: authLoading, updateUser } = useAuth();
  const { getVendorItems } = useCart();
  const router = useRouter();
  const toast = useToast();
  const searchParams = useSearchParams();
  const vendorId = searchParams.get('vendorId') ?? '';
  const items = getVendorItems(vendorId);
  const totalAmount = items.reduce((s, i) => s + i.price * i.qty, 0);

  const [addresses, setAddresses] = useState<Address[]>([]);
  const [selectedAddr, setSelectedAddr] = useState('');
  // Adding an address happens here, in a modal, so a first-time customer never leaves checkout.
  const [addingAddress, setAddingAddress] = useState(false);
  const [addressesLoaded, setAddressesLoaded] = useState(false);
  // Backend's PaymentMethod enum has no generic "PAYSTACK" value — CARD is what's stored
  // when payment goes through Paystack's hosted checkout (as this flow always does).
  const payMethod = 'CARD';
  const [note, setNote] = useState('');
  const [placing, setPlacing] = useState(false);
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState('');

  useEffect(() => {
    setPhone(user?.phone ?? '');
  }, [user?.phone]);

  // Shown in the summary so the customer sees their credit being used before they pay.
  const [creditBalance, setCreditBalance] = useState(0);
  useEffect(() => {
    if (!user) { setCreditBalance(0); return; }
    api.get('/store-credit', { params: { limit: 1 } })
      .then(r => setCreditBalance(r.data.data?.balance ?? 0))
      .catch(() => setCreditBalance(0));
  }, [user]);

  // Once per checkout visit. The cart loads asynchronously on a hard refresh, so wait
  // for items to arrive instead of firing (or skipping) on the first empty render.
  const checkoutTrackedRef = useRef(false);
  useEffect(() => {
    if (checkoutTrackedRef.current || !vendorId || items.length === 0) return;
    checkoutTrackedRef.current = true;
    track('checkout_started', {
      vendorId,
      subtotal: totalAmount,
      itemCount: items.reduce((s, i) => s + i.qty, 0),
    });
    trackAdEvent('InitiateCheckout', { value: totalAmount, currency: 'NGN', num_items: items.reduce((s, i) => s + i.qty, 0) });
  }, [vendorId, items, totalAmount]);
  const [deliveryFee, setDeliveryFee] = useState<number | null>(null);
  const [originalDeliveryFee, setOriginalDeliveryFee] = useState<number | null>(null);
  const [freeDeliveryReason, setFreeDeliveryReason] = useState<'THRESHOLD' | 'CREDIT' | null>(null);
  const [feeLoading, setFeeLoading] = useState(false);
  // Why the fee could not be worked out (e.g. the address is in a different state from the vendor).
  const [feeError, setFeeError] = useState<string | null>(null);
  const [promoInput, setPromoInput] = useState('');
  const [promoError, setPromoError] = useState<string | null>(null);
  const [promoLoading, setPromoLoading] = useState(false);
  const [promo, setPromo] = useState<{ code: string; subtotalDiscount: number; freeDelivery: boolean } | null>(null);

  useEffect(() => {
    if (user) {
      api.get('/addresses').then(r => {
        const list = r.data.data ?? [];
        setAddresses(list);
        if (list.length) setSelectedAddr(list[0].id);
      }).catch(() => {}).finally(() => setAddressesLoaded(true));
    }
  }, [user]);

  useEffect(() => {
    if (!user || !selectedAddr || !items.length) {
      setDeliveryFee(null); setOriginalDeliveryFee(null); setFreeDeliveryReason(null); setFeeError(null); return;
    }
    setFeeLoading(true);
    setFeeError(null);
    api.get('/orders/estimate-fee', { params: { addressId: selectedAddr, vendorId } })
      .then(r => {
        const d = r.data.data;
        setDeliveryFee(d.deliveryFee);
        setOriginalDeliveryFee(d.originalDeliveryFee ?? d.deliveryFee);
        setFreeDeliveryReason(d.freeDelivery ? (d.freeDeliveryReason ?? null) : null);
      })
      .catch((err) => {
        setDeliveryFee(null); setOriginalDeliveryFee(null); setFreeDeliveryReason(null);
        setFeeError(err?.response?.data?.message ?? null);
      })
      .finally(() => setFeeLoading(false));
  }, [selectedAddr, user, items]);

  const applyPromo = async () => {
    const code = promoInput.trim();
    if (!code) return;
    setPromoLoading(true);
    setPromoError(null);
    try {
      const { data } = await api.get('/orders/validate-promo', {
        params: { code, vendorId },
      });
      const r = data.data;
      if (r?.valid) {
        setPromo({ code: r.code, subtotalDiscount: r.subtotalDiscount ?? 0, freeDelivery: !!r.freeDelivery });
      } else {
        setPromo(null);
        setPromoError(r?.reason ?? 'Invalid promo code.');
      }
    } catch (e: any) {
      setPromo(null);
      setPromoError(e?.response?.data?.message ?? 'Could not validate promo code.');
    } finally { setPromoLoading(false); }
  };

  const clearPromo = () => { setPromo(null); setPromoInput(''); setPromoError(null); };

  const place = async () => {
    if (!selectedAddr) { toast('Select a delivery address', 'error'); return; }
    if (!items.length) { toast('Your cart is empty', 'error'); return; }
    const trimmedPhone = phone.trim();
    if (!trimmedPhone) { setPhoneError('A phone number is required so the rider or vendor can reach you.'); return; }
    setPhoneError('');
    setPlacing(true);
    try {
      if (trimmedPhone !== (user?.phone ?? '')) {
        const { data: profileData } = await api.patch('/auth/profile', { phone: trimmedPhone });
        updateUser({ phone: profileData.data?.phone ?? trimmedPhone });
      }
      const { data } = await api.post('/orders', {
        deliveryAddressId: selectedAddr, paymentMethod: payMethod, note, vendorId,
        ...(promo ? { promoCode: promo.code } : {}),
      });
      const orderId = data.data?.id;
      const creditApplied: number = data.data?.creditApplied ?? 0;
      const amountToCharge: number = data.data?.amountToCharge ?? data.data?.totalAmount ?? 0;

      // Store credit fully covered the order — nothing left for Paystack to collect, so the
      // backend already marked it PAID/CONFIRMED at creation. Skip straight to the order page.
      if (amountToCharge <= 0) {
        if (orderId) trackAdEvent('Purchase', { value: grandTotal, currency: 'NGN' }, orderId);
        if (creditApplied > 0) toast(`₦${creditApplied.toLocaleString()} in store credit covered this order 🎉`, 'success');
        router.push(`/orders/${orderId}`);
        return;
      }

      // Order is created (PENDING) at this point — hand off to Paystack's hosted
      // checkout to collect payment. verifyPayment on the callback page flips it to PAID/CONFIRMED
      // and clears the cart there — not here, so a cancelled/failed payment leaves the cart intact.
      const { data: payData } = await api.post('/payments/initialize', { orderId });
      const authUrl = payData.data?.authorizationUrl;
      if (!authUrl) throw new Error('No payment link returned.');
      if (orderId) rememberPendingPurchase(orderId, amountToCharge);
      window.location.href = authUrl;
    } catch (e: any) {
      toast(e?.response?.data?.message ?? 'Failed to place order.', 'error');
    } finally { setPlacing(false); }
  };

  const promoFreeDelivery = !!promo?.freeDelivery;
  const deliveryIsFree = (deliveryFee === 0 && !!freeDeliveryReason) || promoFreeDelivery;
  const effectiveDelivery = deliveryIsFree ? 0 : (deliveryFee ?? 0);
  const promoSubtotalDiscount = promo?.subtotalDiscount ?? 0;
  const grandTotal = totalAmount + effectiveDelivery - promoSubtotalDiscount;
  // The backend spends all available credit automatically, up to the order total.
  const creditToApply = deliveryFee !== null ? Math.min(creditBalance, grandTotal) : 0;
  const amountDue = grandTotal - creditToApply;

  // Signed-in customers only: guests see a sign-in panel in place of the steps.
  useAutoTour('customer.checkout', !authLoading && !!user && items.length > 0 && !addingAddress);

  if (authLoading) return null;

  return (
    <div className="page-body">
      <div className="inner">
        <div className="between" style={{ marginBottom: 28 }}>
          <h1 className="t-page">Checkout</h1>
          {user && <TourHelpButton tourId="customer.checkout" />}
        </div>
        <div className="layout-grid">

          {/* Left column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
            {!user ? (
              /* Guest: show inline auth panel */
              <GuestAuthPanel />
            ) : (
              /* Logged-in: show normal checkout sections */
              <>
                <div className="card card-pad" data-tour="checkout.phone">
                  <h3 style={{ fontSize: 16, fontWeight: 800, marginBottom: 12 }}>📞 Contact Number</h3>
                  <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
                    Required so your rider or vendor can reach you about this delivery.
                  </p>
                  <input
                    className={`input${phoneError ? ' error' : ''}`}
                    type="tel"
                    value={phone}
                    onChange={e => { setPhone(e.target.value); setPhoneError(''); }}
                    placeholder="+234 800 000 0000"
                  />
                  {phoneError && <div className="input-error" style={{ marginTop: 6 }}>{phoneError}</div>}
                </div>

                <div className="card card-pad" data-tour="checkout.address">
                  <h3 style={{ fontSize: 16, fontWeight: 800, marginBottom: 16 }}>📍 Delivery Address</h3>
                  {addresses.length === 0 ? (
                    addressesLoaded && (
                      <div>
                        <p className="muted" style={{ fontSize: 14, marginBottom: 12 }}>Where should we deliver your order?</p>
                        <button className="btn btn-primary" onClick={() => setAddingAddress(true)}>+ Add delivery address</button>
                      </div>
                    )
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {addresses.map(a => (
                        <label key={a.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', cursor: 'pointer', padding: 14, borderRadius: 'var(--r)', border: `1.5px solid ${selectedAddr === a.id ? 'var(--brand)' : 'var(--line)'}`, background: selectedAddr === a.id ? 'var(--brand-tint)' : 'var(--surface)' }}>
                          <input type="radio" name="addr" value={a.id} checked={selectedAddr === a.id} onChange={() => setSelectedAddr(a.id)} style={{ marginTop: 2 }} />
                          <div><div style={{ fontWeight: 700, fontSize: 14 }}>{a.label}</div><div className="muted" style={{ fontSize: 13 }}>{[a.address, a.city].filter(Boolean).join(', ')}</div></div>
                        </label>
                      ))}
                      <button
                        type="button"
                        onClick={() => setAddingAddress(true)}
                        style={{ alignSelf: 'flex-start', color: 'var(--brand)', fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer', fontSize: 13, padding: 0 }}
                      >
                        + Add a new address
                      </button>
                    </div>
                  )}
                  <AddressFormModal
                    open={addingAddress}
                    onClose={() => setAddingAddress(false)}
                    onSaved={(saved) => {
                      setAddingAddress(false);
                      // Select the new address straight away; that fetches the delivery fee.
                      api.get('/addresses').then(r => {
                        const list: Address[] = r.data.data ?? [];
                        setAddresses(list);
                        const pick = (saved && list.find(a => a.id === saved.id)) ?? list[list.length - 1];
                        if (pick) setSelectedAddr(pick.id);
                      }).catch(() => {});
                    }}
                  />
                </div>

<div className="card card-pad">
                  <h3 style={{ fontSize: 16, fontWeight: 800, marginBottom: 12 }}>📝 Order Note (Optional)</h3>
                  <textarea className="textarea" placeholder="Any special instructions?" value={note} onChange={e => setNote(e.target.value)} style={{ minHeight: 80 }} />
                </div>
              </>
            )}
          </div>

          {/* Right column — always visible */}
          <div className="layout-sticky" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div className="card card-pad" data-tour="checkout.totals">
              <h3 style={{ fontSize: 17, fontWeight: 800, marginBottom: 16 }}>Order Summary</h3>
              {items.length === 0 ? (
                <p className="muted" style={{ fontSize: 14 }}>Your cart is empty.</p>
              ) : (
                <>
                  {items.map(i => (
                    <div key={i.menuItemId} className="between" style={{ fontSize: 13, marginBottom: 10 }}>
                      <span>{i.name} × {i.qty}</span>
                      <span style={{ fontWeight: 700 }}>₦{(i.price * i.qty).toLocaleString()}</span>
                    </div>
                  ))}
                  <div className="divider" />
                  <div className="between" style={{ marginBottom: 8 }}><span className="muted">Subtotal</span><span style={{ fontWeight: 700 }}>₦{totalAmount.toLocaleString()}</span></div>
                  {feeError && (
                    <p style={{ color: 'var(--danger, #d92d20)', fontSize: 13, fontWeight: 600, margin: '0 0 8px' }}>{feeError}</p>
                  )}
                  <div className="between" style={{ marginBottom: 8 }}>
                    <span className="muted">Delivery</span>
                    <span style={{ fontWeight: 700 }}>
                      {feeLoading ? '…' : deliveryFee === null ? '—'
                        : deliveryIsFree ? (
                          <>
                            {(originalDeliveryFee || deliveryFee) ? (
                              <span style={{ color: 'var(--muted)', textDecoration: 'line-through', fontWeight: 500, marginRight: 6 }}>
                                ₦{(originalDeliveryFee || deliveryFee).toLocaleString()}
                              </span>
                            ) : null}
                            <span style={{ color: 'var(--brand)' }}>FREE</span>
                          </>
                        ) : `₦${deliveryFee.toLocaleString()}`}
                    </span>
                  </div>
                  {deliveryIsFree ? (
                    <div style={{ fontSize: 12, color: 'var(--brand)', marginTop: -4, marginBottom: 8 }}>
                      {promoFreeDelivery ? `Free delivery from code ${promo?.code} 🎉`
                        : freeDeliveryReason === 'THRESHOLD' ? 'Free delivery unlocked on this order 🎉'
                        : 'Free delivery credit applied 🎉'}
                    </div>
                  ) : null}
                  {promoSubtotalDiscount > 0 ? (
                    <div className="between" style={{ marginBottom: 8 }}>
                      <span className="muted">Promo ({promo?.code})</span>
                      <span style={{ fontWeight: 700, color: 'var(--brand)' }}>−₦{promoSubtotalDiscount.toLocaleString()}</span>
                    </div>
                  ) : null}

                  {/* Promo code */}
                  {promo ? (
                    <div className="between" style={{ marginBottom: 8, fontSize: 13 }}>
                      <span style={{ color: 'var(--brand)', fontWeight: 700 }}>✓ {promo.code} applied</span>
                      <button onClick={clearPromo} style={{ background: 'none', border: 'none', color: 'var(--muted)', cursor: 'pointer', fontSize: 13, textDecoration: 'underline' }}>Remove</button>
                    </div>
                  ) : (
                    <div style={{ marginBottom: 8 }}>
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input
                          className="input"
                          placeholder="Promo code"
                          value={promoInput}
                          onChange={e => { setPromoInput(e.target.value.toUpperCase()); setPromoError(null); }}
                          onKeyDown={e => { if (e.key === 'Enter') applyPromo(); }}
                          style={{ flex: 1, textTransform: 'uppercase' }}
                        />
                        <button className="btn btn-ghost" onClick={applyPromo} disabled={promoLoading || !promoInput.trim()}>
                          {promoLoading ? '…' : 'Apply'}
                        </button>
                      </div>
                      {promoError ? <div style={{ fontSize: 12, color: 'var(--danger, #e5484d)', marginTop: 6 }}>{promoError}</div> : null}
                    </div>
                  )}
                  {creditToApply > 0 && (
                    <div className="between" style={{ marginBottom: 8 }}>
                      <span className="muted">Store credit</span>
                      <span style={{ fontWeight: 700, color: 'var(--success)' }}>−₦{creditToApply.toLocaleString()}</span>
                    </div>
                  )}
                  <div className="divider" />
                  <div className="between" style={{ marginBottom: 24 }}>
                    <span style={{ fontWeight: 700 }}>{creditToApply > 0 ? 'To pay' : 'Total'}</span>
                    <span style={{ fontWeight: 800, fontSize: 18, color: 'var(--brand)' }}>
                      {deliveryFee !== null ? `₦${amountDue.toLocaleString()}` : `₦${(totalAmount - promoSubtotalDiscount).toLocaleString()}`}
                    </span>
                  </div>
                </>
              )}
              <button
                data-tour="checkout.pay"
                className="btn btn-primary btn-block btn-lg"
                onClick={place}
                disabled={placing || !user || items.length === 0 || Boolean(feeError)}
              >
                {placing ? <><span className="spin" />Placing order…</> : !user ? 'Sign in to continue' : 'Place Order →'}
              </button>
            </div>

            {!user && (
              <p className="muted" style={{ fontSize: 12, textAlign: 'center', lineHeight: 1.5 }}>
                Sign in or create an account on the left to place your order. Already have an account?{' '}
                <Link href="/login?next=/checkout" style={{ color: 'var(--brand)', fontWeight: 600 }}>Full login page →</Link>
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CheckoutPage() {
  return <Suspense fallback={null}><CheckoutContent /></Suspense>;
}
