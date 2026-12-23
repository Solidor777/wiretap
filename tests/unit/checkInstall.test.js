// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { installIsCurrent } from '../../scripts/check-install.mjs';

/**
 * A synthetic package-lock.json: the root entry, one package a user install needs and one of each kind it does not.
 * @type {{ packages: Record<string, { version: string, dev?: boolean, optional?: boolean, devOptional?: boolean }> }}
 */
const LOCK = {
   packages: {
      '': { version: '0.0.0' },
      'node_modules/mock-a': { version: '1.0.0' },
      'node_modules/mock-dev': {
         version: '2.0.0',
         dev: true,
      },
      'node_modules/mock-opt': {
         version: '3.0.0',
         optional: true,
      },
      'node_modules/mock-devopt': {
         version: '4.0.0',
         devOptional: true,
      },
   },
};

/**
 * Build npm's hidden lockfile of an install that holds only `mock-a`.
 * @param {string} version - The installed version of `mock-a`.
 * @returns {{ packages: Record<string, { version: string }> }} The hidden lockfile.
 */
function hiddenLockWith(version) {
   return { packages: { 'node_modules/mock-a': { version } } };
}

describe('the install check', () => {
   it('needs an install without the hidden lockfile', () => {
      expect(installIsCurrent(LOCK, null)).toBe(false);
   });

   it('needs an install when a package is missing', () => {
      expect(installIsCurrent(LOCK, { packages: {} })).toBe(false);
   });

   it('needs an install when a package is at another version', () => {
      expect(installIsCurrent(LOCK, hiddenLockWith('1.0.1'))).toBe(false);
   });

   it('needs an install when the lock is newer', () => {
      const newerLock = {
         packages: {
            ...LOCK.packages,
            'node_modules/mock-a': { version: '1.1.0' },
         },
      };
      expect(installIsCurrent(newerLock, hiddenLockWith('1.0.0'))).toBe(false);
   });

   it('accepts a complete install, ignoring dev, optional and devOptional packages and the root entry', () => {
      expect(installIsCurrent(LOCK, hiddenLockWith('1.0.0'))).toBe(true);
   });
});
