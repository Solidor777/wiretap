import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ClaudePanel from '~/components/ClaudePanel.svelte';
import { connection } from '~/bridge/TerminalConnection.svelte.js';
import { escapeHidden } from '$shared/logText.js';

/** A hidden character (a right-to-left override) that must reach the GM as an escape. */
const HIDDEN = String.fromCharCode(0x202e);

/**
 * Build a question request.
 * @param {string} id - The id the sidecar gave the request.
 * @param {object[]} questions - The questions Claude asks, in order.
 * @returns {object} A request of kind question, as the sidecar sends it.
 */
function questionRequest(id, questions) {
   return { id, kind: 'question', questions };
}

/**
 * Build a question with the given option labels.
 * @param {string} text - What Claude asks.
 * @param {string[]} labels - The texts of the options, in order.
 * @param {boolean} [multiSelect] - Whether several options may be picked at once.
 * @returns {object} A question with one option per label, each without a description.
 */
function question(text, labels, multiSelect = false) {
   return {
      question: text,
      multiSelect,
      options: labels.map((label) => ({ label, description: '' })),
   };
}

describe('ClaudePanel', () => {
   beforeEach(() => {
      vi.spyOn(connection, 'answer').mockImplementation(() => {});
   });

   afterEach(() => {
      vi.restoreAllMocks();
      connection.requests = [];
   });

   it('renders nothing without a request', () => {
      const { container } = render(ClaudePanel);
      expect(container.querySelector('.wiretap__panel')).toBeNull();
   });

   it('one question with one answer is answered by one click', async () => {
      connection.requests = [questionRequest('q', [question('Which floor?', ['Stone', 'Wood'])])];
      render(ClaudePanel);
      expect(screen.getByText('Which floor?')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: /Wood/ }));
      expect(connection.answer).toHaveBeenCalledTimes(1);
      expect(connection.answer).toHaveBeenCalledWith({ id: 'q', picks: [[1]] });
      expect(screen.queryByRole('button', { name: 'WIRETAP.Claude.Submit' })).toBeNull();
   });

   it('several questions take picks and Submit', async () => {
      connection.requests = [
         questionRequest('q', [
            question('Floor?', ['Stone', 'Wood']),
            question('Extras?', ['Torch', 'Lamp', 'Cave'], true),
         ]),
      ];
      render(ClaudePanel);
      const submit = screen.getByRole('button', { name: 'WIRETAP.Claude.Submit' });
      expect(submit.disabled).toBe(true);
      await fireEvent.click(screen.getByRole('radio', { name: /Wood/ }));
      expect(submit.disabled).toBe(true);
      await fireEvent.click(screen.getByRole('checkbox', { name: /Cave/ }));
      await fireEvent.click(screen.getByRole('checkbox', { name: /Torch/ }));
      expect(submit.disabled).toBe(false);
      await fireEvent.click(submit);
      expect(connection.answer).toHaveBeenCalledTimes(1);
      expect(connection.answer).toHaveBeenCalledWith({ id: 'q', picks: [[1], [0, 2]] });
   });

   it('one question that allows several answers takes picks and Submit', async () => {
      connection.requests = [questionRequest('q', [question('Extras?', ['Torch', 'Lamp'], true)])];
      render(ClaudePanel);
      await fireEvent.click(screen.getByRole('checkbox', { name: /Torch/ }));
      await fireEvent.click(screen.getByRole('checkbox', { name: /Lamp/ }));
      expect(connection.answer).not.toHaveBeenCalled();
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.Submit' }));
      expect(connection.answer).toHaveBeenCalledWith({ id: 'q', picks: [[0, 1]] });
   });

   it('a permission shows the tool and its input, with Allow and Deny', async () => {
      connection.requests = [
         {
            id: 'p',
            kind: 'permission',
            toolName: 'Bash',
            input: { command: 'node a.js\nnode b.js', timeout: 5, env: { A: '1' } },
         },
      ];
      const { container } = render(ClaudePanel);
      const text = container.textContent;
      for (const shown of ['Bash', 'command', 'node a.js', 'node b.js', '5', '"A": "1"']) {
         expect(text).toContain(shown);
      }
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.Allow' }));
      expect(connection.answer).toHaveBeenLastCalledWith({ id: 'p', allow: true });
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.Deny' }));
      expect(connection.answer).toHaveBeenLastCalledWith({ id: 'p', allow: false });
   });

   it('shows hidden characters as escapes', () => {
      const escaped = escapeHidden(HIDDEN);
      connection.requests = [
         {
            id: 'p',
            kind: 'permission',
            toolName: `Tool${HIDDEN}`,
            input: { [`key${HIDDEN}`]: `value${HIDDEN}` },
         },
      ];
      const permission = render(ClaudePanel);
      expect(permission.container.textContent.split(escaped)).toHaveLength(4);
      expect(permission.container.textContent).not.toContain(HIDDEN);
      permission.unmount();
      connection.requests = [
         questionRequest('q', [
            {
               question: `Q${HIDDEN}`,
               multiSelect: false,
               options: [{ label: `L${HIDDEN}`, description: `D${HIDDEN}` }],
            },
         ]),
      ];
      const asked = render(ClaudePanel);
      expect(asked.container.textContent.split(escaped)).toHaveLength(4);
      expect(asked.container.textContent).not.toContain(HIDDEN);
   });

   it('a double-click answers only the request that was shown', async () => {
      connection.requests = [{ id: 'p', kind: 'permission', toolName: 'Bash', input: {} }];
      const permission = render(ClaudePanel);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.Allow' }), { detail: 2 });
      permission.unmount();
      connection.requests = [questionRequest('q', [question('Floor?', ['Stone'])])];
      const single = render(ClaudePanel);
      await fireEvent.click(screen.getByRole('button', { name: /Stone/ }), { detail: 2 });
      single.unmount();
      connection.requests = [questionRequest('q', [question('A?', ['x'], true), question('B?', ['y'])])];
      render(ClaudePanel);
      await fireEvent.click(screen.getByRole('checkbox', { name: /x/ }));
      await fireEvent.click(screen.getByRole('radio', { name: /y/ }));
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Claude.Submit' }), { detail: 2 });
      expect(connection.answer).not.toHaveBeenCalled();
   });

   it('the next request starts without picks', async () => {
      connection.requests = [questionRequest('q1', [question('A?', ['x', 'y']), question('B?', ['z'])])];
      render(ClaudePanel);
      await fireEvent.click(screen.getAllByRole('radio', { name: /x/ })[0]);
      expect(screen.getAllByRole('radio').some((radio) => radio.checked)).toBe(true);
      connection.requests = [questionRequest('q2', [question('A?', ['x', 'y']), question('B?', ['z'])])];
      await vi.waitFor(() => expect(screen.getAllByRole('radio').some((radio) => radio.checked)).toBe(false));
      expect(screen.getByRole('button', { name: 'WIRETAP.Claude.Submit' }).disabled).toBe(true);
   });
});
