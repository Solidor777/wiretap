/**
 * The `bridge:registry` payload the client pushes, held within the sidecar's message bound. The sidecar's Socket.IO
 * server drops a message over its `maxHttpBufferSize` of 1,000,000 bytes (the engine.io default, which the sidecar
 * keeps), so an oversized push would leave the endpoint with no tools at all. The payload is held to
 * `REGISTRY_WIRE_MAX_BYTES`, the same margin below that bound that `RESULT_WIRE_MAX_BYTES` keeps for results.
 *
 * Only plugin entries (those with an own `moduleId`) are left out: plugin skills first, then plugin tools, each the
 * largest first. Plugin tools and skills are unbounded in number and size, while the shipped tools are each held to
 * `DEFINITION_MAX_BYTES` and the shipped skills are Wiretap's own guides, so the shipped entries always reach the sidecar.
 * Skills go before tools because a tool left out cannot be called at all, while a skill left out only loses its
 * guidance. Leaving out the largest first keeps one very large plugin entry from pushing out the small entries of every
 * module registered after it.
 */
import { SCRIPT_API_VERSION } from '$shared/scripts.js';
import { utf8Bytes } from '$shared/utf8.js';

/**
 * The largest serialized registry payload the client pushes, in UTF-8 bytes. `SCHEMA_EXPANDED_NODES_MAX` of
 * `shared/schemaValidate.js` is sized against this bound.
 * @type {number}
 */
export const REGISTRY_WIRE_MAX_BYTES = 900_000;

/**
 * The sidecar's Socket.IO `maxHttpBufferSize`, in bytes, named in the log line of a left-out entry.
 * @type {number}
 */
const SOCKET_MESSAGE_MAX_BYTES = 1_000_000;

/**
 * Order the plugin entries of one list for leaving out: largest serialized entry first, and among equal sizes the
 * later registration first.
 * @param {{ moduleId?: string }[]} entries - The entries in registration order.
 * @param {number[]} sizes - The UTF-8 bytes of each entry's JSON, by index.
 * @returns {number[]} The indexes of the plugin entries in leave-out order.
 */
function leaveOutOrder(entries, sizes) {
   return entries
      .map((entry, index) => index)
      .filter((index) => Object.hasOwn(entries[index], 'moduleId'))
      .sort((a, b) => sizes[b] - sizes[a] || b - a);
}

/**
 * Measure each entry's JSON once.
 * @param {object[]} entries - The definitions or skill entries of one list, in registration order.
 * @returns {number[]} The UTF-8 bytes of each entry's JSON, by index.
 */
function measure(entries) {
   return entries.map((entry) => utf8Bytes(JSON.stringify(entry)));
}

/**
 * Build the registry payload from the registered definitions and skills. While the serialized payload is over
 * `REGISTRY_WIRE_MAX_BYTES`, it leaves out plugin skills, then plugin definitions, each in order of serialized size,
 * largest first, and among equal sizes the most recently registered first; it stops as soon as the payload fits.
 * Shipped definitions and skills are never left out, so a payload whose shipped entries alone pass the bound is
 * returned over it, and the kept entries stay in registration order. Each entry's JSON is measured once, and the work
 * is O(n log n) in the number of entries (one sort of each list's plugin entries). Logs one line per entry left out,
 * in the order they are left out, so every left-out skill's line comes before any left-out tool's line.
 * @param {import('$shared/scripts.js').ScriptDefinition[]} definitions - The definitions in registration order.
 * @param {import('$shared/skills.js').SkillEntry[]} skills - The skill entries in registration order.
 * @param {(line: string) => void} log - Receives one line per entry left out.
 * @returns {import('$shared/scripts.js').ScriptRegistryPayload} The payload to emit.
 */
export function buildRegistryPayload(definitions, skills, log) {
   /** @type {number[]} The UTF-8 bytes of each definition's JSON, by index. */
   const scriptSizes = measure(definitions);
   /** @type {number[]} The UTF-8 bytes of each skill's JSON, by index. */
   const skillSizes = measure(skills);
   /** @type {boolean[]} Whether each definition stays in the payload, by index. */
   const scriptsKept = definitions.map(() => true);
   /** @type {boolean[]} Whether each skill stays in the payload, by index. */
   const skillsKept = skills.map(() => true);
   /**
    * @type {{ kind: 'tool' | 'skill', name: string, size: number, kept: boolean[], index: number }[]} The plugin
    * entries in leave-out order: every plugin skill, then every plugin tool.
    */
   const candidates = [
      ...leaveOutOrder(skills, skillSizes).map((index) => ({
         kind: 'skill',
         name: skills[index].name,
         size: skillSizes[index],
         kept: skillsKept,
         index,
      })),
      ...leaveOutOrder(definitions, scriptSizes).map((index) => ({
         kind: 'tool',
         name: definitions[index].name,
         size: scriptSizes[index],
         kept: scriptsKept,
         index,
      })),
   ];
   /** @type {{ tool: number, skill: number }} The entries of each list kept so far. */
   const counts = {
      tool: definitions.length,
      skill: skills.length,
   };
   /**
    * @type {number} The payload's serialized size: the envelope, every kept entry and the commas between the entries
    * of each list.
    */
   let total =
      utf8Bytes(
         JSON.stringify({
            apiVersion: SCRIPT_API_VERSION,
            scripts: [],
            skills: [],
         }),
      ) +
      scriptSizes.reduce((sum, size) => sum + size, 0) +
      Math.max(counts.tool - 1, 0) +
      skillSizes.reduce((sum, size) => sum + size, 0) +
      Math.max(counts.skill - 1, 0);
   for (const candidate of candidates) {
      if (total <= REGISTRY_WIRE_MAX_BYTES) {
         break;
      }
      candidate.kept[candidate.index] = false;
      counts[candidate.kind] -= 1;
      total -= candidate.size + (counts[candidate.kind] > 0 ? 1 : 0);
      log(
         `Wiretap | registry push left out plugin ${candidate.kind} ${JSON.stringify(candidate.name)}: the registry ` +
            `message would exceed ${REGISTRY_WIRE_MAX_BYTES} bytes (the sidecar's Socket.IO message bound is ` +
            `${SOCKET_MESSAGE_MAX_BYTES} bytes)`,
      );
   }
   return {
      apiVersion: SCRIPT_API_VERSION,
      scripts: definitions.filter((definition, index) => scriptsKept[index]),
      skills: skills.filter((skill, index) => skillsKept[index]),
   };
}
