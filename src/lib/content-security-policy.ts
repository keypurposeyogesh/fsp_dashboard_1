/** Only the configured Supabase origin can receive browser API connections. */
export function contentSecurityPolicy(nonce: string, supabaseURL = '', development = false): string {
  let connections = '';
  try {
    const url = new URL(supabaseURL);
    if (url.protocol === 'https:' || (development && url.protocol === 'http:')) {
      connections = ` ${url.origin} ${url.origin.replace(/^http/, 'ws')}`;
    }
  } catch { /* Invalid configuration stays closed; never inject it into a header. */ }
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ''}`,
    // Existing components use React style attributes for charts and progress.
    "style-src 'self' 'unsafe-inline'",
    `connect-src 'self'${connections}${development ? ' ws: wss:' : ''}`,
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "media-src 'self' blob: https:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
