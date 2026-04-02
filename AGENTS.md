# WebP Animator Agent Notes

## Project Summary

This project is a small browser-based editor for building animated WebP files from still images.
It is a plain Vite app with one main runtime file:

- `src/main.js`: application state, timeline logic, inspector logic, preview rendering, and WebP export
- `index.html`: UI structure
- `src/style.css`: layout and visual styling

There is no framework layer. Most behavior changes happen in `src/main.js`.

## Core Mental Model

- `state.assets` stores imported images
- `state.clips` stores timeline clips
- each clip references an asset by `assetId`
- the stage preview shows the active clip at `state.currentTime`
- the timeline is single-track and ordered by time
- export renders timeline segments into PNG frames and then encodes animated WebP through `ffmpeg.wasm`

## Important Current UX Rules

These behaviors are intentional and should be preserved unless explicitly changed:

- The inspector is on the left side of the workspace, on the same level as the timeline.
- Clicking a clip in the timeline must populate the inspector with clip timing and transform values.
- Inspector timing fields must stay in sync with timeline edits.
- Editing `Start`, `End`, or `Duration` in the inspector must update the selected clip immediately.
- Dragging or resizing a clip on the timeline must update inspector values immediately.
- `Start`, `End`, and `Duration` inputs are stacked vertically because users need enough width to read full numeric values.

## Timeline Behavior

- Moving a clip keeps its duration and resolves overlap by finding the nearest legal slot.
- Resizing the left edge is constrained by the previous clip and minimum clip duration.
- Resizing the right edge can push following clips to the right.
- Editing `End` or `Duration` in the inspector can also push following clips to the right.
- Following clips should only start moving once the edited clip actually reaches the next clip.
  Example:
  if a clip was shortened and a gap exists, growing it again should first consume the gap.
  Only after touching the next clip should the clips on the right begin shifting.
- Shrinking a clip should not automatically pull clips back to the left.

## Inspector Behavior

The inspector currently contains:

- current time
- selected clip label
- `Start`
- `End`
- `Duration`
- transform controls for `X`, `Y`, `Scale`, `Rotation`, and `Opacity`

When no clip is selected, inspector controls should be disabled and cleared appropriately.

## Export Behavior

- Animated WebP export must use `libwebp_anim`, not plain `libwebp`.
- Transparent frames must not visually accumulate previous frames in normal sequential clip playback.
- Export logic currently lives in `exportWebP()` in `src/main.js`.

## Editing Guidance

- Prefer the smallest defensible patch.
- Keep timeline rules consistent between inspector edits and direct timeline drag/resize behavior.
- If you change clip timing behavior, inspect both:
  - `applySelectedClipTimingFromInputs()`
  - `onTimelinePointerMove()`
- If you change layout, check both `index.html` and matching sections in `src/style.css`.

## Validation

Use the most targeted validation available:

- `node --check src/main.js` for quick syntax validation
- `npm run build` if the local environment supports it

If build fails because of local dependency issues, report that explicitly instead of claiming full validation.
