/**
 * The core op `placeTiles` and its tile sizing and placement math: tiles from images in the Foundry data or the
 * world's S3 storage placed on a scene level, sized by spaces, by the art's pixels per space or in pixels, at a point
 * or edge to edge against a tile, on the ground or overhead. Every image address of a call is checked before any image
 * loads; then every tile is checked, its image read and its data judged by the write guard before one
 * `createEmbeddedDocuments` call writes them all. A create is never judged by the write permissions, so nothing is
 * asked, but a cancelled call stops right before the write.
 */

import { WRITTEN_UUIDS_KEY } from '$shared/protocol.js';
import { ScriptError } from '~/bridge/scripts/registry.js';
import { guardWrite } from '~/bridge/scripts/writeGuard.js';
import { resolveTarget } from '~/bridge/view/target.js';
import { viewNumbers } from '~/bridge/view/viewCore.js';

/**
 * @typedef {object} TileSize
 * @property {number} width - The width in scene pixels.
 * @property {number} height - The height in scene pixels.
 */

/**
 * @typedef {object} TileSizeArgs
 * @property {number} [spaces] - The width in grid spaces; the height keeps the image's aspect.
 * @property {number} [pixelsPerSpace] - The image pixels that make one grid space.
 * @property {number} [width] - The width in scene pixels.
 * @property {number} [height] - The height in scene pixels.
 */

/**
 * @typedef {object} NeighbourTile
 * @property {number} x - The left edge in scene pixels.
 * @property {number} y - The top edge in scene pixels.
 * @property {number} width - The width in scene pixels.
 * @property {number} height - The height in scene pixels.
 * @property {number} rotation - The rotation in degrees.
 */

/**
 * @typedef {object} TilePlacement
 * @property {{ x: number, y: number }} [at] - The scene point the tile is anchored at.
 * @property {'center' | 'topLeft'} [anchor] - Which point of the tile sits on `at`; `center` by default.
 * @property {{ tile?: string, side: 'left' | 'right' | 'top' | 'bottom' }} [next] - The tile to place against and
 * the side of it the new tile goes on.
 */

/**
 * @typedef {object} TileArgs
 * @property {string} src - The image: a path in the Foundry data or an address on the world's S3 storage.
 * @property {{ x: number, y: number }} [at] - The anchor point.
 * @property {'center' | 'topLeft'} [anchor] - The anchor of `at`.
 * @property {{ tile: string, side: 'left' | 'right' | 'top' | 'bottom' }} [next] - The neighbour tile, by view
 * number or id, and the side.
 * @property {number} [spaces] - The width in grid spaces.
 * @property {number} [pixelsPerSpace] - The image pixels that make one grid space.
 * @property {number} [width] - The width in scene pixels.
 * @property {number} [height] - The height in scene pixels.
 * @property {number} [rotation] - The rotation in degrees; 0 by default.
 * @property {boolean} [hidden] - Whether only the GM sees the tile; false by default.
 * @property {'ground' | 'overhead'} [layer] - The tile layer; `ground` by default.
 * @property {'fade' | 'radial' | 'vision' | 'none'} [occlusion] - How an overhead tile gives way to tokens under it;
 * `fade` by default.
 */

/**
 * @typedef {object} NaturalSizeDeps
 * @property {typeof globalThis.fetch} fetch - The browser `fetch`, used for a HEAD request.
 * @property {typeof globalThis.Image} Image - The browser image class.
 */

/**
 * @typedef {object} S3Endpoint
 * @property {string} protocol - The endpoint's URL scheme with its colon, such as `https:`.
 * @property {string} host - The endpoint's host name, with its port when it has one.
 * @property {string} pathname - The path the endpoint puts before a bucket's keys, starting with `/`.
 */

/** @type {string} A base that a path with no host of its own resolves against, and nothing else does. */
const PATH_BASE = 'http://wiretap-path.invalid/';

