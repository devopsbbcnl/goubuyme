'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/Toast';
import Image from 'next/image';
import api from '@/services/api';
import { useAutoTour } from '@/components/tour/useTour';
import { TourHelpButton } from '@/components/tour/HelpBits';

// Flat shape returned by GET /riders/me/available-jobs (see rider.controller.ts getAvailableJobs)
interface Job {
  orderId: string; orderNumber: string;
  vendor: string; vendorAddress?: string | null; vendorImg?: string | null;
  customer: string; customerPhone?: string | null; customerAddress: string;
  itemCount: number; fee: number;
  distanceKm: number | null; eta: string | null;
  // Boosted to the top because it has waited for a rider past the admin threshold.
  waiting?: boolean; waitingMinutes?: number;
}

// Browser position for nearest-first sorting. Never blocks the list: on denial or no quick fix,
// the backend falls back to the rider's last saved position.
const currentPosition = (): Promise<{ lat: number; lng: number } | null> =>
  new Promise(resolve => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { maximumAge: 60_000, timeout: 4000 },
    );
  });

export default function RiderJobsPage() {
  const router = useRouter();
  const toast = useToast();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [accepting, setAccepting] = useState<string | null>(null);

  const load = async () => {
    const pos = await currentPosition();
    api.get('/riders/me/available-jobs', { params: pos ? { lat: pos.lat, lng: pos.lng } : undefined })
      .then(r => setJobs(r.data.data ?? [])).catch(() => {}).finally(() => setLoading(false));
  };

  useEffect(() => { load(); const id = setInterval(load, 15000); return () => clearInterval(id); }, []);

  useAutoTour('rider.jobs', !loading);

  const accept = async (orderId: string) => {
    setAccepting(orderId);
    try {
      await api.post(`/riders/me/accept/${orderId}`);
      toast('Job accepted!', 'success');
      router.push('/rider/active');
    } catch (e: any) {
      toast(e?.response?.data?.message ?? 'Failed to accept job', 'error');
      setAccepting(null);
    }
  };

  return (
    <div>
      <div className="between" style={{ marginBottom: 24 }}>
        <div>
          <h1 className="t-page">Available Jobs</h1>
          <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>Nearest pickup first · refreshes every 15 seconds</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <TourHelpButton tourId="rider.jobs" />
          <button className="btn btn-ghost btn-sm" onClick={load} data-tour="jobs.refresh">↻ Refresh</button>
        </div>
      </div>

      {loading ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
          {[1,2,3].map(i => <div key={i} className="sk" style={{ height: 200 }} />)}
        </div>
      ) : jobs.length === 0 ? (
        <div className="empty"><div className="emoji">🏍️</div><h3>No jobs right now</h3><p>Jobs only reach you while you are online. Check that you are online on your dashboard, and this list will update by itself.</p></div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 16 }}>
          {jobs.map((job, idx) => (
            <div key={job.orderId} className="card" style={{ overflow: 'hidden' }} data-tour={idx === 0 ? 'jobs.firstCard' : undefined}>
              <div className="between" style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)' }}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  {job.vendorImg ? <Image src={job.vendorImg} alt="" width={44} height={44} style={{ borderRadius: 6, objectFit: 'cover' }} /> : <div style={{ width: 44, height: 44, borderRadius: 6, background: 'var(--surface2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20 }}>🏪</div>}
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{job.vendor}</div>
                    <div className="muted" style={{ fontSize: 12 }}>#{job.orderNumber}</div>
                    {job.waiting && (
                      <span style={{ display: 'inline-block', marginTop: 4, background: '#D97706', color: '#fff', fontSize: 10, fontWeight: 800, borderRadius: 999, padding: '2px 8px' }}>
                        ⏱ Waiting{job.waitingMinutes != null ? ` ${job.waitingMinutes} min` : ''}
                      </span>
                    )}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: 'var(--rider)' }}>+₦{job.fee?.toLocaleString()}</div>
                  <div className="muted" style={{ fontSize: 11 }}>delivery fee</div>
                </div>
              </div>

              <div className="route" style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)' }}>
                <div className="pt pick"><div className="gnode"><div className="o" /><div className="ln" /></div><div className="ad"><div className="lab">Pick up</div><div className="val">{job.vendor}</div>{job.vendorAddress && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{job.vendorAddress}</div>}</div></div>
                <div className="pt drop"><div className="gnode"><div className="o" /></div><div className="ad"><div className="lab">Deliver to</div><div className="val">{job.customer}{job.customerPhone && ` · ${job.customerPhone}`}</div><div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{job.customerAddress}</div></div></div>
              </div>

              <div style={{ padding: '10px 16px' }}>
                <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
                  {job.itemCount} item{job.itemCount === 1 ? '' : 's'}
                  {job.distanceKm != null && <span> · 📍 {job.distanceKm.toFixed(1)} km{job.eta ? ` · ⏱ ${job.eta}` : ''}</span>}
                </div>
                <button className="btn btn-rider btn-block" onClick={() => accept(job.orderId)} disabled={accepting === job.orderId}>
                  {accepting === job.orderId ? <><span className="spin" />Accepting…</> : '🏍️ Accept Job'}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
