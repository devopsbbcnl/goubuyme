'use client';

import { useReplayTour } from './useTour';
import type { TourId } from '@/lib/tours';

/** "Take the tour again" row for settings and profile pages. */
export function ReplayTourRow({ tourId, style }: { tourId: TourId; style?: React.CSSProperties }) {
  const replay = useReplayTour();
  return (
    <div className="between" style={{ gap: 12, ...style }}>
      <div>
        <div style={{ fontWeight: 600, fontSize: 14 }}>App tour</div>
        <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>A quick walk through the main screen</div>
      </div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => replay(tourId)}>Replay tour</button>
    </div>
  );
}
