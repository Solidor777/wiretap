import { pathToFileURL } from 'node:url';

/**
 * Check that the running Node.js can start the sidecar. The start scripts run this file before they install or start
 * anything. Older Node.js versions must be able to parse it, so it uses no top-level `await`.
 */

/** @type {string} The supported Node.js versions, the same range as `engines.node` in package.json. */
export const NODE_RANGE = '^22.18.0 || >=24.0.0';

/**
 * Tell whether a Node.js version is inside `NODE_RANGE`.
 * @param {string} version - The version, with or without a leading `v`.
 * @returns {boolean} True for major 22 from minor 18 on, and for major 24 and up.
 */
export function isSupportedNode(version) {
   /** @type {number[]} The major and minor version numbers. */
   const [major, minor] = version.replace(/^v/, '').split('.').map(Number);
   return (major === 22 && minor >= 18) || major >= 24;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
   if (!isSupportedNode(process.version)) {
      console.error(
         `Wiretap needs Node.js ${NODE_RANGE}; this is ${process.version}. ` +
            'Install a supported Node.js and run this again.',
      );
      process.exit(1);
   }
}