/** @type {Readonly<Record<string, string>>} The occlusion argument mapped to its `CONST.OCCLUSION_MODES` key. */
const OCCLUSION_KEYS = Object.freeze({
   fade: 'FADE',
   radial: 'RADIAL',
   vision: 'VISION',
});

/**
 * Size a tile from its image's natural size and at most one size form. Tile `width` and `height` are integer fields
 * (`common/documents/tile.mjs:43-44`), so both results are rounded.
 * @param {TileSize} natural - The image's natural size in pixels.
 * @param {TileSizeArgs} size - The size form: `spaces`, `pixelsPerSpace`, `width` and / or `height`, or none.
 * @param {number} gridSize - The scene's pixels per grid space.
 * @returns {TileSize} The tile size in scene pixels.
 * @throws {ScriptError} ARGS_INVALID when more than one size form is given.
 */
export function tileSize(natural, size, gridSize) {
   /** @type {boolean[]} Which of the three size forms the arguments use. */
   const forms = [
      size.spaces !== undefined,
      size.pixelsPerSpace !== undefined,
      size.width !== undefined || size.height !== undefined,
   ];
   if (forms.filter(Boolean).length > 1) {
      throw new ScriptError('ARGS_INVALID', 'Pass one size form: spaces, pixelsPerSpace, or width and height.');
   }
   /** @type {number} The image's height over its width. */
   const aspect = natural.height / natural.width;
   /** @type {number} The unrounded width. */
   let width = natural.width;
   /** @type {number} The unrounded height. */
   let height = natural.height;
   if (size.spaces !== undefined) {
      width = size.spaces * gridSize;
      height = width * aspect;
   } else if (size.pixelsPerSpace !== undefined) {
      width = natural.width * (gridSize / size.pixelsPerSpace);
      height = natural.height * (gridSize / size.pixelsPerSpace);
   } else if (size.width !== undefined && size.height !== undefined) {
      width = size.width;
      height = size.height;
   } else if (size.width !== undefined) {
      width = size.width;
      height = width * aspect;
   } else if (size.height !== undefined) {
      height = size.height;
      width = height / aspect;
   }
   return {
      width: Math.round(width),
      height: Math.round(height),
   };
}

/**
 * Place a tile of a given size: its centre or top-left on `at`, or against a side of an unrotated neighbour with the
 * top edges aligned (left, right) or the left edges aligned (top, bottom).
 * @param {TilePlacement} placement - The anchor point or the neighbour side.
 * @param {TileSize} size - The tile size in scene pixels.
 * @param {NeighbourTile} [neighbour] - The neighbour tile, for `next`.
 * @returns {{ x: number, y: number }} The tile's top-left point in scene pixels, rounded.
 * @throws {ScriptError} ARGS_INVALID for `at` with `next`, for neither, or for a rotated neighbour.
 */
export function tilePosition(placement, size, neighbour) {
   if (placement.at !== undefined && placement.next !== undefined) {
      throw new ScriptError('ARGS_INVALID', 'at and next exclude each other.');
   }
   if (placement.at !== undefined) {
      /** @type {boolean} Whether the tile's top-left sits on `at`. */
      const topLeft = placement.anchor === 'topLeft';
      return {
         x: Math.round(topLeft ? placement.at.x : placement.at.x - size.width / 2),
         y: Math.round(topLeft ? placement.at.y : placement.at.y - size.height / 2),
      };
   }
   if (placement.next === undefined) {
      throw new ScriptError('ARGS_INVALID', 'Pass at or next for each tile.');
   }
   if (neighbour.rotation !== 0) {
      throw new ScriptError('ARGS_INVALID', 'next places only against an unrotated tile.');
   }
   /** @type {Record<string, { x: number, y: number }>} The top-left point for each side of the neighbour. */
   const sides = {
      left: {
         x: neighbour.x - size.width,
         y: neighbour.y,
      },
      right: {
         x: neighbour.x + neighbour.width,
         y: neighbour.y,
      },
      top: {
         x: neighbour.x,
         y: neighbour.y - size.height,
      },
      bottom: {
         x: neighbour.x,
         y: neighbour.y + neighbour.height,
      },
   };
   /** @type {{ x: number, y: number }} The unrounded top-left point. */
   const point = sides[placement.next.side];
   return {
      x: Math.round(point.x),
      y: Math.round(point.y),
   };
}

