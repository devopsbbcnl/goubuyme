'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { api } from '@/lib/api';
import { uploadImage } from '@/lib/upload';
import { formatEmailText } from '@/lib/emailFormat';

type Audience = 'ALL' | 'CUSTOMERS' | 'VENDORS' | 'RIDERS' | 'LOGISTICS_COMPANIES' | 'USER';
type EmailType = 'SERVICE' | 'PROMOTIONAL';

interface Broadcast {
  id: string;
  title: string;
  body: string;
  audience: Audience;
  targetUserName: string | null;
  targetUserEmail: string | null;
  recipientCount: number;
  pushCount: number;
  sendInApp: boolean;
  sendEmail: boolean;
  emailType: EmailType | null;
  emailImageUrl: string | null;
  emailCount: number;
  authorName: string;
  createdAt: string;
}

interface Reach { recipients: number; pushReachable: number; emailService: number; emailPromotional: number }

interface Recipient { id: string; name: string; email: string; phone: string | null; role: string }

const AUDIENCES: Array<{ value: Audience; label: string }> = [
  { value: 'ALL', label: 'Everyone' },
  { value: 'CUSTOMERS', label: 'Customers' },
  { value: 'VENDORS', label: 'Vendors' },
  { value: 'RIDERS', label: 'Riders' },
  { value: 'LOGISTICS_COMPANIES', label: 'Logistics companies' },
  { value: 'USER', label: 'One user' },
];
const AUDIENCE_LABEL = Object.fromEntries(AUDIENCES.map(a => [a.value, a.label])) as Record<Audience, string>;

// Whole groups only: an export is never a single person.
const EXPORT_AUDIENCES = AUDIENCES.filter(a => a.value !== 'USER');

const TITLE_MAX = 80;
const BODY_MAX = 500;
const EMAIL_BODY_MAX = 3000;
const MERGE_FIELDS: Array<[string, string]> = [
  ['name', 'First name'],
  ['full_name', 'Full name'],
  ['business_name', 'Business name'],
  ['dashboard_link', 'Dashboard link'],
];

const fmt = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

