# Translation audit, 2026-11-24

What in RPG Reactor still shows English when the editor (or a game) is in another of the 18 languages. Done on the Windows laptop at `959f65b7`.

**Fixed the same day** (editor changelog 0.99.8, "Translation audit and fixes"): A, B and C, and D through a translation layer for the game, `runtime/reactor_text.js`, chosen by Database › Terms › Game Language. Fixing them found more than this report lists: the map battles' stock words (about 100), the battle and victory interfaces' labels, the options RPG Reactor adds, the quest log, the import log (59 lines), and the creator's 320 Forge labels. Two text-code help lines in the table had a typing slip that kept them English everywhere.

## How it was checked

- **The catalogs.** The editor's tables were loaded the way `tests/i18n.test.cjs` loads them. Every phrase the code hands to a translation call (`tText`, `tt`, `_t` and the rest, 5,455 phrases found by `tests/helpers/i18n-source-audit.cjs`) was looked up in all 17 languages. The test itself looks only at Japanese.
- **The source.** A small JavaScript tokenizer read every file in `editor/src`, `runtime`, `editor/build-scripts` and the Demo's editor plugin. It knows which call each string sits inside. It reported text written to the screen without a translation call:
  - `textContent`, `title` and `placeholder` set from a literal
  - HTML in template strings
  - `RRDialog` alerts and confirms
  - canvas `fillText`
  - build log calls
  - in-game `addCommand` and `drawText`
  - option lists' `label:` and `description:` entries

  It also reported text that is passed to a translation call but missing from the table. Each finding was looked up in the table, and the uncertain ones were read in place. The scripts are in the session's scratchpad and are not kept.
- **The online server.** `admin.php` and the `lang-*.json` files beside it, and the messages `api.php` sends to players.

Not checked: text drawn from data the editor reads at run time (a list's names coming from a file), except where a list was found in the source. See [What a static check can't see](#what-a-static-check-cant-see).

## Summary

| Where | What shows English | Size |
|---|---|---|
| Editor, routed text | Every routed phrase has an entry in all 17 languages | 0 missing |
| Editor, text never routed or missing from the table | English in every language | about 45 places, listed below |
| Editor, the motion picker (Database › 3D Models) | Motion and group names | 54 names |
| Build and Deploy Editor windows | The log and the progress line | about 170 log lines, 17 progress messages |
| Games: Reactor's own in-game screens | Online sign-in and chat, online battle choices, the in-game character creator | about 45 strings, no way to translate them |
| Games: the online server's replies | Errors shown to players ("This world is full.") | 56 messages |
| Online server admin page | Nothing | 126 phrases, all translated |
| Phrases kept in English on purpose | Mostly loanwords and abbreviations | see below |

## A. Editor text that is English in every language

Each is either written straight to the screen or passed to a translation call without an entry in the table.

**Database**
- `database/DatabaseTroopEditor.js:229-231`: the three notes on the troop's battle mode ("This troop is fought in the map's battle mode…", "…always fought on the map in this mode…", "…always fought on the Classic battle screen.").
- `database/DatabaseOnlineEditor.js:68`: "To share an event's self switches, so a chest opens once for everybody, add … to its note."
- `database/DatabaseUserInterfaceEditor.js:2413`: "One row per line: id|value|text. Add |disabled to disable a row."
- `database/DatabaseActionSequenceEditor.js:1104`: "Loading preview…" drawn on the preview canvas.
- `database/Database3DEditor.js:3728`: the clip rule's motion list (`<option>` with the motion's name, no translation call).
- "Could not write data to the clipboard." in `database/DatabaseCommonEventEditor.js:1385`, `database/DatabaseTroopEditor.js:2495` and `event/EventCommandList.js:4972`.

**Event commands**
- `event/commands/SetMovementRouteEditor.js:1504-1507`: "Turn 90° R", "Turn 90° L", "Turn 180°", "Turn 90° R/L".
- `event/commands/EnemyEquipmentCommandEditor.js:166`: "Does not fit this slot".
- `event/commands/MediaSurfaceEditor.js`:
  - 1017: "No videos in the movies folder or images in img/pictures."
  - 1309: "3D World Authoring" and "2D Runtime Coordinates"
  - 1870: the drag help ("Drag the media surface on the map to move it…")
