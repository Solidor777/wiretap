import { afterEach, describe, expect, it, vi } from 'vitest';

/** @type {{ sidecar: import('vitest').Mock, window: import('vitest').Mock }} The two request spies. */
const spies = vi.hoisted(() => ({
   sidecar: vi.fn(async () => ({ answer: 'once' })),
   window: vi.fn(async () => ({ answer: 'turn' })),
}));

vi.mock('~/bridge/approvals/sidecarApproval.js', () => ({ sidecarApprovals: { request: spies.sidecar } }));
vi.mock('~/bridge/approvals/approvalQueue.js', () => ({ windowApprovals: { request: spies.window } }));

const { approvalService } = await import('~/bridge/approvals/approvalService.js');
const { approvalGrants } = await import('~/bridge/approvals/grants.js');

/**
 * Stub this client's settings so `endpointKind` reads the given kind.
 * @param {string} kind - The endpoint kind to read.
 * @returns {import('vitest').Mock} The settings getter.
 */
function setKind(kind) {
   const get = vi.fn(() => kind);
   globalThis.game = { settings: { get } };
   return get;
}

/** @type {object} An approval request. */
const REQUEST = {
   requestId: 'r-1',
   connection: 'K'.repeat(22),
   keys: ['world.change'],
   rows: [],
   reason: undefined,
   signal: undefined,
};

describe('approvalService', () => {
   afterEach(() => {
      spies.sidecar.mockClear();
      spies.window.mockClear();
      delete globalThis.game;
   });

   it('routes to the sidecar on an agent client', async () => {
      const get = setKind('agent');
      await expect(approvalService.request(REQUEST)).resolves.toEqual({ answer: 'once' });
      expect(get).toHaveBeenCalledWith('wiretap', 'endpointKind');
      expect(spies.sidecar).toHaveBeenCalledWith(REQUEST);
      expect(spies.window).not.toHaveBeenCalled();
   });

   it('routes to the window on a human client', async () => {
      setKind('human');
      await expect(approvalService.request(REQUEST)).resolves.toEqual({ answer: 'turn' });
      expect(spies.window).toHaveBeenCalledWith(REQUEST);
      expect(spies.sidecar).not.toHaveBeenCalled();
   });

   it('reads the kind at each request', async () => {
      setKind('agent');
      await approvalService.request(REQUEST);
      setKind('human');
      await approvalService.request(REQUEST);
      expect(spies.sidecar).toHaveBeenCalledTimes(1);
      expect(spies.window).toHaveBeenCalledTimes(1);
   });

   it("holds this client's turn grants", () => {
      expect(approvalService.grants).toBe(approvalGrants);
   });
});
