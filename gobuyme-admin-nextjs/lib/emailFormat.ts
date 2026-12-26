// The formatting a broadcast email supports, for the preview on the Broadcasts page.
// Keep in step with `formatEmailText` in backend/src/services/broadcast.service.ts, which builds the real email.
//   **bold**, *italic*, [link text](https://address), and bare https:// addresses become links.
// Everything is escaped first, so the preview can only ever contain the tags made here.

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const LINK_STYLE = 'color:#FF521B;';

export function formatEmailText(text: string): string {
  const links: string[] = [];
  const hold = (html: string) => `\u0000${links.push(html) - 1}\u0000`;
  let out = escapeHtml(text.replace(/\u0000/g, ''))
    .replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)<]+)\)/g, (_m, label: string, url: string) =>
      hold(`<a href="${url}" style="${LINK_STYLE}" target="_blank" rel="noreferrer">${label}</a>`))
    .replace(/https?:\/\/[^\s<\u0000]+/g, (url: string) => {
      const trail = /[.,;:!?)]+$/.exec(url)?.[0] ?? '';
      const clean = trail ? url.slice(0, -trail.length) : url;
      return hold(`<a href="${clean}" style="${LINK_STYLE}" target="_blank" rel="noreferrer">${clean}</a>`) + trail;
    });
  out = out
    .replace(/\*\*(?!\s)([^*\n]+?)(?<!\s)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\w)/gm, '$1<em>$2</em>');
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => links[Number(i)]);
}
