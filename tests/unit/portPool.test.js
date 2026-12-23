import { describe, it, expect } from 'vitest';
import net from 'node:net';
import { reservePort, PORT_POOL_FIRST, PORT_POOL_LAST } from '../portPool.js';

/** @type {{ first: number, last: number }} The Linux default dynamic port range (`ip_local_port_range`). */
const LINUX_DYNAMIC = {
   first: 32768,
   last: 60999,
};
/** @type {{ first: number, last: number }} The Windows dynamic port range. */
const WINDOWS_DYNAMIC = {
   first: 49152,
   last: 65535,
};
/** @type {number[]} Fixed ports of the live Foundry server and the sidecar defaults. */
const FIXED_PORTS = [
   30000,
   31416,
   31417,
   31418,
   31419,
];

describe('test port pool', () => {
   it('hands out ports below both OS dynamic ranges and clear of the Foundry and sidecar ports', async () => {
      /** @type {number[]} Ports reserved by one worker. */
      const ports = [];
      for (let index = 0; index < 20; index += 1) {
         ports.push(await reservePort());
      }
      expect(PORT_POOL_LAST).toBeLessThan(LINUX_DYNAMIC.first);
      expect(FIXED_PORTS.filter((port) => port >= PORT_POOL_FIRST && port <= PORT_POOL_LAST)).toEqual([]);
      for (const port of ports) {
         expect(port).toBeGreaterThanOrEqual(PORT_POOL_FIRST);
         expect(port).toBeLessThanOrEqual(PORT_POOL_LAST);
         expect(port).toBeLessThan(LINUX_DYNAMIC.first);
         expect(port < WINDOWS_DYNAMIC.first || port > WINDOWS_DYNAMIC.last).toBe(true);
         expect(FIXED_PORTS).not.toContain(port);
      }
   });

   it('never hands out one port twice while the earlier holder still listens on it', async () => {
      /** @type {net.Server[]} Servers holding reserved ports. */
      const holders = [];
      /** @type {Set<number>} Ports seen so far. */
      const seen = new Set();
      try {
         for (let index = 0; index < 20; index += 1) {
            /** @type {number} The reserved port. */
            const port = await reservePort();
            expect(seen.has(port)).toBe(false);
            seen.add(port);
            /** @type {net.Server} The holder binding the port. */
            const holder = net.createServer();
            await new Promise((resolve, reject) => {
               holder.once('error', reject);
               holder.listen(port, '127.0.0.1', resolve);
            });
            holders.push(holder);
         }
      } finally {
         await Promise.all(holders.map((holder) => new Promise((resolve) => holder.close(resolve))));
      }
   });

   it('binds exactly the reserved port afterwards', async () => {
      /** @type {number} The reserved port. */
      const port = await reservePort();
      /** @type {net.Server} The later real server. */
      const server = net.createServer();
      await new Promise((resolve, reject) => {
         server.once('error', reject);
         server.listen(port, '127.0.0.1', resolve);
      });
      expect(server.address().port).toBe(port);
      await new Promise((resolve) => server.close(resolve));
   });
});
