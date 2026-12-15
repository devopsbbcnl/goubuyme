'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import api from '@/services/api';

interface ChecklistItem { key: string; title: string; hint: string; done: boolean; target: string }
interface Checklist { role: 'VENDOR' | 'RIDER'; items: ChecklistItem[]; doneCount: number; total: number; complete: boolean }

/** Where each checklist item leads on the website. Keys come from the backend (ChecklistTarget). */
const ROUTES: Record<string, string | null> = {
  'vendor.profile': '/vendor/profile',
  'vendor.menu': '/vendor/menu',
  'vendor.hours': '/vendor/settings',
  'vendor.payout': '/vendor/earnings',
  'vendor.identity': '/vendor/documents',
  'rider.profile': '/rider/profile',
  'rider.documents': '/rider/documents',
  'rider.payout': '/rider/earnings',
  'rider.dashboard': null, // the Online switch is on the dashboard itself
};

/**
 * The getting-started list on the vendor and rider dashboards. Worked out by the backend from what
 * the account has actually done (GET /tours/checklist); gone once everything is done.
 */
export function GettingStartedCard({ tourTarget }: { tourTarget: string }) {
  const [list, setList] = useState<Checklist | null>(null);

  useEffect(() => {
    let alive = true;
    api.get('/tours/checklist')
      .then((r) => { if (alive) setList(r.data?.data?.checklist ?? null); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);

  if (!list || list.complete) return null;
  const pct = Math.round((list.doneCount / list.total) * 100);

  return (
    <div className="card gs-card" data-tour={tourTarget}>
      <div className="gs-head">
        <div style={{ fontWeight: 800, fontSize: 16 }}>Get started</div>
        <div className="muted" style={{ fontSize: 12, fontWeight: 600 }}>{list.doneCount} of {list.total} done</div>
      </div>
      <div className="gs-track"><div className="gs-fill" style={{ width: `${pct}%` }} /></div>
      <ul className="gs-list">
        {list.items.map((item) => {
          const href = ROUTES[item.target] ?? null;
          const inner = (
            <>
              <span className={`gs-check${item.done ? ' done' : ''}`} role="img" aria-label={item.done ? 'Done' : 'Not done yet'}>{item.done ? '✓' : ''}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className={`gs-title${item.done ? ' done' : ''}`}>{item.title}</span>
                {!item.done && <span className="gs-hint">{item.hint}</span>}
              </span>
              {href && !item.done && <span className="gs-chev" aria-hidden>›</span>}
            </>
          );
          return (
            <li key={item.key}>
              {href && !item.done
                ? <Link href={href} className="gs-row">{inner}</Link>
                : <div className="gs-row">{inner}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
