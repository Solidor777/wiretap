import { describe, it, expect } from 'vitest';
import lang from '../../lang/en.json';
import { TERMINAL_WARNINGS } from '$shared/protocol.js';

describe('terminal launch warning codes', () => {
   it('lists the four launch warning codes with their wire values', () => {
      expect(TERMINAL_WARNINGS).toEqual({
         UNWIRED_COMMAND: 'unwired-command',
         UNWIRED_PATH: 'unwired-path',
         UNWIRED_WRITE: 'unwired-write',
         CWD_MISSING: 'cwd-missing',
      });
      expect(Object.isFrozen(TERMINAL_WARNINGS)).toBe(true);
   });

   it.each(Object.values(TERMINAL_WARNINGS))('has a non-empty English text for %s', (code) => {
      expect(typeof lang.WIRETAP.Terminal.Warning[code]).toBe('string');
      expect(lang.WIRETAP.Terminal.Warning[code].length).toBeGreaterThan(0);
   });

   it('has a text for no code the protocol does not list', () => {
      expect(Object.keys(lang.WIRETAP.Terminal.Warning).sort()).toEqual(Object.values(TERMINAL_WARNINGS).sort());
   });
});
