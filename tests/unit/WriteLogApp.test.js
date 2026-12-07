import { afterEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import WriteLogApp from '~/apps/WriteLogApp.js';
import WriteLog from '~/components/WriteLog.svelte';
import { readWriteLog } from '~/bridge/writeLogRequest.js';

// Svelte's mount and unmount are observed through spies that still run the real functions.
vi.mock('svelte', async (importOriginal) => {
   /** @type {typeof import('svelte')} The real Svelte runtime. */
   const actual = await importOriginal();
   return {
      ...actual,
      mount: vi.fn(actual.mount),
      unmount: vi.fn(actual.unmount),
   };
});

afterEach(() => {
   vi.mocked(mount).mockClear();
   vi.mocked(unmount).mockClear();
   document.body.replaceChildren();
});

describe('WriteLogApp', () => {
   it('mounts WriteLog with read and openUuid on first render and unmounts on close', async () => {
      expect(WriteLogApp.DEFAULT_OPTIONS.window.title).toBe('WIRETAP.WriteLog.Title');
      /** @type {WriteLogApp} The window under test. */
      const app = new WriteLogApp();
      await app.render({ force: true });
      await app.render({ force: true });
      expect(mount).toHaveBeenCalledTimes(1);
      const [component, options] = vi.mocked(mount).mock.calls[0];
      expect(component).toBe(WriteLog);
      expect(options.props.read).toBe(readWriteLog);
      expect(options.props.openUuid).toBeTypeOf('function');
      /** @type {unknown} The handle mount returned. */
      const handle = vi.mocked(mount).mock.results[0].value;
      await app.close();
      expect(unmount).toHaveBeenCalledTimes(1);
      expect(vi.mocked(unmount).mock.calls[0][0]).toBe(handle);
   });
});
