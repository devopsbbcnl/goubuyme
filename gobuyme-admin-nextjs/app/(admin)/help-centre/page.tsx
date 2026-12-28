'use client';
/**
 * Help centre: the articles customers, vendors, riders and companies read on the website and app,
 * what they looked for and did not find, and the switch for the "Ask" assistant.
 */
import { useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { Btn, Grid, PageHead, Pills, Section, Stat, Tabs, Tag, useApi, useStyles, when } from '@/components/intel/ui';

type Audience = 'ALL' | 'CUSTOMER' | 'VENDOR' | 'RIDER' | 'COMPANY';
const AUDIENCES: { key: Audience; label: string }[] = [
  { key: 'ALL', label: 'Everyone' }, { key: 'CUSTOMER', label: 'Customers' }, { key: 'VENDOR', label: 'Vendors' },
  { key: 'RIDER', label: 'Riders' }, { key: 'COMPANY', label: 'Companies' },
];

interface Article {
  id: string; slug: string; audience: Audience; category: string; title: string; summary: string; body: string;
  keywords: string[]; sortOrder: number; published: boolean; origin: 'SEED' | 'ADMIN';
  helpfulYes: number; helpfulNo: number; updatedBy: string | null; updatedAt: string;
}
interface HelpData { articles: Article[]; ask: { enabled: boolean; configured: boolean; model: string; dailyCap: number } }
interface Insights {
  searchesWithNothing: { query: string; times: number }[];
  unanswered: { id: string; question: string; audience: string | null; createdAt: string }[];
  questions30d: number; answered30d: number; aiCalls30d: number; aiCalls24h: number;
  unhelpful: { id: string; title: string; helpfulYes: number; helpfulNo: number }[];
}

type Draft = { id?: string; origin?: string; slug: string; audience: Audience; category: string; title: string; summary: string; body: string; keywords: string; sortOrder: number; published: boolean };
const EMPTY: Draft = { slug: '', audience: 'CUSTOMER', category: '', title: '', summary: '', body: '', keywords: '', sortOrder: 100, published: true };

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

export default function HelpCentreAdminPage() {
  const { user } = useAuth();
  const canEdit = user?.role === 'SUPER_ADMIN' || user?.role === 'OPERATIONS_ADMIN';
  const isSuper = user?.role === 'SUPER_ADMIN';
  const { T, card, th, td, input, muted } = useStyles();
  const help = useApi<HelpData>('/admin/help');
  const insights = useApi<Insights>('/admin/help/insights');

  const [tab, setTab] = useState<'articles' | 'gaps'>('articles');
  const [audience, setAudience] = useState<Audience | 'ANY'>('ANY');
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setBusy(true); setError('');
    try { await fn(); after?.(); help.reload(); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  const save = () => {
    if (!draft) return;
    const data = {
      audience: draft.audience, category: draft.category, title: draft.title, summary: draft.summary, body: draft.body,
      keywords: draft.keywords.split(',').map((k) => k.trim()).filter(Boolean),
      sortOrder: draft.sortOrder, published: draft.published,
    };
    run(() => (draft.id ? api.patch(`/admin/help/${draft.id}`, data) : api.post('/admin/help', { ...data, slug: draft.slug || slugify(draft.title) })), () => setDraft(null));
  };

  const edit = (a: Article) => { setError(''); setDraft({ ...a, keywords: a.keywords.join(', ') }); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  const ask = help.data?.ask;
  const shown = (help.data?.articles ?? []).filter((a) =>
    (audience === 'ANY' || a.audience === audience) && `${a.title} ${a.category}`.toLowerCase().includes(query.trim().toLowerCase()));
  const label = (a: string | null) => AUDIENCES.find((x) => x.key === a)?.label ?? 'Not stated';
  const field = (name: string, node: React.ReactNode) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: T.textSec }}>{name}</span>{node}
    </label>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHead title="Help Centre" sub="Articles shown on the website and in the app. Changes are live as soon as you save."
        actions={canEdit && !draft ? <Btn kind="primary" onClick={() => { setError(''); setDraft(EMPTY); }}>New article</Btn> : undefined} />

      {(help.error || error) && <div style={{ ...card, color: T.error, fontSize: 13 }}>{error || help.error}</div>}

      {ask && (
        <Section title={'"Ask" assistant'} sub={`Answers only from published articles. Model ${ask.model}, at most ${ask.dailyCap} questions a day.`}
          actions={<>
            <Tag tone={ask.enabled && ask.configured ? 'good' : 'neutral'}>{ask.enabled && ask.configured ? 'On' : 'Off'}</Tag>
            {isSuper && <Btn disabled={busy || (!ask.enabled && !ask.configured)} onClick={() => run(() => api.put('/admin/help/ask', { enabled: !ask.enabled }))}>{ask.enabled ? 'Switch off' : 'Switch on'}</Btn>}
          </>}>
          <div style={muted}>
            {!ask.configured
              ? 'No Anthropic API key is set on the server, so Ask only lists matching articles.'
              : 'Each answered question costs money (about $0.0006 on Claude Haiku). When off, Ask only lists matching articles.'}
          </div>
        </Section>
      )}

      {draft && (
        <Section title={draft.id ? 'Edit article' : 'New article'}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {field('Title', <input style={input} maxLength={120} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />)}
            <Grid min={220}>
              {field('Who it is for', <select style={input} value={draft.audience} onChange={(e) => setDraft({ ...draft, audience: e.target.value as Audience })}>
                {AUDIENCES.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
              </select>)}
              {field('Category', <input style={input} maxLength={60} value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value })} />)}
              {field('Order (lower shows first)', <input style={input} type="number" min={0} value={draft.sortOrder} onChange={(e) => setDraft({ ...draft, sortOrder: Number(e.target.value) })} />)}
              {!draft.id && field('Web address (optional)', <input style={input} maxLength={80} placeholder={slugify(draft.title)} value={draft.slug} onChange={(e) => setDraft({ ...draft, slug: e.target.value })} />)}
            </Grid>
            {field('Summary (one line)', <input style={input} maxLength={240} value={draft.summary} onChange={(e) => setDraft({ ...draft, summary: e.target.value })} />)}
            {field('Article', <textarea style={{ ...input, resize: 'vertical' }} rows={14} maxLength={8000} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />)}
            <div style={muted}>Blank line = new paragraph. Start a line with &quot;## &quot; for a heading, &quot;- &quot; for a bullet, &quot;1. &quot; for a step. Use **bold** for button names. No links or images.</div>
            {field('Search words (comma separated)', <input style={input} value={draft.keywords} onChange={(e) => setDraft({ ...draft, keywords: e.target.value })} />)}
            <label style={{ fontSize: 13, color: T.text, display: 'flex', gap: 8 }}>
              <input type="checkbox" checked={draft.published} onChange={(e) => setDraft({ ...draft, published: e.target.checked })} /> Published
            </label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Btn kind="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</Btn>
              <Btn onClick={() => setDraft(null)}>Cancel</Btn>
              {draft.id && draft.origin === 'ADMIN' && (
                <Btn kind="danger" disabled={busy} onClick={() => { if (window.confirm('Delete this article?')) run(() => api.del(`/admin/help/${draft.id}`), () => setDraft(null)); }}>Delete</Btn>
              )}
            </div>
          </div>
        </Section>
      )}

      <Tabs tabs={[{ key: 'articles' as const, label: 'Articles' }, { key: 'gaps' as const, label: 'What people could not find' }]} value={tab} onChange={setTab} />

      {tab === 'articles' && (
        <Section title={`${shown.length} article${shown.length === 1 ? '' : 's'}`} flush
          actions={<input style={{ ...input, width: 200 }} placeholder="Search titles" value={query} onChange={(e) => setQuery(e.target.value)} />}>
          <div style={{ padding: '12px 18px' }}>
            <Pills options={[{ key: 'ANY' as const, label: 'All' }, ...AUDIENCES]} value={audience} onChange={setAudience} />
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr>{['Title', 'For', 'Category', 'Helpful', 'Updated', ''].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>
                {shown.map((a) => (
                  <tr key={a.id}>
                    <td style={{ ...td, color: T.text, fontWeight: 600 }}>{a.title} {!a.published && <Tag tone="warn">hidden</Tag>}</td>
                    <td style={td}>{label(a.audience)}</td>
                    <td style={td}>{a.category}</td>
                    <td style={td}>{a.helpfulYes} yes · {a.helpfulNo} no</td>
                    <td style={td}>{when(a.updatedAt)}{a.updatedBy ? ` · ${a.updatedBy}` : ''}</td>
                    <td style={td}>{canEdit && <Btn onClick={() => edit(a)}>Edit</Btn>}</td>
                  </tr>
                ))}
                {!help.loading && !shown.length && <tr><td style={td} colSpan={6}>No articles.</td></tr>}
              </tbody>
            </table>
          </div>
        </Section>
      )}

      {tab === 'gaps' && insights.error && <div style={{ ...card, color: T.error, fontSize: 13 }}>{insights.error}</div>}
      {tab === 'gaps' && insights.data && (() => {
        const i = insights.data;
        const list = (title: string, empty: string, rows: { key: string; main: string; side: string }[]) => (
          <Section title={title} flush>
            {rows.length ? rows.map((r) => (
              <div key={r.key} style={{ ...td, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ color: T.text }}>{r.main}</span><span style={{ whiteSpace: 'nowrap' }}>{r.side}</span>
              </div>
            )) : <div style={td}>{empty}</div>}
          </Section>
        );
        return (
          <>
            <Grid>
              <Stat label="Questions asked (30 days)" value={i.questions30d} />
              <Stat label="Answered from articles" value={i.answered30d} />
              <Stat label="Paid AI calls (30 days)" value={i.aiCalls30d} />
              <Stat label="Paid AI calls (24 hours)" value={i.aiCalls24h} />
            </Grid>
            {list('Searches that found nothing (30 days)', 'None recorded.', i.searchesWithNothing.map((s) => ({ key: s.query, main: s.query, side: `${s.times}×` })))}
            {list('Questions without an answer (30 days)', 'None recorded.', i.unanswered.map((q) => ({ key: q.id, main: q.question, side: `${label(q.audience)} · ${when(q.createdAt)}` })))}
            {list('Articles marked not helpful', 'None.', i.unhelpful.map((a) => ({ key: a.id, main: a.title, side: `${a.helpfulNo} no · ${a.helpfulYes} yes` })))}
          </>
        );
      })()}
    </div>
  );
}
