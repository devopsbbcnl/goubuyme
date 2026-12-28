'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/context/AuthContext';
import api from '@/services/api';
import { STATUS_BADGE, STATUS_LABEL, TicketSummary, errorMessage, timeAgo } from './helpShared';
import { ArticleCard, ArticleList, Audience, AUDIENCE_FOR_ROLE } from './articles';

const VISITOR_AUDIENCES: { key: Audience; label: string }[] = [
  { key: 'CUSTOMER', label: 'Customers' }, { key: 'VENDOR', label: 'Vendors' },
  { key: 'RIDER', label: 'Riders' }, { key: 'COMPANY', label: 'Logistics companies' },
];

interface AskReply { answered: boolean; answer: string; ai: boolean; articles: ArticleCard[] }

export default function HelpCenterPage() {
  const { user } = useAuth();
  const [picked, setPicked] = useState<Audience>('CUSTOMER');
  const audience = user?.role ? AUDIENCE_FOR_ROLE[user.role] : picked;

  const [articles, setArticles] = useState<ArticleCard[] | null>(null);
  const [askEnabled, setAskEnabled] = useState(false);
  const [articlesFailed, setArticlesFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<ArticleCard[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [reply, setReply] = useState<AskReply | null>(null);
  const [askError, setAskError] = useState('');

  const [tickets, setTickets] = useState<TicketSummary[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(true);
  const [ticketsFailed, setTicketsFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get('/help', { params: { audience } })
      .then(r => { if (alive) { setArticles(r.data.data.articles); setAskEnabled(r.data.data.askEnabled); setArticlesFailed(false); } })
      .catch(() => { if (alive) setArticlesFailed(true); });
    return () => { alive = false; };
  }, [audience]);

  // Search as the reader types, once they pause.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) return;
    let alive = true;
    const t = setTimeout(() => {
      api.get('/help', { params: { audience, q } })
        .then(r => { if (alive) setFound(r.data.data.articles); })
        .catch(() => { if (alive) setFound([]); });
    }, 600);
    return () => { alive = false; clearTimeout(t); };
  }, [query, audience]);

  useEffect(() => {
    if (!user) return;
    api.get('/support/tickets')
      .then(r => { setTickets(r.data.data ?? []); setTicketsFailed(false); })
      .catch(() => setTicketsFailed(true))
      .finally(() => setTicketsLoading(false));
  }, [user]);

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    const question = query.trim();
    if (question.length < 3 || asking) return;
    setAsking(true); setReply(null); setAskError('');
    try {
      const { data } = await api.post('/help/ask', { question, audience });
      setReply(data.data);
    } catch (err) {
      setAskError(errorMessage(err));
    } finally {
      setAsking(false);
    }
  };

  const groups = Array.from(new Set((articles ?? []).map(a => a.category)));
  const heading = { fontSize: 16, fontWeight: 800, margin: '28px 0 12px' } as const;

  return (
    <div className="page-body">
      <div className="inner" style={{ maxWidth: 860, margin: '0 auto', paddingTop: 28 }}>
        <div className="between" style={{ marginBottom: 20, flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 className="t-page">Help & Support</h1>
            <p className="muted" style={{ fontSize: 14, marginTop: 4 }}>Search for an answer, or contact us.</p>
          </div>
          <Link href={user ? '/help/new' : '/login'} className="btn btn-primary">{user ? 'Contact support' : 'Sign in to contact support'}</Link>
        </div>

        {!user && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
            {VISITOR_AUDIENCES.map(a => (
              <button key={a.key} type="button" className={`chip${picked === a.key ? ' active' : ''}`} aria-pressed={picked === a.key}
                onClick={() => { setPicked(a.key); setReply(null); }}>{a.label}</button>
            ))}
          </div>
        )}

        <form onSubmit={ask} style={{ display: 'flex', gap: 8 }}>
          <input className="input" style={{ flex: 1, minWidth: 0 }} value={query} maxLength={400} aria-label="Search help"
            placeholder={askEnabled ? 'Search, or ask a question' : 'Search help'}
            onChange={e => { setQuery(e.target.value); setReply(null); setAskError(''); if (e.target.value.trim().length < 3) setFound(null); }} />
          {askEnabled && (
            <button type="submit" className="btn btn-primary" disabled={asking || query.trim().length < 3}>
              {asking ? <span className="spin" /> : 'Ask'}
            </button>
          )}
        </form>
        {askEnabled && <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>Ask sends your question to an AI service. Don&apos;t include passwords, card numbers or other personal details.</p>}
        {askError && <div className="input-error" style={{ marginTop: 10 }}>{askError}</div>}

        {reply?.ai && (
          <div className="card card-pad" style={{ marginTop: 14 }} aria-live="polite">
            <div style={{ whiteSpace: 'pre-wrap', fontSize: 15, lineHeight: 1.6 }}>{reply.answer.replace(/\*\*/g, '')}</div>
            <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
              Written by AI from our help articles. It can be wrong. {!reply.answered && <Link href={user ? '/help/new' : '/login'} className="brand">Contact support</Link>}
            </p>
          </div>
        )}

        {reply || found ? (
          <>
            <h2 style={heading}>{reply ? 'Related articles' : 'Results'}</h2>
            {(reply?.articles ?? found ?? []).length
              ? <ArticleList articles={reply?.articles ?? found ?? []} />
              : <div className="card card-pad muted">Nothing matches. Try other words, or contact support.</div>}
          </>
        ) : articlesFailed ? (
          <div className="card card-pad muted" style={{ marginTop: 20 }}>Couldn&apos;t load help articles. Please refresh the page.</div>
        ) : !articles ? (
          <div className="sk" style={{ height: 160, borderRadius: 8, marginTop: 20 }} />
        ) : (
          groups.map(g => (
            <section key={g}>
              <h2 style={heading}>{g}</h2>
              <ArticleList articles={articles.filter(a => a.category === g)} />
            </section>
          ))
        )}

        {user && (
          <>
            <h2 style={heading}>My requests</h2>
            {ticketsLoading ? (
              <div className="sk" style={{ height: 80, borderRadius: 8 }} />
            ) : ticketsFailed ? (
              <div className="card card-pad muted">Couldn&apos;t load your requests. Please refresh the page.</div>
            ) : tickets.length === 0 ? (
              <div className="card card-pad muted">You haven&apos;t contacted support yet.</div>
            ) : (
              <div className="card" style={{ overflow: 'hidden' }}>
                {tickets.map(t => (
                  <Link key={t.id} href={`/help/${t.id}`} className="between" style={{ padding: '14px 20px', borderBottom: '1px solid var(--line)', gap: 12 }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: t.requesterUnread ? 800 : 600, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {t.requesterUnread && <span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', background: 'var(--brand)', marginRight: 8 }} />}
                        {t.subject}
                      </div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                        #{t.number} · {timeAgo(t.lastMessageAt)}{t.requesterUnread ? ' · New reply' : ''}
                      </div>
                    </div>
                    <span className={`badge ${STATUS_BADGE[t.status]}`}>{STATUS_LABEL[t.status]}</span>
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
