# Open bugs

Every bug here is fixed before the next milestone starts, or raised with the owner (project rule).

- [Wrong output] `inspect_element` can name a `display: contents` ancestor as the clipping box: `clippingAncestor` in
  `src/bridge/inspect/elements.js` treats it as a possible containing block or clipper, but it has no box, so an
  element under one that sets `overflow` is reported `hidden: 'outside parent'` while it shows.
- [Wrong output] `inspect_element` misses some containing blocks of a fixed or absolute element: `establishesBlock` in
  `src/bridge/inspect/elements.js` reads `will-change` for `transform`, `perspective` and `filter` only (not
  `translate`, `rotate`, `scale`, `contain`, `backdrop-filter`) and does not read `container-type`, so an
  element the browser clips can lack its `outside parent` reason.
