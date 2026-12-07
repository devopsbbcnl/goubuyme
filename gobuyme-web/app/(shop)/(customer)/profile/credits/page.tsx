'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import api from '@/services/api';

interface CreditEntry {
  id: string;
  type: 'CREDIT' | 'DEBIT';
  amount: number;
  balanceAfter: number;
  label: string;
  orderId: string | null;
  orderNumber: string | null;
  createdAt: string;
}

interface CreditData {
  balance: number;
  freeDeliveryCredits: number;
  transactions: CreditEntry[];
  nextBefore: string | null;
}

const naira = (n: number) => `₦${n.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;
const when = (iso: string) =>
  new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' });

const BackIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" />
  </svg>
);

export default function StoreCreditPage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [data, setData] = useState<CreditData | null>(null);
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  useEffect(() => {
    if (!authLoading && !user) router.replace('/login?next=/profile/credits');
  }, [authLoading, user, router]);

  const load = useCallback(async () => {
    setError(false);
    try {
      const { data: res } = await api.get('/store-credit');
      setData(res.data);
    } catch { setError(true); }
  }, []);

  useEffect(() => { if (user) load(); }, [user, load]);

  const loadMore = async () => {
    if (!data?.nextBefore) return;
    setLoadingMore(true);
    try {
      const { data: res } = await api.get('/store-credit', { params: { before: data.nextBefore } });
      setData({ ...res.data, transactions: [...data.transactions, ...res.data.transactions] });
    } catch { /* keep what we have; the button stays for a retry */ }
    finally { setLoadingMore(false); }
  };

  if (authLoading || !user) return null;

  return (
    <div className="page-body">
      <div className="inner" style={{ maxWidth: 680, paddingTop: 40, paddingBottom: 80 }}>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 28 }}>
          <Link
            href="/profile"
            aria-label="Back to profile"
            style={{
              width: 36, height: 36, borderRadius: 'var(--r)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'var(--surface2)', color: 'var(--text2)',
            }}
          >
            <BackIcon />
          </Link>
          <h1 style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.2 }}>Store Credit</h1>
        </div>

        {error && (
          <div className="card card-pad" style={{ textAlign: 'center' }}>
            <p className="muted" style={{ fontSize: 14 }}>We couldn’t load your store credit.</p>
            <button className="btn btn-ghost btn-sm" onClick={load} style={{ marginTop: 12 }}>Try again</button>
          </div>
        )}

        {!error && !data && (
          <div className="card card-pad">
            <div className="sk" style={{ height: 14, width: '30%', borderRadius: 4 }} />
            <div className="sk" style={{ height: 32, width: '45%', borderRadius: 4, marginTop: 12 }} />
          </div>
        )}

        {data && (
          <>
            <div className="card card-pad" style={{ marginBottom: 16 }}>
              <p className="muted" style={{ fontSize: 13, fontWeight: 600 }}>Available balance</p>
              <p style={{ fontSize: 34, fontWeight: 800, color: 'var(--brand)', marginTop: 4 }}>{naira(data.balance)}</p>
              <p className="muted" style={{ fontSize: 13, marginTop: 8, lineHeight: 1.5 }}>
                {data.balance > 0
                  ? 'Applied automatically at checkout on your next order. It can’t be withdrawn or transferred.'
                  : 'Refunds for cancelled orders and credit from GoBuyMe appear here and are used automatically at checkout.'}
              </p>
              {data.freeDeliveryCredits > 0 && (
                <p style={{ fontSize: 13, marginTop: 12, fontWeight: 600 }}>
                  🚚 You also have {data.freeDeliveryCredits} free deliver{data.freeDeliveryCredits === 1 ? 'y' : 'ies'} from referrals.
                </p>
              )}
            </div>

            <div className="card card-pad">
              <h2 style={{ fontWeight: 800, fontSize: 15, marginBottom: 12 }}>History</h2>
              {data.transactions.length === 0 ? (
                <p className="muted" style={{ fontSize: 14 }}>No store credit activity yet.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {data.transactions.map((t, i) => (
                    <div
                      key={t.id}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 12, padding: '12px 0',
                        borderTop: i === 0 ? 'none' : '1px solid var(--line)',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <p style={{ fontSize: 14, fontWeight: 600 }}>{t.label}</p>
                        <p className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                          {when(t.createdAt)}
                          {t.orderId && t.orderNumber && (
                            <> · <Link href={`/orders/${t.orderId}`} style={{ color: 'var(--brand)' }}>Order #{t.orderNumber}</Link></>
                          )}
                        </p>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <p style={{ fontSize: 14, fontWeight: 800, color: t.type === 'CREDIT' ? 'var(--success)' : 'var(--text)' }}>
                          {t.type === 'CREDIT' ? '+' : '−'}{naira(t.amount)}
                        </p>
                        <p className="muted" style={{ fontSize: 11, marginTop: 2 }}>Balance {naira(t.balanceAfter)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {data.nextBefore && (
                <button className="btn btn-ghost btn-sm" onClick={loadMore} disabled={loadingMore} style={{ marginTop: 12, width: '100%' }}>
                  {loadingMore ? 'Loading…' : 'Show older'}
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
