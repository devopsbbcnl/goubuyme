'use client';

/** Shared pieces of the help centre: who is reading, article cards and the article body. */
import Link from 'next/link';

export type Audience = 'ALL' | 'CUSTOMER' | 'VENDOR' | 'RIDER' | 'COMPANY';

export const AUDIENCE_FOR_ROLE: Record<string, Audience> = {
  customer: 'CUSTOMER', vendor: 'VENDOR', rider: 'RIDER', logistics_company: 'COMPANY',
};

export interface ArticleCard { slug: string; title: string; summary: string; category: string; audience: Audience }

export function ArticleList({ articles }: { articles: ArticleCard[] }) {
  return (
    <div className="card" style={{ overflow: 'hidden' }}>
      {articles.map((a, i) => (
        <Link key={a.slug} href={`/help/a/${a.slug}`} style={{ display: 'block', padding: '14px 20px', borderBottom: i < articles.length - 1 ? '1px solid var(--line)' : undefined }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{a.title}</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 3 }}>{a.summary}</div>
        </Link>
      ))}
    </div>
  );
}

const bold = (text: string) => text.split(/\*\*(.+?)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));

/**
 * The article format (backend services/help/rules.ts): blank line = paragraph, "## " heading,
 * "- " bullet, "1. " step, **bold**. Rendered as text only, never as HTML.
 */
export function ArticleBody({ body }: { body: string }) {
  const out: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((t, i) => <li key={i} style={{ marginBottom: 6 }}>{bold(t)}</li>);
    const style = { paddingLeft: 22, margin: '0 0 14px', listStyleType: list.ordered ? 'decimal' : 'disc' };
    out.push(list.ordered ? <ol key={out.length} style={style}>{items}</ol> : <ul key={out.length} style={style}>{items}</ul>);
    list = null;
  };
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    const item = /^(?:([-*])|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      const ordered = !item[1];
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, items: [] };
      list.items.push(item[2]);
      continue;
    }
    flush();
    if (!line) continue;
    if (line.startsWith('## ')) out.push(<h2 key={out.length} style={{ fontSize: 16, fontWeight: 800, margin: '18px 0 8px' }}>{line.slice(3)}</h2>);
    else out.push(<p key={out.length} style={{ marginBottom: 12 }}>{bold(line)}</p>);
  }
  flush();
  return <div style={{ fontSize: 15, lineHeight: 1.65 }}>{out}</div>;
}
