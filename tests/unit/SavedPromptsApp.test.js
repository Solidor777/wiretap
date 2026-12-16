import { screen, fireEvent } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount, unmount } from 'svelte';
import SavedPromptsApp, { openSavedPrompts } from '~/apps/SavedPromptsApp.js';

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

/** @type {Function} The settings getter the global test setup installs. */
const originalGet = globalThis.game.settings.get;

/** @type {Function} The settings setter the global test setup installs. */
const originalSet = globalThis.game.settings.set;

beforeEach(() => {
   globalThis.foundry.applications.instances.clear();
   globalThis.game.settings.get = vi.fn(() => ['One', 'Two']);
   globalThis.game.settings.set = vi.fn(async () => {});
});

afterEach(() => {
   globalThis.game.settings.get = originalGet;
   globalThis.game.settings.set = originalSet;
   vi.mocked(mount).mockClear();
   vi.mocked(unmount).mockClear();
   document.body.replaceChildren();
});

describe('SavedPromptsApp', () => {
   it('opens one window: a second open renders the open window with force and keeps its draft', async () => {
      const first = await openSavedPrompts();
      const render = vi.spyOn(first, 'render');
      await fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: 'Draft' } });
      const second = await openSavedPrompts();
      expect(second).toBe(first);
      expect(render).toHaveBeenCalledTimes(1);
      expect(render).toHaveBeenCalledWith({ force: true });
      expect(mount).toHaveBeenCalledTimes(1);
      expect(screen.getAllByRole('textbox')[0].value).toBe('Draft');
      await first.close();
      const third = await openSavedPrompts();
      expect(third).not.toBe(first);
      await third.close();
   });

   it('shows one text box per saved prompt and unmounts on close', async () => {
      expect(SavedPromptsApp.DEFAULT_OPTIONS.window.title).toBe('WIRETAP.SavedPrompts.Title');
      const app = new SavedPromptsApp();
      await app.render({ force: true });
      const boxes = screen.getAllByRole('textbox');
      expect(boxes.map((box) => box.value)).toEqual(['One', 'Two']);
      await app.close();
      expect(unmount).toHaveBeenCalledTimes(1);
   });

   it('adds, changes, reorders, removes and saves', async () => {
      const app = new SavedPromptsApp();
      await app.render({ force: true });
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.SavedPrompts.Add' }));
      let boxes = screen.getAllByRole('textbox');
      await fireEvent.input(boxes[2], { target: { value: 'Three' } });
      await fireEvent.input(boxes[0], { target: { value: 'One!' } });
      await fireEvent.click(screen.getAllByRole('button', { name: 'WIRETAP.SavedPrompts.MoveUp' })[2]);
      boxes = screen.getAllByRole('textbox');
      expect(boxes.map((box) => box.value)).toEqual(['One!', 'Three', 'Two']);
      await fireEvent.click(screen.getAllByRole('button', { name: 'WIRETAP.SavedPrompts.Remove' })[2]);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.SavedPrompts.Save' }));
      expect(game.settings.set).toHaveBeenCalledTimes(1);
      expect(game.settings.set).toHaveBeenCalledWith('wiretap', 'savedPrompts', ['One!', 'Three']);
      await vi.waitFor(() => expect(unmount).toHaveBeenCalledTimes(1));
   });

   it('drops blank prompts on Save', async () => {
      const app = new SavedPromptsApp();
      await app.render({ force: true });
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.SavedPrompts.Add' }));
      await fireEvent.input(screen.getAllByRole('textbox')[2], { target: { value: '   ' } });
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.SavedPrompts.Save' }));
      expect(game.settings.set).toHaveBeenCalledWith('wiretap', 'savedPrompts', ['One', 'Two']);
   });

   it('closing without Save stores nothing', async () => {
      const app = new SavedPromptsApp();
      await app.render({ force: true });
      await fireEvent.input(screen.getAllByRole('textbox')[0], { target: { value: 'Changed' } });
      await app.close();
      expect(game.settings.set).not.toHaveBeenCalled();
   });

   it('the first prompt cannot move up and the last cannot move down', async () => {
      const app = new SavedPromptsApp();
      await app.render({ force: true });
      const ups = screen.getAllByRole('button', { name: 'WIRETAP.SavedPrompts.MoveUp' });
      const downs = screen.getAllByRole('button', { name: 'WIRETAP.SavedPrompts.MoveDown' });
      expect(ups[0].disabled).toBe(true);
      expect(ups[1].disabled).toBe(false);
      expect(downs[1].disabled).toBe(true);
      expect(downs[0].disabled).toBe(false);
   });
});
