# Media surfaces

A media surface shows an image or a video on a map, on a 3D model, or on the screen. This page covers placing surfaces on maps and models, shaping them, and the names and data that plugins and older projects use.

## Surfaces on a map

The **Media Surfaces** toolbar tool manages the surfaces a map owns. Its panel shows each surface as a card with a thumbnail (a still frame for a video), its file name, ID, media type and position.

- Click the thumbnail or the file name to edit the surface.
- **Duplicate** and **Delete** sit below each card.
- **Undo** and **Redo** stay at the foot of the panel while the list scrolls.

Events can show, change and remove surfaces with the **Show Media Surface**, **Transform Media Surface** and **Stop Media Surface** commands.

## Shaping a surface

- **Drag a corner** to reshape the surface. Only that corner moves.
- **Shift-drag a corner** to scale the whole surface around the opposite corner, keeping its proportions. You can press or release Shift during the drag.
- **Move arrows** and **rotation rings** change the surface's position and turn.

In the 3D panel, **Keep Proportions** links width and height, and the scale controls. It is separate from the Shift shortcut.

- New media takes the image's or video's own aspect ratio, keeping the surface's longest side at its current size.
- A saved surface keeps the size it was given.
- To refit a surface to its media's ratio, turn **Keep Proportions** off and on again. Leave it off to set width and height independently.

In 3D, a reshaped surface is saved with its four corners and drawn that way on the map and in Battle Room media, scanlines included. A surface whose corners were never moved stays a rectangle.

## Surfaces on a model

A model's media surfaces are effects, placed on the model once in **Database › 3D Models**. Each variant then chooses which effects it wears, and what a media surface shows.

Select an effect's row under **Effects** to open its card at the preview's upper right. It has four tabs:

- **Effect**: type, media, what it follows, when it plays, and sound.
- **Offset**: drag an arrow, or drag the surface across the model.
- **Rotate**: drag a ring.
- **Scale**: drag an edge for width or height, or a corner for both.

**Follows: The part it sits on** is ticked for a new effect: the surface moves with the part under it when that part is animated, such as a screen on a swinging arm, and moving the surface to another part makes it follow that one. Untick it to keep the surface with the model as a whole. A new effect starts where the middle of the view meets the model.

Changes are saved as they are made. Ctrl+Z and Ctrl+Y, or the buttons over the page's activity log, undo and redo them, and the Database's **Cancel** puts every model back as it was when the Database opened.

On an effect's card, **Shown in** is either all variants or the ones you choose. On a variant's card (**Database › 3D Models › Variants**), the **Effects** tab lists every effect:

- tick an effect to show it in this variant;
- pick the picture or movie this variant shows on a media surface, or turn it off;
- press **Place** to move the effect on the model while the variant is worn;
- press **+** to add a media surface that only this variant wears.

In `model.json`, an effect's `variants` lists the variants that wear it (`""` is the model's own look). With no list, every variant wears it. A media surface shows by itself only when its **Play when** is not **On demand**.

## For plugins and older projects

### Names in code

Use the media names in new code. The older video names still work: each is an alias for the same constructor, API or instance, not a second system.

| Purpose | Name | Older alias |
| --- | --- | --- |
| Runtime module | `runtime/reactor_media_surfaces.js` | none |
| Runtime API | `RPGReactorMediaSurfaces` | `RPGReactorVideoSurfaces` |
| Runtime classes on that API | `MediaSurfaceOwner`, `MediaSurfaceManager` | `VideoSurfaceOwner`, `VideoSurfaceManager` |
| Editor surface editor | `MediaSurfaceEditor` (`editor/src/event/commands/MediaSurfaceEditor.js`) | `VideoSurfaceEditor` |
| Editor map and screen previews | `MediaSurfacePreviewManager` (`editor/src/MediaSurfacePreviewManager.js`) | `VideoSurfacePreviewManager` |
| Preview instance on the editor | `mediaSurfacePreviewManager` | `videoSurfacePreviewManager` |

The older editor module paths are small wrappers that forward to the new files, and the new scripts also define the old browser globals. The map toolbar's editor-side `MediaSurfaceManager` is a different object from the runtime's `MediaSurfaceManager`.

### Saved data

Saved data keeps its original names, so existing projects and save files need no migration:

- Plugin command IDs under `RPGReactor` stay `ShowVideoSurface`, `TransformVideoSurface` and `StopVideoSurface`. Only the labels shown in the editor changed. Existing commands and partial transforms keep their shape.
- The save key is `_reactorVideoSurfaces`. Interpreter wait modes, preview preference keys and events, and DOM hooks also keep their names.
- A surface's `movie` field can hold an image path as well as a video path.
- Objects that only ever play video are still named `video`: they are HTML video elements, not surface owners.

### The `worldCorners` field

`worldCorners` (optional) stores a surface's reshaped 3D outline as four normalized local points, in the order top-left, top-right, bottom-right, bottom-left.

- Without it, the surface is a rectangle. A 2D surface's `corners` are not read as 3D corners.
- A partial transform that leaves it out keeps it; setting it to `null` resets the surface to a rectangle.
- The runtime checks that the four points are valid, and keeps its own copy of them when it applies a transform.
