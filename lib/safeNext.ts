// Where to go after signing in. Only a path on this site: anything else
// becomes "/". Pure, used on the server and in the browser.

export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || !/^\/(?![/\\])/.test(next)) return '/'
  // Browsers drop tabs and newlines and read "\" as "/", so neither may appear.
  if (/[\\\u0000-\u001f\u007f]/.test(next)) return '/'
  let url: URL
  try {
    url = new URL(next, 'http://site.invalid')
  } catch {
    return '/'
  }
  // "/.//evil.com" only turns into "//evil.com" once it is parsed.
  if (url.origin !== 'http://site.invalid' || url.pathname.startsWith('//')) return '/'
  if (url.pathname === '/login') return '/'
  return url.pathname + url.search + url.hash
}