/**
 * Whether a tile image address names an image of the world's S3 storage: one of its listed buckets on its endpoint,
 * with the bucket in the host name or in the path. These are the two address forms Foundry's S3 storage gives the
 * client (`toClientPath` in `dist/files/s3.mjs`); the endpoint and bucket list reach the client as
 * `game.data.files.s3`, null when the world has no S3 storage (`dist/files/files.mjs`, the client data of the
 * file storages), and the endpoint is unset when Foundry could not reach a bucket. The address is compared as the
 * browser loads it: parsed by the WHATWG URL rules, which resolve `..` and its percent-encoded forms (`%2e%2e`) in
 * the path, so an address whose text starts with a bucket's address but whose path leaves it is not the bucket's.
 * @param {string} src - The image address.
 * @returns {boolean} True when the parsed address has a listed bucket's origin and its path starts with that bucket's
 * path on the endpoint.
 */
function onWorldS3(src) {
   /** @type {{ endpoint?: S3Endpoint, buckets?: string[] | null } | null} The world's S3 storage, if any. */
   const s3 = game.data.files.s3;
   /** @type {S3Endpoint | undefined} The S3 endpoint Foundry found. */
   const endpoint = s3?.endpoint;
   if (endpoint === undefined || !URL.canParse(src)) {
      return false;
   }
   /** @type {URL} The address as the browser reads it, its dot segments resolved. */
   const address = new URL(src);
   return (s3.buckets ?? []).some((bucket) => [
      `${endpoint.protocol}//${bucket}.${endpoint.host}${endpoint.pathname}`,
      `${endpoint.protocol}//${endpoint.host}/${bucket}${endpoint.pathname}`,
   ].some((prefix) => {
      /** @type {URL} The bucket's address in this form. */
      const bucketAddress = new URL(prefix);
      return address.origin === bucketAddress.origin && address.pathname.startsWith(bucketAddress.pathname);
   }));
}

/**
 * Refuse a tile image address that is neither a path in the Foundry data nor an image of the world's S3 storage,
 * before anything loads it. A path names no scheme (it does not parse as a URL on its own, so `http:host/x` is not a
 * path) and has no host of its own: it stays on the placeholder base, so a protocol-relative address (`//host`) and
 * one that browsers read as one (`\\host`) are refused too.
 * @param {string} src - The image address.
 * @returns {void}
 * @throws {ScriptError} ARGS_INVALID for any other address.
 */
function checkImageSource(src) {
   /** @type {boolean} Whether the address names a scheme, which makes it parse with no base. */
   const hasScheme = URL.canParse(src);
   /** @type {URL | null} A scheme-less address resolved against the placeholder base, else null. */
   const resolved = !hasScheme && URL.canParse(src, PATH_BASE) ? new URL(src, PATH_BASE) : null;
   if (resolved?.origin === new URL(PATH_BASE).origin || onWorldS3(src)) {
      return;
   }
   throw new ScriptError(
      'ARGS_INVALID',
      `The tile image must be a file in the Foundry data or the world's S3 storage, not ${src}.`,
   );
}

/**
 * Read an image's natural size with a plain image load, which needs no canvas. A HEAD request first tells a missing
 * file from one that does not decode.
 * @param {string} src - The image path.
 * @param {NaturalSizeDeps} [deps] - The browser `fetch` and `Image`; the globals unless a caller passes its own.
 * @returns {Promise<TileSize>} The natural width and height in pixels.
 * @throws {ScriptError} FILE_NOT_FOUND when the HEAD request fails or is not ok; IMAGE_UNREADABLE when the image
 * fails to load.
 */
