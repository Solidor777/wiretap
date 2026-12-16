import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ClaudeToolbar from '~/components/ClaudeToolbar.svelte';
import { connection } from '~/bridge/TerminalConnection.svelte.js';
import { terminalController } from '~/components/terminalController.js';
import { savedPrompts } from '~/components/savedPrompts.svelte.js';
import { openSavedPrompts } from '~/apps/SavedPromptsApp.js';

vi.mock('~/apps/SavedPromptsApp.js', () => ({
   default: class {},
   openSavedPrompts: vi.fn(),
}));

describe('ClaudeToolbar', () => {
   beforeEach(() => {
      vi.spyOn(connection, 'sendInput').mockImplementation(() => {});
      vi.spyOn(terminalController, 'paste').mockImplementation(() => {});
      foundry.applications.api.DialogV2 = { confirm: vi.fn() };
      savedPrompts.list = [];
   });

   afterEach(() => {
      connection.requests = [];
      vi.restoreAllMocks();
      vi.mocked(openSavedPrompts).mockClear();
   });

   it('Stop sends Esc', async () => {
      render(ClaudeToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.Stop' }));
      expect(connection.sendInput).toHaveBeenCalledTimes(1);
      expect(connection.sendInput).toHaveBeenCalledWith('\x1b');
   });

   it('Compact types the command and Enter in one write', async () => {
      render(ClaudeToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.Compact' }));
      expect(connection.sendInput).toHaveBeenCalledTimes(1);
      expect(connection.sendInput).toHaveBeenCalledWith('/compact\r');
   });

   it('New session asks first and sends /clear on yes', async () => {
      foundry.applications.api.DialogV2.confirm.mockResolvedValue(true);
      render(ClaudeToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.NewSession' }));
      await vi.waitFor(() => expect(connection.sendInput).toHaveBeenCalledTimes(1));
      const options = foundry.applications.api.DialogV2.confirm.mock.calls[0][0];
      expect(options.content).toContain('WIRETAP.Claude.NewSessionConfirm');
      expect(connection.sendInput).toHaveBeenCalledWith('/clear\r');
   });

   it('New session sends nothing when a request arrives while the dialog is open', async () => {
      let answer;
      foundry.applications.api.DialogV2.confirm.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      render(ClaudeToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.NewSession' }));
      connection.requests = [{ id: 'a', kind: 'permission', toolName: 'Bash', input: {} }];
      answer(true);
      await vi.waitFor(() => expect(foundry.applications.api.DialogV2.confirm).toHaveBeenCalledTimes(1));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(connection.sendInput).not.toHaveBeenCalled();
   });

   it.each([false, null])('New session sends nothing on no or a closed dialog', async (answer) => {
      foundry.applications.api.DialogV2.confirm.mockResolvedValue(answer);
      render(ClaudeToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.NewSession' }));
      await vi.waitFor(() => expect(foundry.applications.api.DialogV2.confirm).toHaveBeenCalledTimes(1));
      await Promise.resolve();
      expect(connection.sendInput).not.toHaveBeenCalled();
   });

   it('picking a saved prompt pastes its whole text and resets the list', async () => {
      savedPrompts.list = ['One\ntwo', 'Three'];
      render(ClaudeToolbar);
      const select = screen.getByRole('combobox');
      const labels = [...select.options].map((option) => option.textContent.trim());
      expect(labels).toEqual(['WIRETAP.Claude.SavedPrompts', 'One', 'Three']);
      select.value = '0';
      await fireEvent.change(select);
      expect(terminalController.paste).toHaveBeenCalledTimes(1);
      expect(terminalController.paste).toHaveBeenCalledWith('One\ntwo');
      expect(connection.sendInput).not.toHaveBeenCalled();
      expect(select.value).toBe('');
   });

   it('the prompt list is disabled without prompts', () => {
      render(ClaudeToolbar);
      expect(screen.getByRole('combobox').disabled).toBe(true);
   });

   it('Edit opens the window', async () => {
      render(ClaudeToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.EditPrompts' }));
      expect(openSavedPrompts).toHaveBeenCalledTimes(1);
   });

   it('Compact and New session are disabled while a request is shown', () => {
      connection.requests = [{ id: 'a', kind: 'permission', toolName: 'Bash', input: {} }];
      render(ClaudeToolbar);
      expect(screen.getByRole('button', { name: 'WIRETAP.Claude.Compact' }).disabled).toBe(true);
      expect(screen.getByRole('button', { name: 'WIRETAP.Claude.NewSession' }).disabled).toBe(true);
      expect(screen.getByRole('button', { name: 'WIRETAP.Claude.Stop' }).disabled).toBe(false);
   });
});
