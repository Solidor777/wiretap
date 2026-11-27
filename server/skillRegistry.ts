import { inspectSkill, rewriteSkillName, validateSkillEntry } from '../shared/skills.js';
import type { SkillFile, SkillInspection, SkillOutcome, SkillPower } from '../shared/skills.js';
import { cleanForLog } from './logText.ts';

/**
 * A skill a Foundry client registered with `bridge:registry`, after sanitizing: the entry checked again by the sidecar,
 * with the frontmatter name Wiretap writes and the powers and hash of the files as the entry carried them.
 */
export interface RegistrySkill {
   /** The registered skill name: `<moduleId>__<skill>` for a plugin skill, a shipped name otherwise. */
   name: string;
   /** The owning module's id; present on a plugin skill only. */
   moduleId?: string;
   /** The one-line frontmatter description. */
   description: string;
   /** The skill's files, `SKILL.md` first, its frontmatter `name` line rewritten to `name`. */
   files: SkillFile[];
   /**
    * The SHA-256 of the files as the entry carried them, before the name rewrite, so it equals the hash the GM client
    * computes and the hash a skill decision names.
    */
   sha256: string;
   /** The powers the sidecar found in the entry's SKILL.md, before the name rewrite. */
   powers: SkillPower[];
}

/** The outcome of sanitizing the skill entries of one registry payload. */
interface SkillsOutcome {
   /** The accepted skills, in the payload's order. */
   skills: RegistrySkill[];
   /** The entries that were refused. */
   refused: number;
}

// Longest skill label written to a log line, in UTF-8 bytes.
const LOG_LABEL_BYTES: number = 48;

// Longest refusal reason written to a log line, in UTF-8 bytes.
const LOG_REASON_BYTES: number = 200;

// The refusal for a name that repeats an earlier accepted name without case.
const DUPLICATE_REASON: string = 'duplicate name in this registry (skill names are compared without case)';

// The refusal for an entry whose reading throws.
const UNREADABLE_REASON: string = 'the skill entry is unreadable';

/**
 * Reduce the untrusted skill entries of a `bridge:registry` payload to the skills that pass their checks. Every entry
 * is judged again here, because any local process can claim a GM endpoint: `validateSkillEntry` first, then the name
 * against the names accepted before it, compared in lower case, since Windows folder names compare without case and
 * two such skills would share one folder. A refused entry is logged with its reason and dropped. Every accepted skill
 * carries `inspectSkill` of its validated files taken before its `SKILL.md` name line is rewritten to the registered
 * name. There is no bound on the number of skills: the payload is bounded by the Socket.IO `maxHttpBufferSize`
 * (1,000,000 bytes), and the caller's throttled logger bounds the log output.
 * @param {unknown[]} entries - The untrusted skill entries.
 * @param {(line: string) => void} log - Receives one line per refusal; callers pass a throttled logger.
 * @returns {SkillsOutcome} The accepted skills and the number of refused entries.
 */
export function sanitizeSkills(entries: unknown[], log: (line: string) => void): SkillsOutcome {
   // The accepted skills.
   const skills: RegistrySkill[] = [];
   // The lower-case names accepted so far.
   const seen: Set<string> = new Set();
   // The entries refused.
   let refused: number = 0;
   for (let index: number = 0; index < entries.length; index += 1) {
      // The entry's label in log lines: its name when it is a string, else its position.
      let label: string = `#${index}`;
      // Why the entry is refused, or null while it is accepted.
      let reason: string | null = null;
      try {
         const entry: unknown = entries[index];
         if (typeof entry === 'object' && entry !== null && Object.hasOwn(entry, 'name')) {
            // The entry's own name.
            const name: unknown = (entry as Record<string, unknown>).name;
            if (typeof name === 'string') {
               label = cleanForLog(name, LOG_LABEL_BYTES);
            }
         }
         // The shared checks of the entry.
         const outcome: SkillOutcome = validateSkillEntry(entry);
         if (!outcome.ok) {
            reason = outcome.reason;
         } else if (seen.has(outcome.skill.name.toLowerCase())) {
            reason = DUPLICATE_REASON;
         } else {
            seen.add(outcome.skill.name.toLowerCase());
            // The powers and hash of the files as the entry carried them.
            const inspection: SkillInspection = inspectSkill(outcome.skill.files);
            // The files with the SKILL.md name line rewritten to the registered name.
            const files: SkillFile[] = outcome.skill.files.map((file: SkillFile, at: number): SkillFile => {
               return at === 0
                  ? {
                     path: file.path,
                     text: rewriteSkillName(file.text, outcome.skill.name),
                  }
                  : file;
            });
            skills.push({
               ...(outcome.skill.moduleId === undefined ? {} : { moduleId: outcome.skill.moduleId }),
               name: outcome.skill.name,
               description: outcome.skill.description,
               files,
               sha256: inspection.sha256,
               powers: inspection.powers,
            });
         }
      } catch {
         reason = UNREADABLE_REASON;
      }
      if (reason !== null) {
         refused += 1;
         log(
            `Wiretap sidecar | registry refused skill ${JSON.stringify(label)}: `
               + cleanForLog(reason, LOG_REASON_BYTES),
         );
      }
   }
   return {
      skills,
      refused,
   };
}
