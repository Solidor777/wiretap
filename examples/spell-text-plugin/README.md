# Wiretap example plugin: spell tools

Module `wiretap-example-spells` registers three tools and a guide skill with Wiretap through the `wiretap.registerTools`
hook (see `index.js`):

- `create_spell` (`spellTool.js`) creates a spell Item from parsed spell text.
- `spell_card` (`spellCardTool.js`) draws a spell Item as a card and returns it as an image.
- `spell_area` (`areaTool.js`) draws a spell's area on Wiretap's scene view.

## Returning an image

A tool that declares `requires: 'dom'` can draw with `ctx.dom.document` and return the picture with
`ctx.shape.images(result, images)`:

```js
return ctx.shape.images({ uuid, name }, [
   { data: canvas.toDataURL('image/png').slice('data:image/png;base64,'.length), mimeType: 'image/png' },
]);
```

The agent receives the text result and the image together. The rules:

- PNG only: `mimeType` is `image/png`, and `data` is plain base64 text (no `data:` prefix).
- Send one image. Wiretap warns about a result with more than one.
- Keep the longest side at 1,280 pixels or less. Wiretap warns about a larger image. `spell_card` is 512 by 256.
- An image's `data` over 1,000,000 characters logs a warning. The whole result with its images must stay under 900,000
  bytes when serialized, below the 1,000,000-byte Socket.IO message bound; a result over that fails with
  `RESULT_TOO_LARGE` before it is sent.

## Drawing on the scene view

Wiretap draws scene views itself (the `view_scene` tool): the level background, the tiles, numbered walls, tokens,
tiles and lights, and a coordinate lattice. A tool that declares `requires: 'dom'` can ask for a view with
`ctx.core.viewScene(args, { draw })` and add its own layer through `draw(context2d, transform)`:

```js
return ctx.core.viewScene({ scene, region: [x - half, y - half, 2 * half, 2 * half] }, {
   draw(context2d, transform) {
      const [cx, cy] = transform.toImage(x, y);
      const [ex] = transform.toImage(x + radius, y);
      context2d.beginPath();
      context2d.arc(cx, cy, ex - cx, 0, 2 * Math.PI);
      context2d.stroke();
   },
});
```

The contract:

- `args` are the `view_scene` arguments: `scene`, `level`, `area` or `region` (`[x, y, w, h]` in scene
  pixels), `overlays` and `tiles`.
- `draw` runs once per render, above the overlays and below the lattice, clipped to the map area. It may be async.
- `context2d` is the view's 2D canvas context. `transform.toImage(x, y)` maps a scene point to image pixels,
  `transform.region` is the region shown as `[x, y, w, h]` and `transform.scale` is image pixels per scene
  pixel.
- Wiretap may render a view more than once, each time smaller, to keep the image within its size bound, so `draw`
  draws from its arguments and the transform only.
- The call resolves to the view's text and PNG; return it as the tool's result. `spell_area` does this.
