# Wiretap example plugin: spell tools

Module `wiretap-example-spells` registers two tools and a guide skill with Wiretap through the `wiretap.registerTools`
hook (see `index.js`):

- `create_spell` (`spellTool.js`) creates a spell Item from parsed spell text.
- `spell_card` (`spellCardTool.js`) draws a spell Item as a card and returns it as an image.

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
- Each image's `data` is at most 1,000,000 characters, and the whole result with its images must stay under 900,000
  bytes when serialized, below the 1,000,000-byte Socket.IO message bound. A result over that fails with
  `IMAGE_LIMIT` before it is sent.