export async function naturalSize(src, deps = {
   fetch: globalThis.fetch,
   Image: globalThis.Image,
}) {
   // Called unbound: the browser's fetch throws when it is called as a method of another object.
   /** @type {typeof globalThis.fetch} The fetch function. */
   const fetchFile = deps.fetch;
   /** @type {{ ok: boolean } | null} The HEAD response, or null when the request failed. */
   const response = await fetchFile(src, { method: 'HEAD' }).catch(() => null);
   if (!response?.ok) {
      throw new ScriptError('FILE_NOT_FOUND', `No image file at ${src}.`);
   }
   /** @type {HTMLImageElement} The image that reads the size. */
   const image = new deps.Image();
   await new Promise((resolve, reject) => {
      image.addEventListener('load', resolve);
      image.addEventListener('error', () => {
         reject(new ScriptError('IMAGE_UNREADABLE', `The image could not be read: ${src}.`));
      });
      image.src = src;
   });
   return {
      width: image.naturalWidth,
      height: image.naturalHeight,
   };
}

/**
 * Build the elevation and occlusion of a tile's layer. A ground tile sits at the level's base with no occlusion. An
 * overhead tile sits at the level's top, as Foundry's tile palette sets an overhead tile
 * (`client/applications/sheets/palette/tile-palette.mjs:93-97`), with one occlusion mode
 * (`common/constants.mjs:1022`, `common/documents/tile.mjs:58-59`).
 * @param {TileArgs} tile - The tile arguments.
 * @param {{ elevation: { base: number, top: number } }} level - The Level document.
 * @returns {{ elevation: number, occlusion: { modes: number[] } }} The tile's elevation and occlusion data.
 * @throws {ScriptError} ARGS_INVALID for an overhead tile on a level whose top is not finite.
 */
function layerData(tile, level) {
   if ((tile.layer ?? 'ground') === 'ground') {
      return {
         elevation: level.elevation.base,
         occlusion: { modes: [] },
      };
   }
   if (!Number.isFinite(level.elevation.top)) {
      throw new ScriptError('ARGS_INVALID', 'An overhead tile needs a level with a finite top elevation.');
   }
   /** @type {string} The occlusion mode asked for. */
   const occlusion = tile.occlusion ?? 'fade';
   return {
      elevation: level.elevation.top,
      occlusion: { modes: occlusion === 'none' ? [] : [CONST.OCCLUSION_MODES[OCCLUSION_KEYS[occlusion]]] },
   };
}

/**
 * Place tiles from images in the Foundry data or the world's S3 storage on a scene level. Every tile is checked, its
 * image read and the data of the whole call judged by the write guard's create path before any write; then every tile
 * is created in one `createEmbeddedDocuments` call, each tile under its own new id, and the result lists them in
 * argument order. `next` names a tile, by view number or id, that is on the level before the call. The call's approval
 * is checked right before the create, so a cancelled call writes nothing. The created tiles' uuids go into the result's
 * written-uuids list (`WRITTEN_UUIDS_KEY`), which only the write log reads; the sidecar removes it before the agent
 * sees the result.
 * @param {object} params - What to place.
 * @param {string} params.scene - The world scene id.
 * @param {string} [params.level] - The level id; the scene's initial level by default.
 * @param {TileArgs[]} params.tiles - The tiles to place.
 * @param {import('~/bridge/approvals/callApproval.js').CallApproval} [params.approval] - The call's approval, checked
 * for a cancel before the write.
 * @returns {Promise<{ tiles: Array<{ id: string, label: string }>, writtenUuids: string[] }>} The created tiles' ids
 * and view numbers, in argument order, and their uuids under `WRITTEN_UUIDS_KEY`.
 * @throws {ScriptError} SCENE_NOT_FOUND, LEVEL_NOT_FOUND, ARGS_INVALID, FILE_NOT_FOUND, IMAGE_UNREADABLE,
 * GATE_DENIED, WRITE_NOT_APPLIED when Foundry creates fewer tiles than asked, or APPROVAL_DENIED when the call is
 * cancelled.
 */
