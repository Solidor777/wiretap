/**
 * Selector specificity as [ids, classes-attributes-pseudo-classes, types-pseudo-elements].
 * @typedef {[number, number, number]} Specificity
 */

/** @type {Set<string>} Pseudo-elements written with one colon for historical reasons; they count as pseudo-elements. */
const LEGACY_PSEUDO_ELEMENTS = new Set([
   'before',
   'after',
   'first-line',
   'first-letter',
]);

/** @type {Set<string>} Pseudo-classes that count as their most specific argument. */
const MOST_SPECIFIC_ARGUMENT = new Set([
   'is',
   'not',
   'has',
]);

/** @type {Set<string>} Pseudo-classes whose "of S" clause adds to their own count. */
const NTH_WITH_SELECTOR = new Set([
   'nth-child',
   'nth-last-child',
]);

/**
 * Find the end of a quoted string.
 * @param {string} text - The text holding the string.
 * @param {number} start - The index of the opening quote.
 * @returns {number} The index just after the closing quote, or the text length when it is unterminated.
 */
function skipString(text, start) {
   /** @type {string} The quote character. */
   const quote = text[start];
   /** @type {number} The scan position. */
   let index = start + 1;
   while (index < text.length && text[index] !== quote) {
      index += text[index] === '\\' ? 2 : 1;
   }
   return Math.min(index + 1, text.length);
}

/**
 * Find the bracket that closes a "(" or "[", skipping strings, escapes and nested brackets.
 * @param {string} text - The text holding the brackets.
 * @param {number} open - The index of the opening bracket.
 * @returns {number} The index of the matching closing bracket, or the text length when there is none.
 */
function closeOf(text, open) {
   /** @type {number} How many brackets are open. */
   let depth = 0;
   /** @type {number} The scan position. */
   let index = open;
   while (index < text.length) {
      /** @type {string} The character at the position. */
      const char = text[index];
      if (char === '\\') {
         index += 2;
      } else if (char === '"' || char === "'") {
         index = skipString(text, index);
      } else {
         if (char === '(' || char === '[') {
            depth += 1;
         } else if (char === ')' || char === ']') {
            depth -= 1;
            if (depth === 0) {
               return index;
            }
         }
         index += 1;
      }
   }
   return text.length;
}

/**
 * Find the end of an identifier, counting an escaped character as part of it.
 * @param {string} text - The text holding the identifier.
 * @param {number} start - The index of its first character.
 * @returns {number} The index just after the identifier.
 */
function identEnd(text, start) {
   /** @type {number} The scan position. */
   let index = start;
   while (index < text.length) {
      /** @type {string} The character at the position. */
      const char = text[index];
      if (char === '\\') {
         index += 2;
      } else if (/[\w-]/.test(char) || char.charCodeAt(0) > 127) {
         index += 1;
      } else {
         break;
      }
   }
   return Math.min(index, text.length);
}

/**
 * Split a selector list at its top-level commas; commas inside brackets, parentheses and strings stay.
 * Algorithm: Selectors Level 4, section 3.1 (a selector list is comma-separated).
 * Source: Selectors Level 4 (https://www.w3.org/TR/selectors-4/).
 * @param {string} text - The text of a selector list.
 * @returns {string[]} The trimmed, non-empty selectors.
 */
export function splitSelectorList(text) {
   /** @type {string[]} The selectors found. */
   const parts = [];
   /** @type {number} The start of the selector being read. */
   let from = 0;
   /** @type {number} How many brackets or parentheses are open. */
   let depth = 0;
   /** @type {number} The scan position. */
   let index = 0;
   while (index < text.length) {
      /** @type {string} The character at the position. */
      const char = text[index];
      if (char === '\\') {
         index += 2;
      } else if (char === '"' || char === "'") {
         index = skipString(text, index);
      } else {
         if (char === '(' || char === '[') {
            depth += 1;
         } else if (char === ')' || char === ']') {
            depth -= 1;
         } else if (char === ',' && depth === 0) {
            parts.push(text.slice(from, index));
            from = index + 1;
         }
         index += 1;
      }
   }
   parts.push(text.slice(from));
   return parts.map((part) => part.trim()).filter((part) => part !== '');
}