export default function BroadcastsPage() {
  const { theme: T } = useTheme();
  const { user } = useAuth();
  const canSend = user?.role === 'SUPER_ADMIN' || user?.role === 'OPERATIONS_ADMIN';

  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<Audience>('ALL');
  const [target, setTarget] = useState<Recipient | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Recipient[] | null>(null);
  const [reach, setReach] = useState<Reach | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [inApp, setInApp] = useState(true);
  const [email, setEmail] = useState(false);
  const [emailType, setEmailType] = useState<EmailType>('SERVICE');
  const [emailBody, setEmailBody] = useState('');
  const [emailImage, setEmailImage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [exportAudience, setExportAudience] = useState<Audience>('ALL');
  const [exportMarketingOnly, setExportMarketingOnly] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const [rows, setRows] = useState<Broadcast[] | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);

  const load = useCallback(async (p: number, append: boolean) => {
    try {
      const res = await api.get<{ data: Broadcast[]; pagination: { totalPages: number } }>(`/admin/broadcasts?page=${p}&limit=20`);
      setRows(prev => (append && prev ? [...prev, ...res.data] : res.data));
      setPage(p);
      setTotalPages(res.pagination.totalPages);
    } catch (e) {
      setRows(prev => prev ?? []);
      setMessage({ text: e instanceof Error ? e.message : 'Failed to load broadcasts.', ok: false });
    }
  }, []);

  useEffect(() => { void load(1, false); }, [load]);

  // How many people the chosen audience reaches, shown before anything is sent.
  useEffect(() => {
    setReach(null);
    setConfirming(false);
    if (audience === 'USER' && !target) return;
    let live = true;
    const qs = audience === 'USER' ? `audience=USER&targetUserId=${target!.id}` : `audience=${audience}`;
    api.get<{ data: Reach }>(`/admin/broadcasts/preview?${qs}`)
      .then(res => { if (live) setReach(res.data); })
      .catch(() => {});
    return () => { live = false; };
  }, [audience, target]);

  // Look up the one account to message as the admin types.
  useEffect(() => {
    if (audience !== 'USER' || target || query.trim().length < 2) { setResults(null); return; }
    let live = true;
    const t = setTimeout(() => {
      api.get<{ data: Recipient[] }>(`/admin/broadcasts/recipients?q=${encodeURIComponent(query.trim())}`)
        .then(res => { if (live) setResults(res.data); })
        .catch(() => { if (live) setResults([]); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [audience, target, query]);

  // Push text is one shared string, so merge fields only work when the message is email-only.
  const mergeInShared = inApp && /\{\{/.test(`${title} ${body}`);
  // On an email-only send the short message is optional: the email message can stand in for it.
  const emailOnly = email && !inApp;
  const messageOk = body.trim().length >= 3 || (emailOnly && emailBody.trim().length >= 3);
  const valid = title.trim().length >= 3 && messageOk && (audience !== 'USER' || !!target)
    && (inApp || email) && !mergeInShared && (!email || emailBody.trim().length === 0 || emailBody.trim().length >= 3)
    && !uploading;
  const audienceName = audience === 'USER' && target ? target.name : AUDIENCE_LABEL[audience];
  // How many accounts the email will actually go to: a promotion skips those who opted out.
  const emailReach = reach ? (emailType === 'PROMOTIONAL' ? reach.emailPromotional : reach.emailService) : null;
  const nobodyToReach = !reach || reach.recipients === 0 || (!inApp && email && emailReach === 0);

  // Put a merge tag where the cursor is (or over the selection), then keep the cursor after it.
  const emailBodyRef = useRef<HTMLTextAreaElement>(null);
  const insertTag = (key: string) => {
    const tag = `{{${key}}}`;
    const el = emailBodyRef.current;
    const start = el?.selectionStart ?? emailBody.length;
    const end = el?.selectionEnd ?? emailBody.length;
    const next = `${emailBody.slice(0, start)}${tag}${emailBody.slice(end)}`;
    if (next.length > EMAIL_BODY_MAX) return;
    setEmailBody(next);
    setConfirming(false);
    const caret = start + tag.length;
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(caret, caret); });
  };

  // Bold / italic / link: wrap the selection (or a placeholder word, left selected so typing replaces it).
  const wrapSelection = (before: string, after: string, placeholder: string) => {
    const el = emailBodyRef.current;
    const start = el?.selectionStart ?? emailBody.length;
    const end = el?.selectionEnd ?? emailBody.length;
    const inner = emailBody.slice(start, end) || placeholder;
    const next = `${emailBody.slice(0, start)}${before}${inner}${after}${emailBody.slice(end)}`;
    if (next.length > EMAIL_BODY_MAX) return;
    setEmailBody(next);
    setConfirming(false);
    const from = start + before.length;
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(from, from + inner.length); });
  };
  const addLink = () => {
    const url = window.prompt('Link address (starts with https://)', 'https://gobuyme.shop');
    if (!url) return;
    if (!/^https?:\/\/\S+$/.test(url.trim())) { setMessage({ text: 'A link must start with https:// and have no spaces.', ok: false }); return; }
    wrapSelection('[', `](${url.trim()})`, 'link text');
  };

  // The email picture goes to our own media storage as a JPG/PNG (never WebP: Outlook can't show it),
  // at most 1200 px wide: emails show it at 520 px, so that is sharp on high-density screens.
  const pickEmailImage = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setMessage(null);
    try {
      setEmailImage(await uploadImage(file, 'promo', undefined, { maxSide: 1200, emailSafe: true }));
      setConfirming(false);
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'The picture could not be uploaded.', ok: false });
    } finally {
      setUploading(false);
    }
  };

  const exportEmails = async () => {
    setExporting(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/proxy/admin/exports/emails?audience=${exportAudience}&marketingOnly=${exportMarketingOnly}`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message ?? 'Export failed.');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `gobuyme-${exportAudience.toLowerCase()}-emails-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : 'Export failed.', ok: false });
    } finally {
      setExporting(false);
    }
  };

  const send = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.post<{ message: string }>('/admin/broadcasts', {
        title: title.trim(), body: body.trim(), audience, ...(audience === 'USER' && target ? { targetUserId: target.id } : {}),
        sendInApp: inApp,
        sendEmail: email,
        ...(email ? {
          emailType,
          ...(emailBody.trim() ? { emailBody: emailBody.trim() } : {}),
          ...(emailImage ? { emailImageUrl: emailImage } : {}),
        } : {}),
      });
      setMessage({ text: res.message, ok: true });
      setTitle('');
      setBody('');
      setEmailBody('');
      setEmailImage(null);
      setTarget(null);
      setQuery('');
      setConfirming(false);
      await load(1, false);
    } catch (e) {
      const fields = (e as { fieldErrors?: { field: string; message: string }[] }).fieldErrors;
      const detail = fields?.length ? ` ${fields.map(f => (f.field ? `${f.field}: ${f.message}` : f.message)).join('; ')}` : '';
      setMessage({ text: `${e instanceof Error ? e.message : 'Failed to send the broadcast.'}${detail}`, ok: false });
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  const input = {
    background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4, padding: '9px 12px',
    color: T.text, fontSize: 13, fontFamily: 'inherit', width: '100%', outline: 'none', boxSizing: 'border-box' as const,
  };
  const label = { fontSize: 12, fontWeight: 700, color: T.textSec, marginBottom: 6, display: 'block' };
  const button = (text: string, onClick: () => void, primary: boolean, disabled: boolean) => (
    <button onClick={onClick} disabled={disabled} style={{
      padding: '9px 16px', borderRadius: 4, fontSize: 13, fontWeight: 700, fontFamily: 'inherit',
      border: primary ? 'none' : `1px solid ${T.border}`, background: primary ? T.primary : 'none',
      color: primary ? '#fff' : T.text, cursor: disabled ? 'not-allowed' : 'pointer', opacity: disabled ? 0.5 : 1,
    }}>{text}</button>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        <div style={{ fontSize: 20, fontWeight: 800, color: T.text }}>Broadcasts</div>
        <div style={{ fontSize: 13, color: T.textSec, maxWidth: 680, lineHeight: 1.5 }}>
          Send a message from GoBuyMe to everyone, to every customer, vendor, rider or logistics company, or to one specific user.
          It can arrive as a push notification (kept in their notifications), as an email, or both. Pick a service notice for operational news
          (an outage, a policy change). Promotional emails skip anyone who opted out of marketing and carry an unsubscribe link.
          A sent broadcast cannot be edited or taken back.
        </div>
      </div>

      {message && (
        <div style={{ fontSize: 13, borderRadius: 4, padding: '8px 12px', color: message.ok ? T.success : T.error, background: message.ok ? T.successBg : T.errorBg }}>
          {message.text}
        </div>
      )}

      {canSend ? (
        <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <span style={label}>Audience</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {AUDIENCES.map(a => (
                <button key={a.value} onClick={() => setAudience(a.value)} style={{
                  padding: '7px 14px', borderRadius: 999, fontSize: 13, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
                  border: `1px solid ${audience === a.value ? T.primary : T.border}`,
                  background: audience === a.value ? T.primary : 'none',
                  color: audience === a.value ? '#fff' : T.text,
                }}>{a.label}</button>
              ))}
            </div>
            {audience === 'USER' && (
              <div style={{ marginTop: 10 }}>
                {target ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, background: T.surface2, border: `1px solid ${T.border}`, borderRadius: 4, padding: '8px 12px' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13, fontWeight: 800, color: T.text }}>{target.name} <span style={{ fontSize: 11, fontWeight: 700, color: T.primary }}>{target.role}</span></div>
                      <div style={{ fontSize: 12, color: T.textSec }}>{target.email}{target.phone ? ` · ${target.phone}` : ''}</div>
                    </div>
                    {button('Change', () => { setTarget(null); setQuery(''); }, false, false)}
                  </div>
                ) : (
                  <div>
                    <input style={input} value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name, email or phone" aria-label="Find a user" />
                    {results !== null && (
                      <div style={{ marginTop: 6, border: `1px solid ${T.border}`, borderRadius: 4, overflow: 'hidden' }}>
                        {results.length === 0 ? (
                          <div style={{ fontSize: 12, color: T.textMuted, padding: '8px 12px' }}>No active customer, vendor or rider matches.</div>
                        ) : results.map(r => (
                          <button key={r.id} onClick={() => { setTarget(r); setResults(null); }} style={{
                            display: 'block', width: '100%', textAlign: 'left', background: T.surface, border: 'none',
                            borderBottom: `1px solid ${T.border}`, padding: '8px 12px', cursor: 'pointer', fontFamily: 'inherit',
                          }}>
                            <span style={{ fontSize: 13, fontWeight: 700, color: T.text }}>{r.name}</span>{' '}
                            <span style={{ fontSize: 11, fontWeight: 700, color: T.primary }}>{r.role}</span>
                            <div style={{ fontSize: 12, color: T.textSec }}>{r.email}{r.phone ? ` · ${r.phone}` : ''}</div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            <div style={{ fontSize: 12, color: T.textMuted, marginTop: 8 }}>
              {audience === 'USER' && !target
                ? 'Find the person you want to message.'
                : reach === null
                  ? 'Counting…'
                  : audience === 'USER'
                    ? (reach.pushReachable > 0 ? 'They can be notified on a device, and will also see it in their notifications.' : 'They have no device registered for push, so they will see it only in their notifications.')
                    : `${reach.recipients.toLocaleString()} active account${reach.recipients === 1 ? '' : 's'}; ${reach.pushReachable.toLocaleString()} can be notified on a device. The rest will see it only in their notifications.`}
            </div>
          </div>

          <div>
            <span style={label}>Send by</span>
            <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: T.text, cursor: 'pointer' }}>
                <input type="checkbox" checked={inApp} onChange={e => { setInApp(e.target.checked); setConfirming(false); }} />
                In-app and push
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: T.text, cursor: 'pointer' }}>
                <input type="checkbox" checked={email} onChange={e => { setEmail(e.target.checked); setConfirming(false); }} />
                Email
              </label>
            </div>
            {!inApp && !email && <div style={{ fontSize: 12, color: T.error, marginTop: 6 }}>Choose at least one.</div>}
            {email && (
              <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {([
                  ['SERVICE', 'Service notice', 'Operational news. Goes to every active account in the audience.'],
                  ['PROMOTIONAL', 'Promotional', 'Offers and marketing. Skips accounts that opted out; adds an unsubscribe link.'],
                ] as const).map(([value, name, hint]) => (
                  <label key={value} style={{
                    display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', padding: '8px 12px', borderRadius: 4,
                    border: `1px solid ${emailType === value ? T.primary : T.border}`,
                  }}>
                    <input type="radio" name="bc-email-type" checked={emailType === value} onChange={() => { setEmailType(value); setConfirming(false); }} style={{ marginTop: 3 }} />
                    <span>
                      <span style={{ fontSize: 13, fontWeight: 800, color: T.text }}>{name}</span>
                      <span style={{ display: 'block', fontSize: 12, color: T.textSec }}>{hint}</span>
                    </span>
                  </label>
                ))}
                <div style={{ fontSize: 12, color: T.textMuted }}>
                  {emailReach === null
                    ? 'Counting…'
                    : `${emailReach.toLocaleString()} email${emailReach === 1 ? '' : 's'} will be sent.${emailType === 'PROMOTIONAL' && reach && reach.recipients > emailReach ? ` ${(reach.recipients - emailReach).toLocaleString()} skipped (opted out of marketing).` : ''}`}
                </div>
              </div>
            )}
          </div>

          <div>
            <label style={label} htmlFor="bc-title">{email ? 'Title (also the email subject)' : 'Title'}</label>
            <input id="bc-title" style={input} value={title} maxLength={TITLE_MAX} onChange={e => { setTitle(e.target.value); setConfirming(false); }} placeholder="e.g. Scheduled maintenance tonight" />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 4, textAlign: 'right' }}>{title.length}/{TITLE_MAX}</div>
          </div>

          <div>
            <label style={label} htmlFor="bc-body">Message{emailOnly && <span style={{ fontWeight: 400 }}> (optional for email-only; the email message is used)</span>}</label>
            <textarea id="bc-body" style={{ ...input, minHeight: 96, resize: 'vertical' }} value={body} maxLength={BODY_MAX} onChange={e => { setBody(e.target.value); setConfirming(false); }} placeholder="Keep it short and clear. Phones show only the first lines." />
            <div style={{ fontSize: 11, color: T.textMuted, marginTop: 4, textAlign: 'right' }}>{body.length}/{BODY_MAX}</div>
          </div>

          {email && (
            <div>
              <span style={label}>Email picture <span style={{ fontWeight: 400 }}>(optional, shown at the top of the email)</span></span>
              {emailImage ? (
                <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={emailImage} alt="Email picture" style={{ width: 260, maxWidth: '100%', height: 'auto', borderRadius: 4, border: `1px solid ${T.border}` }} />
                  {button('Remove picture', () => { setEmailImage(null); setConfirming(false); }, false, uploading)}
                </div>
              ) : (
                <label style={{
                  display: 'inline-flex', alignItems: 'center', gap: 8, padding: '9px 16px', borderRadius: 4, fontSize: 13, fontWeight: 700,
                  border: `1px dashed ${T.border}`, color: T.text, cursor: uploading ? 'wait' : 'pointer', opacity: uploading ? 0.6 : 1,
                }}>
                  <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" style={{ display: 'none' }} disabled={uploading}
                    onChange={e => { void pickEmailImage(e.target.files?.[0]); e.target.value = ''; }} />
                  {uploading ? 'Uploading…' : 'Choose a picture'}
                </label>
              )}
              <div style={{ fontSize: 12, color: T.textMuted, marginTop: 6, lineHeight: 1.5 }}>
                A landscape card or banner works best; it is shown 520 px wide and links to the website. Some email apps hide pictures
                until the reader allows them, so put anything important in the text as well. Push and in-app messages stay text only.
              </div>
            </div>
          )}

          {email && (
            <div>
              <label style={label} htmlFor="bc-email-body">Email message <span style={{ fontWeight: 400 }}>{emailOnly ? '(required if Message is empty)' : '(optional, longer version)'}</span></label>
              <textarea id="bc-email-body" ref={emailBodyRef} style={{ ...input, minHeight: 120, resize: 'vertical' }} value={emailBody} maxLength={EMAIL_BODY_MAX} onChange={e => { setEmailBody(e.target.value); setConfirming(false); }} placeholder="Leave empty to email the message above. Each email opens with “Hi <first name>,”." />
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, color: T.textMuted }}>Format:</span>
                  {([
                    ['B', 'Bold: **text**', () => wrapSelection('**', '**', 'bold text'), { fontWeight: 800 }],
                    ['I', 'Italic: *text*', () => wrapSelection('*', '*', 'italic text'), { fontStyle: 'italic' }],
                    ['Link', 'Link: [text](https://…)', addLink, {}],
                  ] as const).map(([name, hint, act, extra]) => (
                    <button key={name} type="button" title={hint} aria-label={hint}
                      onMouseDown={e => e.preventDefault()}
                      onClick={act}
                      style={{ padding: '3px 10px', borderRadius: 4, fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer', border: `1px solid ${T.border}`, background: 'none', color: T.text, ...extra }}>
                      {name}
                    </button>
                  ))}
                  <span style={{ fontSize: 11, color: T.textMuted, marginLeft: 6 }}>Insert:</span>
                  {MERGE_FIELDS.map(([key, name]) => (
                    <button key={key} type="button" title={`Adds {{${key}}}, filled in for each person`}
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => insertTag(key)}
                      style={{ padding: '3px 10px', borderRadius: 999, fontSize: 11, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer', border: `1px solid ${T.border}`, background: 'none', color: T.text }}>
                      {name}
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: 11, color: T.textMuted }}>{emailBody.length}/{EMAIL_BODY_MAX}</div>
              </div>
              <div style={{ fontSize: 12, color: T.textMuted, marginTop: 6, lineHeight: 1.5 }}>
                Merge fields are filled in for each person, in the email message and the title: <code>{'{{name}}'}</code> first name,{' '}
                <code>{'{{full_name}}'}</code>, <code>{'{{business_name}}'}</code> (store or company name),{' '}
                <code>{'{{dashboard_link}}'}</code> (vendors go to their menu page). Use them only when &ldquo;In-app and push&rdquo; is off.
                An email that uses them skips the automatic &ldquo;Hi &lt;name&gt;,&rdquo; line.
                Formatting: <code>**bold**</code>, <code>*italic*</code>, <code>[link text](https://…)</code>; addresses on their own become links.
              </div>
              {mergeInShared && (
                <div style={{ fontSize: 12, color: T.error, marginTop: 6 }}>
                  The title or message contains a merge field, but it is also going in-app and by push where it would show as raw text. Untick &ldquo;In-app and push&rdquo; or remove the field from the title and message above.
                </div>
              )}
            </div>
          )}

          {confirming ? (
            <div style={{ border: `1px solid ${T.primary}`, borderRadius: 4, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 13, fontWeight: 800, color: T.text }}>
                Send to {audience === 'USER'
                  ? `${audienceName} (${target?.email})`
                  : reach ? `${reach.recipients.toLocaleString()} ${AUDIENCE_LABEL[audience].toLowerCase()} account${reach.recipients === 1 ? '' : 's'}` : AUDIENCE_LABEL[audience]}? This cannot be undone.
              </div>
              <div style={{ fontSize: 12, color: T.textSec }}>
                {[inApp && 'In-app and push', email && `Email (${emailType === 'PROMOTIONAL' ? 'promotional' : 'service notice'}${emailReach !== null ? `, ${emailReach.toLocaleString()} sent` : ''})`].filter(Boolean).join(' + ')}
              </div>
              {inApp && (
                <div style={{ background: T.surface2, borderRadius: 4, padding: 12 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: T.textMuted, marginBottom: 6 }}>PUSH AND IN-APP</div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: T.text }}>{title.trim()}</div>
                  <div style={{ fontSize: 13, color: T.textSec, marginTop: 4, whiteSpace: 'pre-wrap' }}>{body.trim()}</div>
                </div>
              )}
              {email && (
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, color: T.textMuted, marginBottom: 6 }}>EMAIL (as it will look; merge fields are filled for each person)</div>
                  {/* Light like the real email, whatever the admin theme. */}
                  <div style={{ background: '#F4F4F4', borderRadius: 4, padding: 16 }}>
                    <div style={{ maxWidth: 600, margin: '0 auto', background: '#fff', borderRadius: 8, padding: '28px 32px', fontFamily: "'Helvetica Neue',Helvetica,Arial,sans-serif" }}>
                      {emailImage && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={emailImage} alt={title.trim()} style={{ display: 'block', width: '100%', maxWidth: 520, height: 'auto', borderRadius: 4, margin: '0 0 24px' }} />
                      )}
                      <div style={{ margin: '0 0 12px', fontSize: 22, fontWeight: 700, color: '#1A1410' }}>{title.trim()}</div>
                      {!/\{\{\s*[a-z_]+\s*\}\}/i.test(emailBody.trim() || body.trim()) && (
                        <p style={{ margin: '0 0 12px', fontSize: 15, color: '#444' }}>Hi {'<first name>'},</p>
                      )}
                      <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: '#444', whiteSpace: 'pre-wrap' }}
                        dangerouslySetInnerHTML={{ __html: formatEmailText(emailBody.trim() || body.trim()) }} />
                      {emailType === 'PROMOTIONAL' && (
                        <p style={{ margin: '28px 0 0', fontSize: 12, color: '#999' }}>You&rsquo;re receiving this because you have a GoBuyMe account. Unsubscribe from promotions</p>
                      )}
                    </div>
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', gap: 8 }}>
                {button(busy ? 'Sending…' : 'Send now', send, true, busy)}
                {button('Back to editing', () => setConfirming(false), false, busy)}
              </div>
            </div>
          ) : (
            <div>{button('Review and send', () => setConfirming(true), true, !valid || nobodyToReach)}</div>
          )}
        </div>
      ) : (
        <div style={{ fontSize: 13, color: T.textSec }}>Only Operations and Super Admins can send broadcasts.</div>
      )}

      {canSend && (
        <div style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 800, color: T.text }}>Export email addresses</div>
            <div style={{ fontSize: 12, color: T.textSec, lineHeight: 1.5, maxWidth: 680 }}>
              Download a CSV (email, name, role, business, city, marketing opt-in) of active accounts to use in a mail tool.
              This is personal data: only share it with people who need it, and honour the opt-out column for promotions.
              Each export is recorded in the audit log.
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {EXPORT_AUDIENCES.map(a => (
              <button key={a.value} onClick={() => setExportAudience(a.value)} style={{
                padding: '7px 14px', borderRadius: 999, fontSize: 13, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
                border: `1px solid ${exportAudience === a.value ? T.primary : T.border}`,
                background: exportAudience === a.value ? T.primary : 'none',
                color: exportAudience === a.value ? '#fff' : T.text,
              }}>{a.label}</button>
            ))}
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: T.text, cursor: 'pointer' }}>
            <input type="checkbox" checked={exportMarketingOnly} onChange={e => setExportMarketingOnly(e.target.checked)} />
            Only people who have not opted out of marketing
          </label>
          <div>{button(exporting ? 'Preparing…' : 'Download CSV', () => { void exportEmails(); }, true, exporting)}</div>
        </div>
      )}

      <div style={{ fontSize: 14, fontWeight: 800, color: T.text }}>Sent</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {rows === null ? (
          <div style={{ fontSize: 13, color: T.textSec }}>Loading…</div>
        ) : rows.length === 0 ? (
          <div style={{ fontSize: 13, color: T.textSec }}>Nothing has been broadcast yet.</div>
        ) : rows.map(b => (
          <div key={b.id} style={{ background: T.surface, border: `1px solid ${T.border}`, borderRadius: 4, padding: 14 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 13, fontWeight: 800, color: T.text }}>{b.title}</span>
              <span style={{ fontSize: 11, fontWeight: 700, color: T.primary }}>
                {b.audience === 'USER' ? `To ${b.targetUserName ?? 'a deleted user'}${b.targetUserEmail ? ` (${b.targetUserEmail})` : ''}` : AUDIENCE_LABEL[b.audience]}
              </span>
            </div>
            <div style={{ fontSize: 13, color: T.textSec, marginTop: 4, whiteSpace: 'pre-wrap' }}>{b.body}</div>
            {b.emailImageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={b.emailImageUrl} alt="Email picture" style={{ display: 'block', width: 160, height: 'auto', borderRadius: 4, marginTop: 8, border: `1px solid ${T.border}` }} />
            )}
            <div style={{ fontSize: 12, color: T.textMuted, marginTop: 8 }}>
              {fmt(b.createdAt)} · by {b.authorName} · {b.recipientCount.toLocaleString()} recipients
              {b.sendInApp ? `, ${b.pushCount.toLocaleString()} notified on a device` : ''}
              {b.sendEmail ? ` · ${b.emailCount.toLocaleString()} ${b.emailType === 'PROMOTIONAL' ? 'promotional ' : ''}email${b.emailCount === 1 ? '' : 's'}` : ''}
            </div>
          </div>
        ))}
        {rows && page < totalPages && (
          <div>{button('Load more', () => { void load(page + 1, true); }, false, false)}</div>
        )}
      </div>
    </div>
  );
}
