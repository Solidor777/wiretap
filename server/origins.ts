/**
 * Decide whether a request's `Origin` header is acceptable: absent, or exactly one of the allowed origins. A request
 * without the header comes from a local non-browser process, and same-machine processes are trusted; a browser always
 * names the page's origin on a cross-origin request, so a page of any other site is refused. A repeated header arrives
 * as an array or a comma-joined string and never matches.
 * @param {string | undefined} origin - The raw `Origin` header value.
 * @param {readonly string[]} allowed - The page origins the sidecar accepts.
 * @returns {boolean} True when the request may proceed.
 */
export function isOriginAllowed(origin: string | undefined, allowed: readonly string[]): boolean {
   return origin === undefined || allowed.includes(origin);
}

/**
 * Decide whether a request's `Host` header names this MCP endpoint (DNS-rebinding defence): `127.0.0.1:<port>` or
 * `localhost:<port>`, compared case-insensitively.
 * @param {string | undefined} host - The raw `Host` header value.
 * @param {number} port - The port the MCP server listens on.
 * @returns {boolean} True when the Host header is acceptable.
 */
export function isMcpHostAllowed(host: string | undefined, port: number): boolean {
   if (host === undefined) {
      return false;
   }
   const normalized: string = host.toLowerCase();
   return normalized === `127.0.0.1:${port}` || normalized === `localhost:${port}`;
}