export async function placeTiles({ scene, level, tiles, approval }) {
   /** @type {import('~/bridge/view/target.js').ViewTarget} The scene and level the tiles go on. */
   const target = resolveTarget({
      scene,
      level,
   });
   /** @type {{ label: string, id: string }[]} The tiles on the level before the call, in view number order. */
   const before = viewNumbers(target.scene.id, target.level.id, 'tiles');
   // Every address is checked before the first image is read, so a call with an outside address loads nothing.
   for (const tile of tiles) {
      checkImageSource(tile.src);
   }
   /** @type {Record<string, unknown>[]} The data of each tile, in argument order. */
   const data = [];
   for (const tile of tiles) {
      /** @type {NeighbourTile | undefined} The tile the new one goes against. */
      let neighbour;
      if (tile.next !== undefined && tile.at === undefined) {
         /** @type {{ label: string, id: string } | undefined} The named tile on the level. */
         const named = before.find((entry) => entry.label === tile.next.tile || entry.id === tile.next.tile);
         if (named === undefined) {
            throw new ScriptError('ARGS_INVALID', `No tile ${tile.next.tile} on the level.`);
         }
         neighbour = target.scene.tiles.get(named.id);
      }
      // The placement is checked before the image is read, so a bad call loads nothing.
      tilePosition(tile, {
         width: 0,
         height: 0,
      }, neighbour);
      tileSize({
         width: 1,
         height: 1,
      }, tile, target.gridSize);
      /** @type {{ elevation: number, occlusion: { modes: number[] } }} The layer's elevation and occlusion. */
      const layer = layerData(tile, target.level);
      /** @type {TileSize} The tile size in scene pixels. */
      const size = tileSize(await naturalSize(tile.src), tile, target.gridSize);
      /** @type {{ x: number, y: number }} The tile's top-left point. */
      const position = tilePosition(tile, size, neighbour);
      data.push({
         texture: { src: tile.src },
         width: size.width,
         height: size.height,
         x: position.x,
         y: position.y,
         rotation: tile.rotation ?? 0,
         hidden: tile.hidden ?? false,
         elevation: layer.elevation,
         occlusion: layer.occlusion,
         levels: [target.level.id],
         // Foundry answers a create in the order its new ids resolve, not the request's, so each tile is sent with its
         // own id under keepId and matched by it (see runCreate in writes.js).
         _id: foundry.utils.randomID(),
      });
   }
   guardWrite({
      documentName: 'Tile',
      action: 'create',
      values: data,
   });
   approval?.stopIfCancelled();
   /** @type {{ id: string, uuid: string }[]} The created tiles, in the order Foundry answered. */
   const created = await target.scene.createEmbeddedDocuments('Tile', data, { keepId: true });
   // Recorded before the count is checked, so a create Foundry applied in part still names what it made.
   approval?.recordWritten(created.map((document) => document.uuid));
   if (created.length !== data.length) {
      throw new ScriptError(
         'WRITE_NOT_APPLIED',
         `${created.length} of ${data.length} tiles were created; a hook or the system cancelled the rest.`,
      );
   }
   /** @type {Map<string, { id: string, uuid: string }>} The created tiles by id. */
   const byId = new Map(created.map((document) => [
      document.id,
      document,
   ]));
   /** @type {Map<string, string>} The view number of each tile on the level after the call, by id. */
   const labels = new Map(viewNumbers(target.scene.id, target.level.id, 'tiles').map((entry) => [
      entry.id,
      entry.label,
   ]));
   /** @type {{ id: string, uuid: string }[]} The created tiles, in argument order. */
   const ordered = data.map((tile) => byId.get(tile._id));
   return {
      tiles: ordered.map((document) => ({
         id: document.id,
         label: labels.get(document.id),
      })),
      [WRITTEN_UUIDS_KEY]: ordered.map((document) => document.uuid),
   };
}
