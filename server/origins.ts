/**
 * Decide whether a request's `Origin` header is acceptable: absent, or exactly one of the allowed origins. A local
 * non-browser process sends no header, and same-machine processes are trusted. A browser names the page's origin on
 * every WebSocket and POST, but leaves the header out of a GET to the page's own address and of a GET by a script tag;
 * a listener that answers such a GET also needs `isMcpHostAllowed`, and must not answer it with a script. A repeated
 * header arrives as an array or a comma-joined string and never matches.
 * @param {string | undefined} origin - The raw `Origin` header value.
 * @param {readonly string[]} allowed - The page origins the sidecar accepts.
 * @returns {boolean} True when the request may proceed.
 */
export function isOriginAllowed(origin: string | undefined, allowed: readonly string[]): boolean {
   return origin === undefined || allowed.includes(origin);
}

/**
 * Decide whether a request's `Host` header names this listener (DNS-rebinding defence): `127.0.0.1:<port>` or
 * `localhost:<port>`, compared case-insensitively, or either name alone on port 80, which a browser leaves out. A page
 * whose own name was pointed at 127.0.0.1 sends that name.
 * @param {string | undefined} host - The raw `Host` header value.
 * @param {number} port - The port the listener is bound to.
 * @returns {boolean} True when the Host header is acceptable.
 */
export function isMcpHostAllowed(host: string | undefined, port: number): boolean {
   if (host === undefined) {
      return false;
   }
   // The host in the case it is compared in.
   const normalized: string = host.toLowerCase();
   // What follows the name.
   const suffixes: string[] = port === 80 ? ['', ':80'] : [`:${port}`];
   return suffixes.some((suffix) => normalized === `127.0.0.1${suffix}` || normalized === `localhost${suffix}`);
}
