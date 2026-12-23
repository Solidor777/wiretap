// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
   changelogSection,
   expandAllowList,
   releaseManifest,
   releaseVersion,
   stageRelease,
} from '../../scripts/lib/releaseStage.mjs';

/**
 * The gitignored folder that holds the scratch module roots.
 * @type {string}
 */
const SCRATCH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'tmp');

/**
 * The repository address of the mock module.
 * @type {string}
 */
const REPO_URL = 'https://github.com/MOCK_OWNER/mock-module';

/**
 * The tracked manifest of the mock module.
 * @type {import('../../scripts/lib/releaseStage.mjs').ModuleManifest & { url: string }}
 */
const manifest = {
   id: 'mock-module',
   version: '1.2.3',
   url: REPO_URL,
   manifest: `${REPO_URL}/releases/latest/download/module.json`,
   esmodules: ['dist/index.js'],
   languages: [{ path: 'lang/en.json' }],
};

/**
 * What the released addresses of the mock module are built from.
 * @type {{ repoUrl: string, id: string, version: string }}
 */
const RELEASE = {
   repoUrl: REPO_URL,
   id: 'mock-module',
   version: '1.2.3',
};

/**
 * The content of the mock module's script file. It holds a CRLF line end and a byte that is not valid UTF-8, so a copy
 * made through text would differ.
 * @type {Buffer}
 */
const SCRIPT_BYTES = Buffer.from([
   0x2f,
   0x2f,
   0xff,
   0x0d,
   0x0a,
]);

/**
 * How many scratch roots this file has made; it keeps their names unique.
 * @type {number}
 */
let scratchCount = 0;

/**
 * Create a new mock module root with a manifest, a script file, a language file and a stray notes file.
 * @returns {string} The absolute path of the root.
 */
function mockModule() {
   scratchCount += 1;
   /** @type {string} The new root. */
   const root = path.join(SCRATCH, `release-stage-${Date.now()}-${process.pid}-${scratchCount}`);
   fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
   fs.mkdirSync(path.join(root, 'lang'), { recursive: true });
   fs.writeFileSync(path.join(root, 'module.json'), JSON.stringify(manifest));
   fs.writeFileSync(path.join(root, 'dist', 'index.js'), SCRIPT_BYTES);
   fs.writeFileSync(path.join(root, 'lang', 'en.json'), '{ "MOCK": "MOCK text" }');
   fs.writeFileSync(path.join(root, 'lang', 'notes.md'), 'MOCK notes');
   return root;
}

/**
 * Build the version sources of a release, all at 1.2.3 unless a value is given.
 * @param {object} [values] - The values to replace.
 * @param {string} [values.tag] - The release tag.
 * @param {string} [values.packageVersion] - The version in package.json.
 * @param {string} [values.lockVersion] - The top-level version in package-lock.json.
 * @param {string} [values.lockRoot] - The root package's version in package-lock.json.
 * @returns {Parameters<typeof releaseVersion>[0]} The input of `releaseVersion`.
 */
function versionSources({
   tag = 'v1.2.3',
   packageVersion = '1.2.3',
   lockVersion = '1.2.3',
   lockRoot = '1.2.3',
} = {}) {
   return {
      tag,
      manifest,
      packageJson: { version: packageVersion },
      lock: {
         version: lockVersion,
         packages: { '': { version: lockRoot } },
      },
   };
}

describe('releaseVersion', () => {
   it('accepts matching versions', () => {
      expect(releaseVersion(versionSources())).toBe('1.2.3');
   });

   it.each([
      ['tag', { tag: 'v1.2.4' }],
      ['package.json', { packageVersion: '1.2.4' }],
      ['package-lock.json', { lockVersion: '1.2.4' }],
      ['package-lock.json root package', { lockRoot: '1.2.4' }],
   ])('refuses a version mismatch: %s', (_place, values) => {
      expect(() => releaseVersion(versionSources(values))).toThrow(/1\.2\.4 .*1\.2\.3/);
   });
});

describe('releaseManifest', () => {
   it('writes the released manifest URLs', () => {
      expect(releaseManifest(manifest, RELEASE)).toEqual({
         ...manifest,
         download: `${REPO_URL}/releases/download/v1.2.3/mock-module.zip`,
      });
   });

   it('refuses a wrong latest URL', () => {
      const pinned = {
         ...manifest,
         manifest: `${REPO_URL}/releases/download/v1.2.3/module.json`,
      };
      expect(() => releaseManifest(pinned, RELEASE)).toThrow(`module.json "manifest" must be ${manifest.manifest}`);
   });
});

describe('changelogSection', () => {
   const changelog = '# Changelog\n\n## 1.2.3\n\n- MOCK change\n\n## 1.2.2\n\n- old\n';

   it('reads the changelog section', () => {
      expect(changelogSection(changelog, '1.2.3')).toBe('- MOCK change');
   });

   it('refuses a missing section', () => {
      expect(() => changelogSection(changelog, '9.9.9')).toThrow('CHANGELOG.md has no section for 9.9.9');
   });
});

describe('expandAllowList', () => {
   it('takes only tracked files from a folder', () => {
      const root = mockModule();
      const listTracked = (entry) => [
         'lang/en.json',
         'module.json',
      ].filter((file) => file.startsWith(entry));
      expect(fs.existsSync(path.join(root, 'lang', 'notes.md'))).toBe(true);
      expect(expandAllowList([
         'module.json',
         'lang/',
      ], listTracked, [])).toEqual([
         'lang/en.json',
         'module.json',
      ]);
   });

   it('refuses an untracked file entry', () => {
      expect(() => expandAllowList(['LICENSE'], () => [], [])).toThrow(/LICENSE .*not tracked/);
   });

   it('accepts an untracked build output named by the manifest', () => {
      expect(expandAllowList(['dist/index.js'], () => [], manifest.esmodules)).toEqual(['dist/index.js']);
   });
});

describe('stageRelease', () => {
   /** @type {string[]} The files the mock release ships. */
   const files = [
      'dist/index.js',
      'lang/en.json',
      'module.json',
   ];

   it('refuses an existing output folder', () => {
      const root = mockModule();
      const out = path.join(root, 'out');
      fs.mkdirSync(out);
      fs.writeFileSync(path.join(out, 'marker.txt'), 'MOCK marker');
      expect(() => stageRelease({
         root,
         out,
         files,
         manifest,
      })).toThrow('already exists');
      expect(fs.readdirSync(out)).toEqual(['marker.txt']);
      expect(fs.readFileSync(path.join(out, 'marker.txt'), 'utf8')).toBe('MOCK marker');
   });

   it('refuses a manifest file missing from the list', () => {
      const root = mockModule();
      expect(() => stageRelease({
         root,
         out: path.join(root, 'out'),
         files: files.filter((file) => file !== 'lang/en.json'),
         manifest,
      })).toThrow('lang/en.json');
   });

   it('stages the listed files and the released manifest', () => {
      const root = mockModule();
      const out = path.join(root, 'out');
      const released = releaseManifest(manifest, RELEASE);
      stageRelease({
         root,
         out,
         files,
         manifest: released,
      });
      for (const file of files.filter((name) => name !== 'module.json')) {
         expect(fs.readFileSync(path.join(out, file)).equals(fs.readFileSync(path.join(root, file)))).toBe(true);
      }
      expect(JSON.parse(fs.readFileSync(path.join(out, 'module.json'), 'utf8'))).toEqual(released);
      expect(fs.existsSync(path.join(out, 'lang', 'notes.md'))).toBe(false);
   });
});
