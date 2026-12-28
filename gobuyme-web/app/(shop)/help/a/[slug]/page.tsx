'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useAuth } from '@/context/AuthContext';
import api from '@/services/api';
import { ArticleBody, ArticleCard, ArticleList } from '../../articles';

export default function HelpArticlePage() {
  const { slug } = useParams<{ slug: string }>();
  const { user } = useAuth();
  // Kept with the slug it belongs to, so the previous article never shows under a new address.
  const [loaded, setLoaded] = useState<{ slug: string; data: { article: ArticleCard & { body: string }; related: ArticleCard[] } | null } | null>(null);
  const data = loaded?.slug === slug ? loaded.data : null;
  const failed = loaded?.slug === slug && !loaded.data;
  const [voted, setVoted] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api.get(`/help/${slug}`)
      .then(r => { if (alive) setLoaded({ slug, data: r.data.data }); })
      .catch(() => { if (alive) setLoaded({ slug, data: null }); });
    return () => { alive = false; };
  }, [slug]);

  const vote = (helpful: boolean) => {
    setVoted(slug);
    api.post(`/help/${slug}/feedback`, { helpful }).catch(() => setVoted(null));
  };

  return (
    <div className="page-body">
      <div className="inner" style={{ maxWidth: 720, margin: '0 auto', paddingTop: 28 }}>
        <Link href="/help" className="brand" style={{ fontSize: 14, fontWeight: 700 }}>← Help & Support</Link>
        {failed ? (
          <div className="card card-pad muted" style={{ marginTop: 16 }}>This article is not available.</div>
        ) : !data ? (
          <div className="sk" style={{ height: 220, borderRadius: 8, marginTop: 16 }} />
        ) : (
          <>
            <h1 className="t-page" style={{ margin: '12px 0 18px' }}>{data.article.title}</h1>
            <div className="card card-pad"><ArticleBody body={data.article.body} /></div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
              {voted === slug ? <span className="muted" style={{ fontSize: 14 }}>Thank you for telling us.</span> : (
                <>
                  <span style={{ fontSize: 14, fontWeight: 700 }}>Was this helpful?</span>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => vote(true)}>Yes</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => vote(false)}>No</button>
                </>
              )}
              <Link href={user ? '/help/new' : '/login'} className="brand" style={{ fontSize: 14, marginLeft: 'auto' }}>Still stuck? Contact support</Link>
            </div>

            {data.related.length > 0 && (
              <>
                <h2 style={{ fontSize: 16, fontWeight: 800, margin: '28px 0 12px' }}>More on {data.article.category.toLowerCase()}</h2>
                <ArticleList articles={data.related} />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
