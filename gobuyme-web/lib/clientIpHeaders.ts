// Server-only. The backend rate-limits by IP, and calls made from this server would otherwise all look
// like one visitor. Pass the visitor's IP on, with the shared secret that makes the backend believe it.
export function clientIpHeaders(req: { headers: Headers }): Record<string, string> {
  const secret = process.env.PROXY_SHARED_SECRET?.trim();
  // Set by the host itself (Netlify, else Vercel/nginx). X-Forwarded-For is not used: a browser can write it.
  const ip = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-real-ip');
  return secret && ip ? { 'x-client-ip': ip, 'x-proxy-secret': secret } : {};
}
