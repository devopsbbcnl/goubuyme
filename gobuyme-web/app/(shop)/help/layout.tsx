'use client';

import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import { CustomerNav } from '@/components/layout/CustomerNav';
import { CustomerFooter } from '@/components/layout/CustomerFooter';

const HOME: Record<string, string> = { vendor: '/vendor', rider: '/rider', logistics_company: '/company' };

/** Help is open to everyone: customers and visitors get the shop header, other roles a way back. */
export default function HelpLayout({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  const home = user?.role ? HOME[user.role] : undefined;

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      {home ? (
        <header style={{ padding: '14px 20px', borderBottom: '1px solid var(--line)' }}>
          <Link href={home} className="brand" style={{ fontSize: 14, fontWeight: 700 }}>← Back to dashboard</Link>
        </header>
      ) : (
        <CustomerNav />
      )}
      <main style={{ flex: 1, paddingBottom: home ? 40 : 0 }}>{children}</main>
      {!home && <CustomerFooter />}
    </div>
  );
}
