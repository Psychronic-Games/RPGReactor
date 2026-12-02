# Waiting on the owner

The one list of questions only the owner can answer. Each item has a recommendation. Remove an item once it is answered; record the work in the changelog.

Answer by number: "A: go", "B: all recommended except B4 and B13", "C2 done".

## A. Defects: fixed as described unless the owner objects

None open.

## B. Decisions (recommendation in bold)

1. Pull request 109 (Go to Tile, random mode, cut, major grid lines, undo steps) turns **Shift + right-drag** on the map from a pan into a cut: the area is removed (undo brings it back), and a Shift + right-click without a drag removes one cell. Anyone who pans that way will erase tiles. **Recommended: merge it with the cut on another gesture (Ctrl + right-drag, or Ctrl+X after a right-drag pick), so Shift + right-drag keeps panning.** Or merge it as it is, or wait.

## C. Only the owner can do these

The owner reviews North Haven, playtests battles and tries weaker hardware on their own schedule; these are listed only when a specific question needs an answer.

1. Look at the weak-GPU picture on the UHD 630: edges, beams, and the `"cas"` against the `"crisp"` upscale (later).
2. Look at the Preview 62 vehicles and props (`scratchpad/prop-audit-wasteland-20261030/comparison.html`) for visual acceptance (later). This replaces the Preview 47 vehicle review, whose gallery is gone.
3. By hand, in third person on a 3D map: ride a vehicle and press Escape once. It should get off, not open the menu (fixed at runtime 20261024.3, checked in Node only).
4. Share the recipe or preset behind the pointy under-chin shadows. The default recipe does not reproduce them.
5. Steamworks › system requirements and the localization upload: macOS **13** Ventura is the minimum since NW.js 0.120 (the store kit says so; Steamworks showed 12 on 2026-11-29).
6. Steamworks › Store page › Basic Info › Supported Features: tick **Steam Cloud** once a build with the editor's cloud settings (0.99.8) is on the default branch. The build in review since 11-22 predates it.
