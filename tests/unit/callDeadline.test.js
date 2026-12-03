import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createCallDeadline } from '~/bridge/scripts/callDeadline.js';

beforeEach(() => {
   vi.useFakeTimers();
});

afterEach(() => {
   vi.useRealTimers();
});

describe('createCallDeadline', () => {
   it('expires once when the limit passes with no pause', () => {
      const onExpire = vi.fn();
      createCallDeadline({
         limitMs: 8000,
         onExpire,
      });
      vi.advanceTimersByTime(7999);
      expect(onExpire).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onExpire).toHaveBeenCalledTimes(1);
   });

   it('pauses the handler limit while the GM is asked', () => {
      const onExpire = vi.fn();
      const deadline = createCallDeadline({
         limitMs: 8000,
         onExpire,
      });
      vi.advanceTimersByTime(7000);
      deadline.pause();
      vi.advanceTimersByTime(60000);
      expect(onExpire).not.toHaveBeenCalled();
      expect(deadline.remaining()).toBe(1000);
      deadline.resume();
      vi.advanceTimersByTime(999);
      expect(onExpire).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(onExpire).toHaveBeenCalledTimes(1);
   });

   it('nests pauses and reports one pause and one resume', () => {
      const onPause = vi.fn();
      const onResume = vi.fn();
      const onExpire = vi.fn();
      const deadline = createCallDeadline({
         limitMs: 8000,
         onExpire,
         onPause,
         onResume,
      });
      vi.advanceTimersByTime(3000);
      deadline.pause();
      deadline.pause();
      expect(onPause).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(20000);
      deadline.resume();
      expect(onResume).not.toHaveBeenCalled();
      vi.advanceTimersByTime(20000);
      expect(onExpire).not.toHaveBeenCalled();
      deadline.resume();
      expect(onResume).toHaveBeenCalledTimes(1);
      expect(onResume).toHaveBeenCalledWith(5000);
      vi.advanceTimersByTime(5000);
      expect(onExpire).toHaveBeenCalledTimes(1);
   });

   it('reports the time left without the paused time', () => {
      const deadline = createCallDeadline({
         limitMs: 8000,
         onExpire: () => undefined,
      });
      vi.advanceTimersByTime(2500);
      expect(deadline.remaining()).toBe(5500);
      deadline.pause();
      vi.advanceTimersByTime(10000);
      expect(deadline.remaining()).toBe(5500);
   });

   it('never fires after clear, and a later resume starts nothing', () => {
      const onExpire = vi.fn();
      const deadline = createCallDeadline({
         limitMs: 8000,
         onExpire,
      });
      deadline.pause();
      deadline.clear();
      deadline.resume();
      vi.advanceTimersByTime(60000);
      expect(onExpire).not.toHaveBeenCalled();
   });
});
