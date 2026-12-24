import path from 'node:path';

/*
 * Which web pages may reach the sidecar: the Foundry page at the address Foundry itself is set to use, and the Vite dev
 * server's page. The list stays short and exact because the sidecar starts terminals: accepting any loopback port would
 * let every local web page the GM opens reach it.
 */

// The port Foundry listens on when its options file names none.
export const DEFAULT_FOUNDRY_PORT: number = 30000;

// The page origins of the Vite dev server (`server.port` in vite.config.mjs, where `npm run dev` serves the page).
export const DEV_SERVER_ORIGINS: readonly string[] = [
   'http://localhost:30001',
   'http://127.0.0.1:30001',
];

// The largest TCP port number.
const MAX_PORT: number = 65_535;

/** The page origins the sidecar accepts and where they came from. */
export interface FoundryOrigins {
   /** The accepted origins: the Foundry page's first, then the dev server's. */
   origins: string[];
   /** `WIRETAP_FOUNDRY_ORIGIN`, Foundry's options file, or Foundry's default address. */
   source: 'env' | 'options' | 'default';
   /** Why an existing options file was not used; absent when it was used or does not exist. */
   note?: string;
}

/**
 * Choose the page origins the sidecar accepts: `WIRETAP_FOUNDRY_ORIGIN` when set, else the loopback addresses with the
 * port and scheme of `<user data>/Config/options.json`, else those of Foundry's default address.
 * @param {{ userData: string | null; env: Readonly<Record<string, string | undefined>>;
 *        readOptions: (file: string) => string }} input - The Foundry user data folder (null when unknown), the
 *        environment, and the reader of the options file's text.
 * @returns {FoundryOrigins} The origins, their source and why an existing options file was not used.
 * @throws {Error} When `WIRETAP_FOUNDRY_ORIGIN` is set but is not exactly one http or https origin.
 */
export function resolveFoundryOrigins(input: {
   userData: string | null;
   env: Readonly<Record<string, string | undefined>>;
   readOptions: (file: string) => string;
}): FoundryOrigins {
   // The origin the environment names; an empty value counts as unset.
   const named: string | undefined = input.env.WIRETAP_FOUNDRY_ORIGIN;
   if (named !== undefined && named !== '') {
      if (!isHttpOrigin(named)) {
         throw new Error('WIRETAP_FOUNDRY_ORIGIN must be one origin such as http://localhost:30000 (scheme, host and '
            + 'port, no path)');
      }
      return {
         origins: [
            named,
            ...DEV_SERVER_ORIGINS,
         ],
         source: 'env',
      };
   }
   if (input.userData === null) {
      return defaultOrigins();
   }
   // Foundry's options file.
   const file: string = path.join(input.userData, 'Config', 'options.json');
   // The file's text.
   let text: string;
   try {
      text = input.readOptions(file);
   } catch (error) {
      // The Node error code, when there is one.
      const code: string | undefined = (error as NodeJS.ErrnoException).code;
      return defaultOrigins(code === 'ENOENT' ? undefined : `${file} could not be read (${code})`);
   }
   // The parsed file.
   let options: unknown;
   try {
      options = JSON.parse(text);
   } catch {
      return defaultOrigins(`${file} is not valid JSON`);
   }
   if (typeof options !== 'object' || options === null || Array.isArray(options)) {
      return defaultOrigins(`${file} does not hold a JSON object`);
   }
   // The three options that decide the address, still unchecked.
   const { port, sslCert, sslKey }: { port?: unknown; sslCert?: unknown; sslKey?: unknown } = options;
   // Whether the port is one a server can listen on.
   const usablePort: boolean = typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= MAX_PORT;
   return {
      origins: loopbackOrigins(
         isFilled(sslCert) && isFilled(sslKey) ? 'https' : 'http',
         usablePort ? port as number : DEFAULT_FOUNDRY_PORT,
      ),
      source: 'options',
   };
}

/**
 * Report whether a text is exactly one http or https origin: scheme, host and a port other than the scheme's own, as a
 * browser writes it in the `Origin` header.
 * @param {string} value - The text.
 * @returns {boolean} True when the text equals the origin it parses to.
 */
function isHttpOrigin(value: string): boolean {
   try {
      // The parsed address.
      const url: URL = new URL(value);
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value;
   } catch {
      return false;
   }
}

/**
 * Report whether an option holds a non-empty text.
 * @param {unknown} value - The option's value.
 * @returns {boolean} True for a non-empty string.
 */
function isFilled(value: unknown): boolean {
   return typeof value === 'string' && value !== '';
}

/**
 * Build the accepted origins of a Foundry server on this machine.
 * @param {'http' | 'https'} scheme - The scheme Foundry serves.
 * @param {number} port - The port Foundry listens on.
 * @returns {string[]} The `localhost` and `127.0.0.1` origins, then the dev server's.
 */
function loopbackOrigins(scheme: 'http' | 'https', port: number): string[] {
   return [
      // `URL.origin` leaves out a scheme's own port (80, 443), as a browser does in the `Origin` header.
      new URL(`${scheme}://localhost:${port}`).origin,
      new URL(`${scheme}://127.0.0.1:${port}`).origin,
      ...DEV_SERVER_ORIGINS,
   ];
}

/**
 * Build the result for Foundry's default address.
 * @param {string} [note] - Why an existing options file was not used.
 * @returns {FoundryOrigins} The default origins, with the note when there is one.
 */
function defaultOrigins(note?: string): FoundryOrigins {
   return {
      origins: loopbackOrigins('http', DEFAULT_FOUNDRY_PORT),
      source: 'default',
      ...(note === undefined ? {} : { note }),
   };
}