/**
 * Pick the larger of two specificities.
 * @param {Specificity} first - One specificity.
 * @param {Specificity} second - The other specificity.
 * @returns {Specificity} The one that is higher, comparing ids, then classes, then types.
 */
function larger(first, second) {
   for (let index = 0; index < 3; index += 1) {
      if (first[index] !== second[index]) {
         return first[index] > second[index] ? first : second;
      }
   }
   return first;
}

/**
 * Find the most specific selector of a list.
 * @param {string} list - A selector list.
 * @returns {Specificity} Its highest specificity; zero for an empty list.
 */
function mostSpecific(list) {
   return splitSelectorList(list).reduce((best, selector) => larger(best, specificity(selector)), [
      0,
      0,
      0,
   ]);
}

/**
 * Compute the specificity of a complex selector.
 * Algorithm: Selectors Level 4, section 17. Ids count as a, classes, attributes and pseudo-classes as b, types and
 * pseudo-elements as c. :is(), :not() and :has() count as their most specific argument, :where() as nothing, and
 * :nth-child() and :nth-last-child() as one pseudo-class plus the most specific selector after "of".
 * Source: Selectors Level 4 (https://www.w3.org/TR/selectors-4/).
 * @param {string} selector - One complex selector, not a list.
 * @returns {Specificity} The specificity as [a, b, c].
 */
export function specificity(selector) {
   /** @type {number} The id count. */
   let a = 0;
   /** @type {number} The class, attribute and pseudo-class count. */
   let b = 0;
   /** @type {number} The type and pseudo-element count. */
   let c = 0;
   /** @type {number} The scan position. */
   let index = 0;
   while (index < selector.length) {
      /** @type {string} The character at the position. */
      const char = selector[index];
      if (char === '#') {
         a += 1;
         index = identEnd(selector, index + 1);
      } else if (char === '.') {
         b += 1;
         index = identEnd(selector, index + 1);
      } else if (char === '[') {
         b += 1;
         index = closeOf(selector, index) + 1;
      } else if (char === ':') {
         /** @type {boolean} True for a double colon, a pseudo-element. */
         const element = selector[index + 1] === ':';
         /** @type {number} Where the pseudo's name starts. */
         const nameStart = index + (element ? 2 : 1);
         /** @type {number} Where the pseudo's name ends. */
         const nameEnd = identEnd(selector, nameStart);
         /** @type {string} The lower-case pseudo name. */
         const name = selector.slice(nameStart, nameEnd).toLowerCase();
         /** @type {boolean} True when arguments follow in parentheses. */
         const functional = selector[nameEnd] === '(';
         /** @type {string} The arguments, empty for a plain pseudo. */
         let args = '';
         index = nameEnd;
         if (functional) {
            /** @type {number} The index of the closing parenthesis. */
            const close = closeOf(selector, nameEnd);
            args = selector.slice(nameEnd + 1, close);
            index = close + 1;
         }
         if (element || LEGACY_PSEUDO_ELEMENTS.has(name)) {
            c += 1;
         } else if (functional && name === 'where') {
            continue;
         } else if (functional && MOST_SPECIFIC_ARGUMENT.has(name)) {
            /** @type {Specificity} The most specific argument. */
            const [x, y, z] = mostSpecific(args);
            a += x;
            b += y;
            c += z;
         } else {
            b += 1;
            /** @type {RegExpExecArray | null} The "of" clause of an :nth-child() argument. */
            const of = functional && NTH_WITH_SELECTOR.has(name) ? /\sof\s/i.exec(args) : null;
            if (of) {
               /** @type {Specificity} The most specific selector after "of". */
               const [x, y, z] = mostSpecific(args.slice(of.index + of[0].length));
               a += x;
               b += y;
               c += z;
            }
         }
      } else if (char === '"' || char === "'") {
         index = skipString(selector, index);
      } else if (char === '\\' || /[\w-]/.test(char) || char.charCodeAt(0) > 127) {
         c += 1;
         index = identEnd(selector, index);
      } else {
         index += 1;
      }
   }
   return [
      a,
      b,
      c,
   ];
}
