// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { NODE_RANGE, isSupportedNode } from '../../scripts/check-node.mjs';
import packageJson from '../../package.json' with { type: 'json' };

describe('the Node.js version check', () => {
   it('states the engines range', () => {
      expect(NODE_RANGE).toBe(packageJson.engines.node);
   });

   it.each([
      '22.17.1',
      '23.5.0',
      '20.19.0',
   ])('refuses versions below the floor: %s', (version) => {
      expect(isSupportedNode(version)).toBe(false);
   });

   it.each([
      '22.18.0',
      '24.0.0',
      '26.11.1',
      'v22.18.0',
   ])('accepts supported versions: %s', (version) => {
      expect(isSupportedNode(version)).toBe(true);
   });
});