- `event/commands/PluginCommandEditor.js:432`: the placeholder "PluginName arg1 arg2 ...".

**Text codes help** (`utils/TextCodes.js:132`, `utils/TextCodeMenu.js:59`): "Adds a line break. Requires word wrap. The spaced form … does not work."

**Interface designer stock layouts** (`utils/StockInterfaces.js:176-522`): the element names a stock layout gives its parts: "Game title", "Name and nickname", "Experience data", "State description", "Slot name", "Playtime", "Date", "Party characters", "Slot description", "Sell description". Also the buttons "Previous actor" and "Next actor".

**Forge**
- `forge/AnimationGenerator/AnimationGenerator.js:237`, `:816`: "Output is saved to img/animations/", "→ img/animations/ name .png".
- `forge/SoundEffectGenerator/SoundEffectGenerator.js:1196`: "Play to preview, Save to bake to audio/se/".
- `forge/Character3D/CharacterGroups.js:457-458`: "Outfits", "Clothing pieces".
- `forge/Character3D/CharacterSpriteSheet.js:581`, `:1395`: "Pixel art, drawn"; the backdrop choices "Grass" and "Dark".
- `forge/EffekseerGenerator/recipes/Interface.js:1740`, `:1742`: "Planet".

**Import and errors**
- `LegacyImportDialog.js:561`: "Import complete. Review the import report."
- `legacy/LegacyMedia.js:137`, `:268`, `:336`: "FFmpeg is not available (…)".
- `utils/FsAtomic.js:40`: the note added to a failed save ("the file stayed locked by another program for … ms — a file sync client, antivirus scanner or …").
- `ProjectManager.js:1403`: "File system not available".
- `forge/ProjectTools/ProjectTools.js:400-426`: "Bad path", "Not found", "File not allowed", "No data supplied".

**Smaller**
- `ResourceManager.js:1405`: the font preview's sample "The quick brown fox jumps over the lazy dog." A pangram in the editor's language would show the font's own letters (Japanese, Thai and Arabic fonts show nothing useful with English).
- The Demo's example editor plugin `RR_MapStats.js`: 4 strings. It is the example plugin authors copy, so it could show `I18n.tText`.

