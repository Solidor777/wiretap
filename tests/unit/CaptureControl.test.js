import { render, screen, fireEvent } from '@testing-library/svelte';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import CaptureControl from '~/components/CaptureControl.svelte';
import { captureState, allowCapture, stopCapture } from '~/bridge/inspect/capture.svelte.js';

// Keep the real reactive state; replace only the two actions with spies.
vi.mock('~/bridge/inspect/capture.svelte.js', async (importOriginal) => ({
   ...(await importOriginal()),
   allowCapture: vi.fn(),
   stopCapture: vi.fn(),
}));

describe('CaptureControl', () => {
   beforeEach(() => {
      captureState.status = 'off';
   });

   afterEach(() => {
      captureState.status = 'off';
      vi.mocked(allowCapture).mockClear();
      vi.mocked(stopCapture).mockClear();
   });

   it('shows Allow capture while off and calls allowCapture on click', async () => {
      render(CaptureControl);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Capture.Allow' }));
      expect(allowCapture).toHaveBeenCalledTimes(1);
   });

   it('shows Stop capture while on and calls stopCapture on click', async () => {
      captureState.status = 'on';
      render(CaptureControl);
      await fireEvent.click(screen.getByRole('button', { name: 'WIRETAP.Capture.Stop' }));
      expect(stopCapture).toHaveBeenCalledTimes(1);
   });

   it.each([
      ['off', 'WIRETAP.Capture.Status.Off'],
      ['on', 'WIRETAP.Capture.Status.On'],
      ['cancelled', 'WIRETAP.Capture.Status.Cancelled'],
      ['unavailable', 'WIRETAP.Capture.Status.Unavailable'],
   ])('shows the status text and data-status for %s', (status, key) => {
      captureState.status = status;
      render(CaptureControl, { props: { announces: true } });
      const line = screen.getByRole('status');
      expect(line.textContent.trim()).toBe(key);
      expect(line.getAttribute('data-status')).toBe(status);
   });

   it('disables the button while unavailable', () => {
      captureState.status = 'unavailable';
      render(CaptureControl);
      expect(screen.getByRole('button').disabled).toBe(true);
   });
});
