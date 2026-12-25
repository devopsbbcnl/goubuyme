'use client';

/**
 * Small pieces of built-in help for pages with a tour:
 * - <TourHelpButton tourId> runs the page's tour again ("?" next to the title).
 * - <HelpNote> is a short "what this is for" box placed next to a feature.
 */
import type { TourId } from '@/lib/tours';
import { runTour } from './useTour';

export function TourHelpButton({ tourId }: { tourId: TourId }) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={() => void runTour(tourId)}
      aria-label="How this page works"
      title="How this page works"
    >
      ?
    </button>
  );
}

export function HelpNote({ title, children, style }: { title?: string; children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        display: 'flex', gap: 10, border: '1px solid var(--line)', borderRadius: 4, padding: '10px 12px',
        background: 'var(--surface)', fontSize: 13, lineHeight: 1.55, ...style,
      }}
    >
      <span aria-hidden style={{ color: 'var(--brand)', fontWeight: 800 }}>i</span>
      <div>
        {title && <div style={{ fontWeight: 700, marginBottom: 2 }}>{title}</div>}
        <div className="muted">{children}</div>
      </div>
    </div>
  );
}
