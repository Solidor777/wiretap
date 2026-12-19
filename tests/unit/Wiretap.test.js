import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi, afterEach } from 'vitest';
import Wiretap from '~/components/Wiretap.svelte';
import { popoutState } from '~/bridge/popoutState.svelte.js';
import { connection } from '~/bridge/TerminalConnection.svelte.js';

// xterm touches DOM APIs happy-dom lacks; stub it so TerminalView mounts in the unit test.
vi.mock('@xterm/xterm', () => ({
   Terminal: class {
      cols = 80;
      rows = 24;
      options = {};
      open() {}
      write() {}
      onData() {}
      onResize() {}
      loadAddon() {}
      dispose() {}
      reset() {}
   },
}));
vi.mock('@xterm/addon-fit', () => ({
   FitAddon: class {
      fit() {}
      activate() {}
      dispose() {}
   },
}));

describe('Wiretap.svelte', () => {
   afterEach(() => {
      popoutState.open = false;
      connection.status = 'disconnected';
      connection.claude = false;
      connection.requests = [];
   });

   it('renders the title header', () => {
      render(Wiretap, { props: { foundryApp: {} } });
      expect(screen.getByRole('heading', { name: 'WIRETAP.Title' })).toBeTruthy();
   });

   it('shows a Launch control when no terminal is running', () => {
      render(Wiretap, { props: { foundryApp: {} } });
      expect(screen.getByRole('button', { name: 'WIRETAP.Launch' })).toBeTruthy();
   });

   it('shows the popped-out placeholder in the docked tab while a pop-out is open', () => {
      popoutState.open = true;
      render(Wiretap, { props: { foundryApp: { isPopout: false } } });
      expect(screen.getByText('WIRETAP.PoppedOut')).toBeTruthy();
   });

   it('still shows the terminal in the pop-out itself even when a pop-out is open', () => {
      popoutState.open = true;
      connection.status = 'connected';
      const { container } = render(Wiretap, { props: { foundryApp: { isPopout: true } } });
      expect(container.querySelector('.wiretap__terminal')).toBeTruthy();
      expect(screen.queryByText('WIRETAP.PoppedOut')).toBeNull();
   });

   it('shows the offline panel (not the terminal) when the sidecar is disconnected', () => {
      connection.status = 'disconnected';
      const { container } = render(Wiretap, { props: { foundryApp: {} } });
      expect(screen.getByText('WIRETAP.Sidecar.OfflineTitle')).toBeTruthy();
      expect(container.querySelector('.wiretap__terminal')).toBeNull();
   });

   it('shows the terminal (not the offline panel) when the sidecar is connected', () => {
      connection.status = 'connected';
      const { container } = render(Wiretap, { props: { foundryApp: {} } });
      expect(container.querySelector('.wiretap__terminal')).toBeTruthy();
      expect(screen.queryByText('WIRETAP.Sidecar.OfflineTitle')).toBeNull();
   });

   it('shows the terminal toolbar in the connected branch', () => {
      connection.status = 'connected';
      render(Wiretap, { props: { foundryApp: {} } });
      expect(screen.getByRole('button', { name: 'WIRETAP.Toolbar.Clear' })).toBeTruthy();
   });

   it('shows the claude buttons only while the running command is claude', () => {
      connection.status = 'connected';
      connection.claude = true;
      const { unmount } = render(Wiretap, { props: { foundryApp: {} } });
      expect(screen.getByRole('button', { name: 'WIRETAP.Claude.Stop' })).toBeTruthy();
      unmount();
      connection.claude = false;
      render(Wiretap, { props: { foundryApp: {} } });
      expect(screen.queryByRole('button', { name: 'WIRETAP.Claude.Stop' })).toBeNull();
   });

   it('shows the panel above the terminal while claude asks', () => {
      connection.status = 'connected';
      connection.claude = true;
      connection.requests = [{ id: 'a', kind: 'permission', toolName: 'Bash', input: {} }];
      const { container, unmount } = render(Wiretap, { props: { foundryApp: {} } });
      const panel = container.querySelector('.wiretap__panel');
      const terminal = container.querySelector('.wiretap__terminal');
      expect(panel).toBeTruthy();
      expect(panel.compareDocumentPosition(terminal) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      unmount();
      connection.claude = false;
      const plain = render(Wiretap, { props: { foundryApp: {} } });
      expect(plain.container.querySelector('.wiretap__panel')).toBeNull();
   });

   it('announces the connection status to a screen reader', () => {
      connection.status = 'connected';
      render(Wiretap, { props: { foundryApp: {} } });
      const badge = screen.getAllByRole('status').find((node) => node.classList.contains('wiretap__status'));
      expect(badge.getAttribute('aria-live')).toBe('polite');
      expect(badge.classList.contains('wiretap__status')).toBe(true);
      expect(badge.textContent.trim()).toBe('connected');
   });

   it('shows the capture control right after the header, outside the terminal conditional', () => {
      popoutState.open = true;
      const { container } = render(Wiretap, { props: { foundryApp: { isPopout: false } } });
      expect(container.querySelector('.wiretap__header + .wiretap__capture')).not.toBeNull();
   });

   it('clicking Launch passes the terminal command and the terminal folder settings', async () => {
      connection.status = 'connected';
      const original = game.settings.get;
      const answers = {
         terminalCommand: 'mock-command',
         terminalCwd: 'C:/mock/dir',
      };
      const get = vi.spyOn(game.settings, 'get').mockImplementation((module, key) => {
         return answers[key] ?? original(module, key);
      });
      const launch = vi.spyOn(connection, 'launch').mockImplementation(() => {});
      try {
         render(Wiretap, { props: { foundryApp: {} } });
         await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Launch' }));
         expect(launch).toHaveBeenCalledWith('mock-command', 'C:/mock/dir');
      } finally {
         get.mockRestore();
         launch.mockRestore();
      }
   });

   it('hides the terminal toolbar when the sidecar is disconnected', () => {
      connection.status = 'disconnected';
      render(Wiretap, { props: { foundryApp: {} } });
      expect(screen.queryByRole('button', { name: 'WIRETAP.Toolbar.Clear' })).toBeNull();
   });
});