Left as they are, by judgment: key names (Enter, Esc, Ctrl+Z), "BPM", "Hz", format names ("OGG (Opus)"), the words painted on props and effects ("CARGO 4417", "ORBITAL SCAN"), the Steam achievement list (Steam shows achievements itself; see [F](#f-outside-the-editor)), PIXI and Three.js object labels (never shown).

## B. Names that come from a list: the motion picker

`runtime/reactor_3d_motions.js` names the shared motion library: the groups Move, Fight, Rest, Exercises, and 50 motions ("Climbing a ladder", "Jumping jacks", "Pistol aim"…). Database › 3D Models shows them in its motion picker through `_t(pose.label)` (`Database3DEditor.js:9891-9937`), but none of them is in the table, so all are English. The clip rule's list at `:3728` doesn't call `_t` at all.

The same can happen wherever a list's names are translated through a variable (`_t(item.label)`). The check found no other list in the source with names missing from the table.

## C. The Build and Deploy Editor windows

`build-scripts/build-worker.js` (95) and `build-scripts/dist-editor-worker.js` (76) send their log lines (`logInfo`, `logGood`, `logWarn`) and progress messages (`progress(…, '…')`, 17) as English text. `BuildManager.js:955` and `DistEditorManager.js:580` show them as they come. Only the lines the window writes itself ("Build complete!", "Output directory:") are translated.

## D. Games: Reactor's own in-game text

The game runtime has no translation layer. A game's words come from its database (Terms), and the runtime's own screens have no way to change them. Some already can be changed: Yes/No on the quit window and "Normal" come from `$dataSystem.rrYes`, `rrNo` and `rrNormalStatus`, and the victory screen's words come from a node's `victoryLabels`.

These can't, so a game made in Japanese shows them in English:

- **Online sign-in** (`reactor_online_ui.js:396-498`):
  - the buttons: "Create an account", "I have an account", "Play as a guest", "Sign in", "Create account", "Start over", "Sign out", "Back"
  - the fields: "Name", "Password", "Choose a name", "Password again"
  - the messages: "Signing in…", "Creating your account…"
- **Chat tags** (`reactor_online_ui.js:948`): "[Party]", "[Server]", "[Server, to you]".
- **The online party list** (`reactor_online_party.js:202`): "Party" and " (away)".
- **Online battle choices** (`reactor_online_battle.js:329-335`): "Join", "Fight", "Retreat", "Fight for myself", "Join the enemies", "Watch".
- **The in-game character creator** (`reactor_character_creator.js`):
  - status messages: "Choose your character", "Loading the character builder…", "Building…", "Finishing your character…", "Sending your character…", and the failures
  - buttons and the colour controls: "Name", "Done", "Choose", "Hue", "Strength", "Brightness"
- **The online server's replies** (`build-scripts/online-server/api.php`): 56 messages the game shows as they come ("Sign in to play.", "This world is full.", "You have been banned from this world."…). The server's own `lang-*.json` files translate only the admin page.
- **From RPG Maker MZ itself:** "Miss" (`reactor_sprites.js:4373`) and "Retry" (`reactor_core.js:985`) are hard-coded in MZ too.

## E. Phrases kept in English in some languages

Of the 5,455 routed phrases, between 20 (Traditional Chinese) and 182 (French) are the same as the English. Almost all are deliberate:
- abbreviations (HP, BGM, ATK)
- product and platform names (Steam, Effekseer, Windows (x64))
- words the language uses as they are ("Normal", "Zoom", "Portal", "Tileset" in Spanish, German, French and Portuguese)

The few worth a second look: "Rig" and "Sprite" kept in 10 languages; "Debuff" and "Buff"; "Atan2" in Chinese, Russian and Arabic (a function name, fine); "KS Pluck"; "Animation:", "Fade:", "Page Up", "Keyboard Extended", "Play SE" in one or two languages each.

## F. Outside the editor

- **Steam achievements:** Steam shows the names and descriptions itself, in the player's language, from Steamworks › Stats & Achievements. This audit didn't check whether the 17 have translations there.
- **The online server admin page:** complete (126 phrases, every language file has all of them).

## Translation quality

The broad catalog (`I18nDeepTranslations.js`, "the offline baseline") was translated without context. An example: "Call Sequence" (the action sequence step that runs another sequence) is a telephone call in Thai (ลำดับการโทร), Vietnamese (Trình tự cuộc gọi), Arabic (تسلسل المكالمة) and Polish (Sekwencja połączeń). The reviewed catalog overrides it where a phrase was reviewed. This audit didn't check quality phrase by phrase.

## What a static check can't see

- Names that come from files or data at run time and are passed through `_t(variable)`.
- Sentences assembled from pieces in ways the tokenizer doesn't follow.

A live check would catch both. With a flag on, `I18n.tText` could record every phrase it can't find for the current language, and a walk of the visible page could record Latin-script words. Then the editor is switched to Japanese and each screen is opened in turn.

## Fixing it

- **A, B and C:** mostly routing (`tt(...)` around the text, `_t` in the motion list) and new table entries in 17 languages for about 45 editor phrases, 54 motion names, and the build log. The build worker runs outside the page, so its lines would need to go up as phrases (with values) and be translated in `BuildManager`.
- **D needs a decision:** how a game picks the language of Reactor's own screens. Two ways:
  1. Built-in translations in the 18 languages, chosen by the game's locale (`$dataSystem.locale`).
  2. Entries in Database › Terms the maker fills in, as MZ does for its own words.

  Both could apply, Terms winning over the built-in text. The server's player messages would follow: sent as codes the game turns into text, or translated by the server from a language the game sends.
