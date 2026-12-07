'use client';

import { useState } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { api } from '@/lib/api';

interface Summary {
  headline: string;
  overview: string;
  keyPoints: { title: string; explanation: string }[];
  watchOuts: string[];
  nextSteps: string[];
  caveats: string[];
}

interface SummaryResponse {
  data: { summary: Summary; unverified: string[]; remainingToday: number; model: string };
}

/**
 * "Explain these numbers": sends the figures the page is showing to the backend, which asks
 * Claude for a plain-language read-out. Give it a `key` that changes with the page's filters,
 * so a summary of old figures never sits next to new ones.
 *
 * `getFigures` must return only aggregate counts (the backend drops anything else anyway).
 */
export function AiSummaryCard({
  page,
  getFigures,
  disabled,
}: {
  page: 'onboarding' | 'app-usage';
  getFigures: () => unknown;
  disabled?: boolean;
}) {
  const { theme: T } = useTheme();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SummaryResponse['data'] | null>(null);

  // The summary runs as a background job (it outlasts the hosting's per-request time limit):
  // start it, then check every couple of seconds until it's done.
  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      const start = await api.post<{ data: { jobId: string } }>('/admin/analytics/ai-summary', { page, data: getFigures() });
      const deadline = Date.now() + 3 * 60_000;
      while (Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 2500));
        const poll = await api.get<{ data: { status: 'running' } | { status: 'failed'; message: string } | ({ status: 'done' } & SummaryResponse['data']) }>(
          `/admin/analytics/ai-summary/${start.data.jobId}`,
        );
        const d = poll.data;
        if (d.status === 'running') continue;
        if (d.status === 'failed') throw new Error(d.message);
        setResult(d);
        return;
      }
      throw new Error('The summary is taking too long. Please try again.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The AI summary failed.');
    } finally {
      setLoading(false);
    }
  };

  const list = (title: string, items: string[], color: string) =>
    items.length > 0 && (
      <div style={{ marginTop: 14 }}>
        <div style={{ fontSize: 12, fontWeight: 800, color, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>{title}</div>
        <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
          {items.map((t, i) => <li key={i} style={{ fontSize: 13, color: T.text, lineHeight: 1.5 }}>{t}</li>)}
        </ul>
      </div>
    );

  return (
    <div style={{ background: T.surface, border: `1px solid ${result ? T.primary : T.border}`, borderRadius: 4, padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 800, color: T.text }}>✨ Explain these numbers</div>
          <div style={{ fontSize: 12, color: T.textSec, marginTop: 2 }}>
            A plain-language summary of the figures on this page, written by AI.
          </div>
        </div>
        <button
          onClick={run}
          disabled={loading || disabled}
          style={{
            padding: '8px 14px', borderRadius: 4, border: 'none',
            background: loading || disabled ? T.surface3 : T.primary,
            color: loading || disabled ? T.textSec : '#fff',
            fontSize: 12, fontWeight: 700, fontFamily: 'inherit',
            cursor: loading || disabled ? 'default' : 'pointer',
          }}
        >
          {loading ? 'Reading the numbers…' : result ? 'Refresh summary' : 'Summarise'}
        </button>
      </div>

      {error && (
        <div style={{ marginTop: 12, fontSize: 13, color: T.error, background: T.errorBg, padding: '8px 12px', borderRadius: 4 }}>
          {error}
        </div>
      )}

      {result && (
        <div style={{ marginTop: 16 }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: T.text, lineHeight: 1.4 }}>{result.summary.headline}</div>
          <p style={{ fontSize: 13, color: T.textSec, lineHeight: 1.6, margin: '8px 0 0' }}>{result.summary.overview}</p>

          {result.summary.keyPoints.length > 0 && (
            <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
              {result.summary.keyPoints.map((k, i) => (
                <div key={i} style={{ background: T.surface2, borderRadius: 4, padding: 12 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: T.text }}>{k.title}</div>
                  <div style={{ fontSize: 12, color: T.textSec, lineHeight: 1.5, marginTop: 4 }}>{k.explanation}</div>
                </div>
              ))}
            </div>
          )}

          {list('Worth watching', result.summary.watchOuts, T.warning)}
          {list('Suggested next steps', result.summary.nextSteps, T.success)}
          {list('Keep in mind', result.summary.caveats, T.textSec)}

          {result.unverified.length > 0 && (
            <div style={{ marginTop: 14, fontSize: 12, color: T.warning, background: T.warningBg, padding: '8px 12px', borderRadius: 4, lineHeight: 1.5 }}>
              These figures in the summary don’t appear on this page, so check them before relying on them: {result.unverified.join(', ')}
            </div>
          )}

          <div style={{ marginTop: 12, fontSize: 11, color: T.textMuted }}>
            AI can get things wrong — check important points against the figures above. {result.remainingToday} summar{result.remainingToday === 1 ? 'y' : 'ies'} left for you today.
          </div>
        </div>
      )}
    </div>
  );
}
