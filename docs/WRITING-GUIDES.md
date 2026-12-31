# Writing the public guides

The guides in this folder are published on [rpgreactor.org/docs](https://rpgreactor.org/docs), built from GitHub `main`. Their readers are game developers who are new to RPG Reactor: people who know RPG Maker MV or MZ, or JavaScript, and want to get something working. Write for them, not for the people building the engine.

The published pages are listed at the end. STATUS, HANDOFF, OPEN-ITEMS, the audits, the changelogs and everything under `archive/` are for maintainers and follow their own rules.

## What a guide is

A guide says what a feature does, how to use it, and where its data lives. It describes the current version only.

It is not:

- **A history.** "Preview 52 adds…", "since runtime 20261110.4", "was fixed in 0.99.6", "the owner reported…". The changelogs hold history.
- **A status report.** "Not yet seen in the game", "under owner review", "checked in Node only", test counts, measurements taken to prove a fix. Those belong in STATUS and OPEN-ITEMS.
- **A design notebook.** Rejected alternatives, build phases and reasons for a past decision. Keep a short "Planned" section only where readers need to know a feature is coming.

A limit the reader will hit is useful: say it once, plainly, under **Limits**.

## Shape of a page

1. One or two sentences after the title: what the feature is and what the page covers.
2. The quickest way to use it, as numbered steps, when there is one.
3. Then the details, one heading per task or concept, most common first.
4. Reference material last: data formats, every field, note tags, plugin commands. Tables suit these.
5. **Limits**, when there are any.

Headings name what the reader wants to do or know: "Placing a door", "Door settings", not "Doors (runtime 20261107.3)".

## Sentences

- Short sentences. One idea each. Lead with what matters most.
- Address the reader as "you" and use the imperative for steps: "Open **Database › Vehicles** and click **New**."
- Use the standard words developers know: texture, mesh, shader, sprite sheet, collision, frame rate, plugin parameter. Define an RPG Reactor term the first time it appears.
- Bold the names of menus, buttons and fields exactly as the editor shows them, with `›` between levels: **Database › System 2 › Physics**.
- Code, file names, JSON keys and function names go in backticks.
- One example is worth a paragraph of description. Prefer a short, complete example.
- No filler ("simply", "note that", "it is important to"), no marketing words, and no list of everything a feature does not do.

## Keep in mind

- **Accuracy over polish.** Do not add a fact you have not found in the existing text or confirmed in the code. When the old text is unclear, read the code (`editor/src`, `runtime/`) before you rewrite it.
- **Links.** Link to other guides with relative paths (`[Battle modes](BATTLE-MODES.md#choosing-the-mode)`). Other files link to some headings: keep those headings, or update every link to them.
- **Generated pages.** `PLUGIN-API.md` is written by `editor/build-scripts/plugin-api-reference.cjs`: change the script, not the page, then run it. The types in `editor/types/reactor.d.ts` are written the same way, by `editor/build-scripts/plugin-types.cjs`: run it after a change to the runtime.
- **Tests read some pages.** `doors.test.cjs` (AUTHORING), `editor-plugins.test.cjs` (PLUGIN-DEVELOPMENT) and `runtime-events.test.cjs` (RUNTIME-EVENTS, one `### \`event\`` heading per event) check for exact text. `docs.test.cjs` checks that links point to real files.

## The published pages

| Site section | Files |
| --- | --- |
| Getting Started | IMPORTING-LEGACY-PROJECTS (the Introduction, Installing and Project Structure pages are written on the site itself) |
| Plugin Development | PLUGIN-FIRST-PLUGIN, PLUGIN-PARAMETERS-AND-COMMANDS, PLUGIN-GLOBALS, PLUGIN-DEVELOPMENT, PLUGIN-API (generated), RUNTIME-EVENTS, REACTOR-FEATURES, STEAM-FOR-GAMES, DESIGN-PLUGIN-API |
| World Building | AUTHORING, DESIGN-3D-WORLDS, MEDIA-SURFACES, DESIGN-2D-STRUCTURES, EFFEKSEER-IN-SCENE, HDR-EFFECT-OVERLAY, AUDIO-LOOP-POINTS, RESOURCE-POOLS |
| Characters & Models | CHARACTER-BUILDER, PROP-BUILDER, RIGGING-MODELS, 3D-FACE-AND-SPEECH, VOICEOVER-STUDIO, MUSIC-GENERATOR, ICON-GENERATOR |
| Battle Systems | BATTLE-MODES, BATTLE-PRESENTATION, DESIGN-BATTLE-MODES |
| Interfaces & Online | DESIGN-USER-INTERFACES, DESIGN-ONLINE |
