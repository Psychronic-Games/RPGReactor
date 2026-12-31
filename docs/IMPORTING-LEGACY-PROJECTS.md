# Importing Older RPG Maker Projects

RPG Maker MV and MZ projects open in RPG Reactor as they are. One that still runs on RPG Maker's runtime is offered RPG Reactor's when it opens, with a zip or folder copy of the whole project made first if you choose. If you keep RPG Maker's runtime, the project still opens and you can edit it, but its playtests and exported games can't use RPG Reactor's own features, such as 3D maps and lighting. You can upgrade later with **Build › Install Reactor Runtime**. Games made with RPG Maker 2000, 2003, XP, VX and VX Ace are imported instead: RPG Reactor converts the data and images into a **new project** set up to behave like the old engine. The original game is never changed.

This page covers running an import, the Import Report, what converts for each engine, and what cannot convert.

## Importing a game

1. Choose **File › Import Project…**.
2. In **Source folder**, choose the game's folder: the one with `RPG_RT.ldb` for 2000/2003, or the one with a `Data` folder or a game archive (`Game.rgssad`, `Game.rgss2a`, `Game.rgss3a`) for XP, VX and VX Ace. **Detected** shows what the folder holds (2000, 2003, XP, VX, VX Ace, MV, MZ or an RPG Reactor project).
3. In **Create in**, choose the parent folder, and enter a **Project name**. **Destination** shows the full path of the new project.
4. Check the other settings:
   - **Text encoding**: leave on **Automatic** unless names and messages come out garbled.
   - **Artwork** (2000/2003): **Dither cleanup** or **Original artwork**. See [Artwork cleanup](#artwork-cleanup).
   - **Language**: a translation the game ships, baked into every text. See [Languages](#languages).
   - **RTP folder** (2000/2003): RPG Maker's standard files. See [The RTP](#the-rtp-20002003).
5. Click **Import**. The dialog shows the stage, a progress bar and the importer's log.
6. When it finishes, click **Import Report** to see what the import did, or **Open project** to open the new project.

A suggested project name picks a free suffix when a copy already exists. Changing **Create in** updates the suggestion; a name you type stays as you typed it.

## The Import Report

Every imported project has an `import-report.json`, and **Tools › Import Report…** shows it. It lists:

- what was converted, approximated or skipped, and the movies;
- files the game names but does not ship, and conversions that failed;
- transfers to maps the game does not have (the importer keeps the transfer as written rather than inventing a destination);
- Ruby in events and damage formulas that could not be translated;
- the game's original scripts, in a read-only viewer (XP, VX and VX Ace).

## Importing again

- To import into the same folder again, confirm the overwrite prompt in the dialog, or pass `--force` on the command line. Files are overwritten in place.
- Close a project before importing into its folder, in this editor or in another one.
- Don't delete the folder first when it is in a synced folder such as Dropbox: the sync client can put the old files back underneath the new import.
- An imported project gets runtime fixes when its runtime is refreshed. Newly converted event commands, resource handling and font files need a fresh import. If you have already edited the earlier import, import into a new destination and keep the old one.

## Command line

From a copy of the RPG Reactor source, the same importer (`editor/src/legacy/LegacyImporter.js`) runs from a shell:

```bash
# What the game holds and what an import would do with it; writes nothing
node editor/build-scripts/import-legacy-project.cjs <source> --report [--json report.json]

# Write a new RPG Reactor project
node editor/build-scripts/import-legacy-project.cjs <source> <destination> [options]
```

`<source>` is the game's folder.

| Option | What it does |
|---|---|
| `--maps 1,2,3` | Writes only these maps, for a quick look |
| `--skip-assets` | Skips copying images and audio, for a quick look |
| `--force` | Imports again into an existing folder, overwriting files in place |
| `--encoding 932` | The code page for text. By default it is the one `RPG_RT.ini` names, or a guess: Shift_JIS for Japanese games, Windows-1252 otherwise. |
| `--language <name>` | Bakes in one of the game's translations (the dialog's **Language** field) |
| `--rtp <folder or file>` | The RTP to use: a folder, an installer or an archive (the dialog's **RTP folder** field) |
| `--download-rtp` | Downloads RPG Maker's official RTP for the game's engine |
| `--font <file or folder>` | Where to find `RM2000.fon` / `RMG2000.fon` |
| `--graphics remaster\|original` | Dither cleanup (`remaster`) or the original artwork |

## The RTP (2000/2003)

A 2000/2003 game that was not built as a full package takes its standard characters, tiles, music and sounds from RPG Maker's RTP (run-time package), which was installed with the engine rather than with the game. The importer copies the files the game uses from an RTP on your computer.

### Finding an RTP

If you choose an RTP in the dialog or with `--rtp`, the importer uses it. Otherwise it looks in these places, and uses the RTP that has the most of the game's files:

- the folders in `RPG2K_RTP_PATH` / `RPG2K3_RTP_PATH` (the variables EasyRPG reads);
- the path the Windows installer recorded in the registry;
- where the installers put it, also under Wine;
- EasyRPG's RTP folders (`~/.local/share/rtp/2000`, `/usr/share/rtp/2000`, and the same for 2003);
- an `RTP` folder inside or beside the game's folder;
- the folders where a download or an unpacked installer goes.

Once you pick a game, the dialog fills in the RTP it found.

### Giving it an RTP

The **RTP folder** field takes a folder or a file. Use **Browse…**, which asks which of the two you are choosing, or drop it on the field. `--rtp` takes the same.

- **A folder:** the RTP itself, or a folder holding it a few levels down, such as an RPG Maker install folder or Don Miguel's `Data/RTP`. Not a game's folder.
- **An installer or archive:** RPG Maker's `.exe`, the 2003 `.zip`, Don Miguel's self-extracting `RTPE.exe`, a `.rar` made with RAR 2.x, or any `.zip` holding the RTP's folders. RAR 3 and RAR 5 archives are refused: unpack them first.

Installers and archives are unpacked, fonts included, into your RTP folder. Nothing is installed or run.

### Downloading the RTP

When no RTP is found, click **Download the RTP** (or use `--download-rtp`). It downloads RPG Maker's official free RTP for the game's engine from rpgmakerweb.com and unpacks it into your RTP folder:

| System | RTP folder |
|---|---|
| Windows | `%APPDATA%\RPG Reactor\RTP\2000` (or `2003`) |
| macOS | `~/Library/Application Support/RPG Reactor/RTP/2000` (or `2003`) |
| Linux | `~/.local/share/rtp/2000` (or `2003`), EasyRPG's own folder |

Don Miguel's RTP is unpacked beside the official one, as `2000-donmiguel`.

Without an RTP, the dialog asks before importing, and the report lists the files as missing.

### Don Miguel's RTP

Older English 2000 games use Don Miguel's translation of the RTP. Its files are the official RTP's under other names (Basis is World, Chara1 is Actor1, …), plus his Addon's own files (Chubby, Crown, Future, ChipSet1-3, Face1-4 and more).

The importer reads the file names the game's database uses, and handles either RTP:

- A Don Miguel game imported with the official RTP gets each file under Don Miguel's name too, and the other way round.
- Files only the Addon has are listed in the dialog and the report when your RTP lacks them. Don Miguel's `RTPE.exe` has them, and his RM2000 fonts.

Japanese and other translated RTPs are used as they are when installed. There is no table of their file names yet.

## The game font (2000/2003)

RPG Maker's installer put `RM2000.fon` and `RMG2000.fon` in the system fonts, so most games don't ship them. The importer looks for them, in order:

1. in the game;
2. in `--font <file or folder>`;
3. in the chosen and installed RTP folders (even when the game includes all its graphics);
4. in the system fonts of Windows, Wine (`~/.wine/drive_c/windows/Fonts`), Linux (`~/.local/share/fonts`, `~/.fonts`, `/usr/share/fonts`) and macOS.

Both font families are converted. Change System Graphics can switch between them during play, and saves keep the choice. A game that sets no font uses Gothic, as the original engine did.

Without the font files, the project's default font stands in, still drawn with hard pixel edges, and the Import Report says so. To get the original typeface, put the `.fon` file with the game or the RTP, or import with `--font`.

## Artwork cleanup

For 2000/2003 games, **Artwork** defaults to **Dither cleanup**. Choose **Original artwork** to keep the converted pixels unchanged (`--graphics original` on the command line).

Dither cleanup finds low-contrast dither patterns in large panoramas, backgrounds and pictures, and replaces them with the in-between colors they stood for.

- It keeps each image's size, transparency and strong outlines, protects transparent edges, and leaves areas it doesn't recognize unchanged.
- Fonts, System graphics, character and face sheets, title art and small pictures keep their original pixels.
- It runs once, during the import. Nothing is filtered while the game plays.
- The original of each processed image is kept in `legacy/original-graphics/img/`, under the same path.
- `import-report.json` records the mode, the algorithm version and how many pixels changed.

It is a careful color cleanup, not a redraw: it cannot add detail the original does not have.

## Languages

**EasyRPG translations.** An EasyRPG game can ship translations in its `Language` folder. Choose one in **Language** (`--language`) and it is baked into every text: messages, choices, plugin texts, names, descriptions and terms. Where the translation has no entry, the original text stays.

A game that switches language while it plays (EasyRPG's `@easyrpg_set_language`) also gets every other language it ships, with the original as `default`, in `data/Languages/<name>.json`. The `RR_Language` plugin (in the Plugin Manager) applies a language when the game calls `this.rrSetLanguage("<name>")`.

**VX Ace CSV files.** A game that keeps its text in `Local/<Language>.csv` files, with keys in its data, offers those languages too. The chosen one is written into the data, and the `RR_KeyedLocalization` plugin fills in the keys the game builds while it runs.

## RPG Maker 2000 and 2003

### What converts

| 2000/2003 | RPG Reactor | Notes |
| --- | --- | --- |
| Chipset (480×256) | Four tileset sheets per chipset at 16 px: A1 (water, three frames), A2 (terrain autotiles), B (lower tiles), C (upper tiles) | The 47 autotile variants map to MZ's 48 shapes, so autotiles stay autotiles and can be repainted in the editor |
| Map lower and upper layers | MZ layers 0 (autotiles), 1 (lower tiles), 2 (upper tiles) | Upper tiles marked "above hero" get MZ's star |
| Passability, counter, terrain bush and damage | Tileset flags | 2003 terrain ids don't fit MZ's eight terrain tags and are not carried over |
| Map tree | `MapInfos.json` with the same ids, parents and order | Areas have no MZ counterpart and are dropped |
| Map music, parallax, encounters, scroll type | Map properties | Inherited music is resolved up the tree |
| Events: position, graphic, direction, movement, move route, trigger, priority, page conditions, commands | Events with pages | Both timer conditions, item conditions that include equipment, and variable comparisons are kept |
| Event commands | MZ commands, one for one where MZ has one | Messages with their face and options, choices with their cancel branch, battles with their handlers, shops with their transaction branch, inns as a message, choice, payment and heal. Control Variables operands MZ lacks (equipment ids, dates, frames) become Script operands. See [Commands with no MZ equivalent](#commands-with-no-mz-equivalent). |
| Actors | Actors, each with its own class (class id = actor id) carrying curves, skills learned and the exact 2003 EXP table | The 2003 classes follow the actors' classes, offset by the actor count, for Change Class |
| Stats | Attack, Defense, Spirit, Agility become Attack, Defense, M.Attack and M.Defense (both from Spirit), Agility; Luck is 50 | State and attribute ranks become state and element rate traits |
| Skills | Skills with formulas that reproduce the 2003 arithmetic: power + atk·phys/20 + spi·mag/40 − def·phys/40 − spi·mag/80, variance in tenths | Skills that target allies heal; a switch skill calls a generated common event; percent MP costs and teleport skills are noted in the report |
| Items | Items, Weapons and Armors, keeping the 2003 item id in whichever table | Medicine recovers and cures, books teach, materials grow, special items use their skill, switch items call a generated common event, common goods are key items |
| Enemies, troops, states | The matching MZ records; troop pages with their conditions and commands | The game's skills 1 and 2 stay its own: an Attack and a Guard skill are added after its last skill (Attack Skill trait on every class and enemy, `rrGuardSkillId`), with a Guard state after its last state. Other basic enemy actions (double attack, observe, charge, self-destruct, escape) become a plain Attack; transform actions are noted. |
| Battle animations | MV-style sheet animations; the sheets are scaled to MZ's 192 px cells and the cells scaled back | Cell tones and screen shake timings have no MZ field |
| Terms and system | Terms; element, skill, weapon, armor and equipment type names; vehicles; battle and title music; system sounds | The battle system is TPB active for 2003 and turn-based for 2000 |
| Terms the author never changed | MZ's stock words | RPG Maker's Japanese defaults read through a Western code page are garbled, so they are not used |
| System graphic | `Window.png`, plus the skins events select: original backgrounds, 8 px frames, cursor, pause arrow and text colors. Change System Graphics keeps its saved choice and its stretch or 32 px tiling. | Parts with no 2000/2003 equivalent stay stock; MZ's background pattern is not drawn over the imported art |
| Game fonts (`RM2000.fon`, `RMG2000.fon`) | TrueType outlines that reproduce the original glyph pixels, the 6 px Latin advance and the font ascent; each family keeps its own metrics (usually 13 px high) | Without the files, the default font stands in with hard pixel edges when Pixelated Rendering is on |
| Text colors and shadow | Each glyph uses its System graphic's color gradient and shadow mask; palette index 0 black stays opaque | Custom CSS text colors still work; with smoothing on, text uses normal canvas rendering |
| Text metrics | `advanced.lineHeight` 16, `windowPadding` 8, `windowMargin` 0, `textOutlineWidth` 1: 2003's 16 px lines, 8 px window borders, no outer margin and a 1 px shadow | An MZ project keeps 36, 12, 4 and 3 |
| Scaling | **Database › System 2 › Pixelated Rendering** is on: the 320×240 frame scales up with nearest-neighbour sampling | With it off, smoothing blurs every pixel |
| Terrain backgrounds | Each map's battleback is the background its most common terrain names | 2003 chose it per tile |
| Picture ids | The game's own ids stay (2003 allowed up to 1000). `advanced.picturesUpperLimit` is set 400 slots past the highest id used (or past 100, if higher), and named sprites take the slots above the game's ids (`advanced.rrNamedSpriteBase`). | |
| Picture effects | Rotation (power/256 of a turn per frame) and the scanline wave (four times the power in pixels, phase advancing 8/256 of a turn per frame), as `$gameScreen.rrPictureEffect(id, mode, power)`. The wave is a WebGL filter. | The wave stays still on a renderer without PIXI's GlProgram |
| Title screen | The title image, or none when the game hides its title screen (`rrSkipTitle` starts a new game at once, as 2003 did for games that draw their own title from events). The menu is the old engines' (`rrLegacyTitle`): New Game, Continue and the game's exit command (`rrTitleShutdown`), in a window as wide as the widest command, centred, with its bottom at 53/60 of the screen. No game title is drawn over the picture. | A title image the game names but does not ship is left blank and noted |
| CharSet (288×256, rows up/right/down/left) | `img/characters`, rows reordered to MZ's down/left/right/up, named with a leading `!` so sprites stand on their tile | A leading `$` is removed, because MZ reads it as a single-character sheet |
| FaceSet, Panorama, Picture (with subfolders), Monster, Battle, Backdrop, Title, GameOver, System | The matching `img` folders, with palette entry 0 made transparent where the old engine did | Show Picture chose per call whether palette entry 0 is transparent. A picture only ever shown opaque is written opaque; one shown both ways gets a second `Name (opaque).png` that those calls use. |
| Images in PNG, uncompressed BMP and XYZ | Decoded before conversion | Doubled extensions (`Name.png.png`) are fixed |
| Music and Sound | `audio/bgm` and `audio/se` | MIDI becomes Ogg; see [Media](#media). A file named `Song.ogg.ogg` is copied as `Song.ogg`. |
| System: start position, party, title, title and battle music, system sounds, switch and variable names | `System.json` | 2003 had no icon set: every icon index is 0, and the Demo's `IconSet.png` (32 px cells) comes with the project for icons you add later |

### Display and timing

The imported project turns on rules that make the old engines' behavior hold:

- **Sharp text.** With Pixelated Rendering on, text sits on whole pixels and is drawn with hard glyph edges before it is enlarged. Each glyph's shadow (one pixel right and down) and body are drawn together before the next glyph. Message windows use the original 8 px padding without MZ's extra inset. Turn Pixelated Rendering off for smooth text.
- **Windows.** The starting System graphic and every graphic chosen by Change System Graphics become window skins, including custom save and menu skins. The current skin and its stretch or tile setting are saved. Messages the author made transparent stay transparent.
- **Camera.** The camera centres on whole tiles, as the old engine did, including its 8 px horizontal offset at 320×240. A map transfer cancels an unfinished camera return but keeps the camera lock setting.
- **Panoramas.** A panorama change waits for the new image while keeping the current one. Changing to the same image keeps its scroll position. File names that start with `!` are ordinary file names.
- **Tones and pictures.** Screen and picture tones use the old calculation. A picture's movement and color change start together before a blocking wait. A Show Picture's starting tint applies at once, before a following Move Picture.
- **Transitions.** The teleport transition settings, and changes to them by events, are kept in the project and in saves. Fade, player-centred zoom, cut and none have their own timing. A cut waits for the new map's pictures and parallax to load.
- **Pictures between maps.** Pictures are erased when the party changes map, as in 2000 and 2003 (`rrPicturesEraseOnMapChange` in `System.json`, **Database › System 2 › Compatibility**). A 2003 v1.12 Show Picture that keeps its picture across maps is followed by `$gameScreen.rrKeepPicture(id)`. Named sprites are erased with the map too.
- **Timers.** Both timers keep their own values, visibility, battle participation, page conditions and saved state. Setting a timer records its value when the command runs. Starting resumes the remaining time; stopping does not reset it.
- **Fast-forward.** Every 2000/2003 import installs `RR_FastForward`, EasyRPG Player's fast-forward: hold **F** for 3× speed and **G** for 10×. The speeds are plugin parameters.

### Commands with no MZ equivalent

The importer turns these 2003 commands into Script calls to methods the runtime has for any project:

| 2003 command | Call |
| --- | --- |
| Call Event (map event, page) | `this.rrCallMapEvent(eventId, page)` |
| Key Input Processing | `this.rrKeyInput(variableId, keys, wait, timeVariableId)`. Keys: 1 down, 2 left, 3 right, 4 up, 5 decision, 6 cancel, 7 shift, 10 the number keys (10–19 for 0–9), 20 the operators (20–24 for + − * / .) |
| Proceed with Movement | `this.rrWaitForAllMoves()` |
| Halt All Movement | `this.rrHaltAllMoves()` |
| Flash Sprite | `this.rrFlashCharacter(characterId, [r, g, b, strength], frames, wait)` |
| Store Terrain ID | `this.rrTerrainId(x, y)`, from the terrain table the importer writes into the tileset note |
| Pan Screen: reset | `this.rrPanReset()` |
| Shop transaction branches | A condition on `$gameTemp._rrShopTransaction` |

A class with an `expTable` array uses it instead of the four EXP parameters.

### DynRPG comment commands

A 2003 game patched with DynRPG drives its plugins through comments that start with `@`. Three plugin families convert into Script calls to RPG Reactor's screen features (`runtime/reactor_screen_fx.js`), which any project can use.

**Text plugin**: `write_text`, `append_line`, `append_text`, `change_text`, `change_position`, `set_text_alignment`, `remove_text`, `remove_all`.

- Becomes `$gameScreen.rrWriteText(id, x, y, text, fixed, color, pictureId)` and `rrAppendLine`, `rrAppendText`, `rrChangeText`, `rrMoveText`, `rrTextAlign`, `rrRemoveText`, `rrRemoveAllTexts`.
- Text sits at a screen position, or a map position when `fixed`, in the game font and a skin text color. It shows while its picture shows, at that picture's opacity, and supports the `\V`, `\N`, `\P`, `\G` and `\C` codes.
- Lines stack at the glyph height plus 2. `"center"` puts the text's middle on x, `"right"` its end.

**Sprite plugin**: `add_sprite`, `remove_sprite`, `remove_all_sprites`, `bind_sprite_to`, `set_sprite_layer`, `set_sprite_z`, `set_sprite_image`, `set_sprite_position`, `set_sprite_opacity`, `shift_sprite_opacity_to`, `move_sprite_to`, `move_sprite_by`, `move_x/y_sprite_by`, `move_x/y_sprite_to`, `scale_sprite_to`, `scale_x/y_sprite_to`, `rotate_sprite_by`, `rotate_sprite_to`, `rotate_sprite_forever`, `stop_sprite_rotation`, `set_sprite_color`, `shift_sprite_color_to`, `set_sprite_blend_mode`, `get_sprite_position`.

- Becomes `$gameScreen.rrSpriteAdd(name, image, blend, layer, x, y, scale, angle, z)` and the other `rrSprite*` calls: pictures addressed by name.
- A sprite sits over the windows until `set_sprite_layer` puts it on one of 2003 v1.12's picture layers: 1 over the panorama, 2 over the lower tiles, 3 under the characters, 4 with the player, 5 over the upper tiles, 6 over the flying characters, 7 with the pictures, 8 over them, 9 over the windows. `add_sprite`'s fifth argument and `set_sprite_z` order it within its layer.
- An angle given when adding is clockwise; `rotate_sprite_by` turns counter-clockwise; `rotate_sprite_to` takes a direction and an angle. Colors are percentages, with 100 unchanged.
- A sprite can be bound to the map so it scrolls with it. Moves, scales, opacity, rotation and color fades each run on their own clock, so a fade keeps going under a later move. Times are in milliseconds, and easing names are the plugin's own.
- When every named slot is taken, the oldest invisible sprite that has finished its changes gives up its slot.

**Particle Effects V2**: `pfx_create_effect`, `pfx_set_texture`, `pfx_unload_texture`, `amount`, `simul_effects`, `velocity`, `angle`, `secondary_angle`, `initial_color`, `final_color`, `growth`, `random_position`, `timeout`, `layer`, `z`, `gravity_direction`, `acceleration_point`, `generating_function`, `radius`, `random_radius`, `interval`, `use_screen_relative`, `pfx_burst`, `pfx_start`, `pfx_stop`, `pfx_stopall`, `pfx_set_position`, `pfx_destroy_effect`, `pfx_destroy_all`, `pfx_does_effect_exist`.

- Becomes `$gameScreen.rrPfxCreate(name, "burst" or "stream")`, `rrPfxSet(name, setting, …)`, `rrPfxBurst(name, x, y)`, `rrPfxStart`, `rrPfxStop`, `rrPfxStopAll`, `rrPfxSetPosition` and `rrPfxDestroy`: bursts and streams of textured particles with velocity, spread, color fade, growth, timeout, gravity and an acceleration point.
- Velocity is in pixels per second. Gravity and acceleration are scaled to look right, not matched to the original.

An argument written `Vn` reads variable n when the command runs. EasyRPG's `@easyrpg_set_language` becomes `this.rrSetLanguage(…)` (see [Languages](#languages)). Any other comment stays a comment and is counted in the report.

### What the MZ format cannot hold exactly

- **Outer corners.** A 2003 autotile block has twelve tiles and MZ's has six, so MZ draws an edge's halves and a corner's halves from the same pixels. The importer writes every block twice: kind *k* from the edge tiles and kind *12 + k* from the corner tiles, and each map tile uses the one that reproduces it. When you paint new tiles, use whichever of the two you want.
- **Inner halves of edge tiles.** An artist may draw the inner half of an edge tile differently from the centre tile. MZ always draws the centre tile there, which changes a few tiles by a few pixels.
- **Two water types in one tile.** 2003 could show the coast of one water type inside another. MZ has one autotile per tile, so the tile keeps its main water type.
- **Animated tiles.** MZ has no animated B tiles. The three animated chipset tiles go into sheet B with all four frames, and the tileset's `rrTileFrames` (an RPG Reactor field) cycles them while the game runs. The tileset's `rrWater` sets the water's frame time and cycle from the chipset.
- **Commands with no equivalent** become comments naming the original: Teleport and Escape targets, Change Battle Commands and the video options.
- **Transitions.** Wipe styles other than fade, zoom, cut and none play as a fade, and the report marks them approximate. Battle and menu transitions are approximate.
- **Flashes and shakes.** Looping flashes and shakes are approximate.
- **Move Picture on a map-fixed picture.** Older RPG_RT versions differ in whether Move Picture can move a picture fixed to the map. The importer cannot always tell which version a game was made with.

## RPG Maker VX Ace

Import a project folder (`Data/*.rvdata2`) or a released game (`Game.rgss3a`). The archive is read the way the engine reads it, except that an entry whose name holds `..`, `.`, an empty part, a leading `/` or a drive letter is dropped, so nothing is written outside the new project.

**Converts one for one:** the database (VX Ace's records, traits, effects and formulas are MZ's under other names), tilesets and tile ids, maps (VX Ace's fourth layer splits into MZ's shadow and region layers), events, troops, common events, animations (as MV-style cell animations), system data, graphics, audio and fonts. Battle and menu messages come from the game's Vocab script, so a German game keeps its German battle text.

**Read from the game's scripts** (only the sections above `Main`, which are the ones that run):

- The screen size, from `Graphics.resize_screen`. The stock player limits the screen to 640×480, so a larger size becomes 640×480 unless a script patches the player.
- The default font and size, from `Font.default_*`. RGSS sizes a font by its cell and a browser by its em, so the size is converted with the font file's own metrics (Cardo 24 becomes 17.7 px). A standard Windows font the game names but does not ship (Arial, Verdana…) is drawn by that name, with metric-compatible open fonts as fallbacks.
- Named constants (such as `IDLE_ANIM_SWITCH`) wherever events use them.

**Common scripts become RPG Reactor features**, turned on in the imported project's own data:

| Script | Becomes |
| --- | --- |
| GDS Ultimate Parallax (ground, sky, light and shadow images per map) | `rrImageLayers` on the map |
| Yanfly Ace Message System: `\n<Name>`, `\ii[n]`, `\px[n]`, name window style | MZ speaker name, `\I[icon]Name`, MZ `\PX`, `advanced.rrNameBox` |
| Hime Message Face Control: `\MF[face, n]` | `\RRFACE[face,n]` |
| Victor Engine Multi Frames: `Name[f8]` sheets | `rrMultiFrames` |

**Everything converted is visible in the editor:** image layers in Map Properties (and drawn in the map view), the window and text frame in **Database › System 2 › Window & Text** (blank means the standard value), the old engines' rules in **System 2 › Compatibility**, `[fN]` sheets in the event graphic picker, and speaker names in Show Text.

### Script ports

When the game has a script the importer knows, a JavaScript port is installed in the project's `js/plugins`. It is listed in the Plugin Manager, where you can turn it off, and its settings are read from the game's script. The events' Ruby calls to the script become plugin calls; with the plugin off, they do nothing. Ports install in the order of the game's scripts, so the last script to change a method wins, as it did in the original.

Scripts with ports:

- **Galv:** Move Route Extras, Event Spawn Timer, keypad, item sounds, music player.
- **Yanfly:** Core Engine colors, Message System window, System Options (global, with Theo's add-on), Menu Engine, Adjust Limits, and the Battle Engine with its targeting, command, skill, state, steal and Victory Aftermath add-ons; Equip, Save, Status and Shop screens.
- **TheoAllen:** Footsteps, Pathfinding, Notification Window, VX Style Choices, Invisible Regions, fog, hover labels, shadows, screen shake.
- **Hime:** Picture Wrapper, choices and follower scripts, and Parameter Tables (stats per level in CSV files, which become the database's class and enemy stats).
- **Shaz:** Multi Layer Fog, mouse, NPC lock, remembered positions.
- **Vlue:** version stamp, Eventing Fine Tuning, item popup.
- **CSCA:** Difficulty System, toasts, region switches.
- **MOG:** Picture Effects, Battleback EX.
- **Victor Engine:** Light Effects.
- **Neon Black:** lockpicking, terrain tags.
- **Others:** OZ Character/Animation Z, MS Enhanced Camera, Rokan's Symbol Encounter, Khas Awesome Light Effects, the Quest Journal, V's animated title, Extra Start Options, the website title command, KilloZapit's word wrap, MapName Plus+, the Document Reader, WASD Movement, Window Color Opacity, Blizz bars, HMS choice display mode, the gamepad extender, the mail system, the Customizable Item Menu, the HP color controller, EXP gauge and stat icons, PMM stealth, death common events, Lemony's sound emitter, Kread's event update, Smart Followers, Tactics Ogre crafting, Mr Bubble's dismantling, Yami's Classical ATB, Battle Symphony, instance items, equipment levels and durability.
- **From VX:** Woratana's Multiple Fog, the Skill (Tech) Shop, modern algebra's Editable Actor Options.

A journal whose quests are data (Nicke's Simple Journal, the CSCA Quest System) becomes RPG Reactor's own quests instead: they appear in **Database › Quests**, the game's calls drive them, and its journal scene is RPG Reactor's quest log.

Whole games' own scripts are ported the same way: Thrall (VX) as the `RR_Thrall*` plugins, and Pinnacle - The Five Kingdoms (VX Ace), with GubiD's GTBS grid battles, as the `RR_Pinnacle*` plugins. Every port is in `editor/src/legacy/plugins/`.

**RR_AceCompat** is installed with every VX Ace game. It draws VX Ace's main menu, item screen and list rows, and gives windows VX Ace's drawing methods (`rrAceGauge`, `rrAceDrawActorHp`, …) for the script ports to replace.

### Ruby scripts

Ruby cannot run in RPG Reactor. Script commands, script conditions and move-route scripts that use standard calls or a ported script are translated to JavaScript. The rest stay as comments, and the report counts them. The game's script sections are copied to `legacy/Scripts` so you can port them by hand.

## RPG Maker XP

Import a project folder (`Data/*.rxdata`) or a released game (`Game.rgssad`).

| XP | Becomes |
| --- | --- |
| Tileset image (8 tiles wide) | Sheets B–G, cut into their two 8-wide columns; tile ids shift by 384. See [Tall tilesets](#tall-tilesets) |
| Autotiles (96×128, or 3 frames when animated) | MZ A2 kinds; animated ones become A1 water kinds. The 48 shapes are shared. An image one tile high is one tile a frame. |
| Passages, priorities, terrain tags | MZ flags; a priority above 0 is ☆ |
| Panorama, fog, battleback (on the tileset) | Map parallax, a `<rrFog: …>` map note, map battleback |
| Character sheets (one character, 4 frames) | `$Name[f4]` with `rrMultiFrames` |
| Icons (a file each) | One IconSet sheet |
| Window skins (192×128) | MZ layout under `img/windowskins`, with XP's text colors in the palette |
| Stats: max HP/SP, STR, DEX, AGI, INT, PDEF, MDEF | mhp, mmp, atk, luk, agi, mat, def, mdf; weapon and enemy attack as `<rrXpAtk: n>` |
| Classes (on the actor: curves; on the class: skills, ranks) | One class per actor, with the XP classes after them for Change Class |
| Classes that may equip weapons and armor by id | One weapon or armor type per set of classes, named after them (XP's four slot words stay as the equipment type names) |
| Skills 1 and 2 | Stay skills 1 and 2; Attack and Guard are added (Attack Skill trait, `rrGuardSkillId`), with a Guard state after the game's last state |
| Durations (40 frames a second) | ×1.5 |

Images in JPEG and BMP are decoded before they are cut.

### Tall tilesets

One tileset holds 1536 tiles of an XP image (192 rows, 6144 pixels). A taller image becomes several tilesets, named after the first: `Outside`, `Outside (2)`, and so on. Each map uses one that has all its tiles. Sheet B is the top of the image in all of them, and together they hold the whole image.

A map that shows tiles from too many parts of the image gets a tileset of its own, named after the map: `Outside (Map012)`. If it shows more than 1535 different tiles, the rest are left blank and the Import Report says how many.

**RR_XpCompat** is installed with every XP game. It keeps XP's rules where MZ's differ: fog, event opacity, blend and hue (set by a comment on the page's first line), Prepare/Execute Transition, Button Input, Wait for Move's Completion, Change Windowskin, XP damage formulas and the 40 fps walking pace. Its settings are in the Plugin Manager.

### Pokémon Essentials

An Essentials game (version 19 or later) keeps its real data outside XP's database, in `Data/*.dat`. The import reads those files from your copy of the game and adds them to the database, after XP's own records:

| Essentials | Becomes |
| --- | --- |
| Types | Elements; weaknesses, resistances and immunities as Element Rate traits |
| Moves | Skills of the type *Moves*, with a damage formula, accuracy, priority and PP |
| Items | Items with their icons; healing amounts come from the game's own item script |
| Species | Classes with stats for every level, moves learned, the level they evolve at and the machines they can use |
| Trainers | Troops |
| Wild Pokémon | Troops and map encounters; region 1 is painted on grass, region 2 on water |
| Each Pokémon a trainer or a map uses | An enemy with a level and its front picture |

**RR_PokemonEssentials** runs the events: trainer and wild battles, catching, the bag and marts, receiving Pokémon, storage, badges, coins, the Pokémon Center, temporary and `s:` switches, ledges and the message codes. Battles are one against one in Reactor's own battle screen. Records keep the game's name for them in their note (`<rrKey: POTION>`), which is how events find them: leave it there when you edit one.

What it does not have:

- the Battle Frontier, contests, Safari Zone, Day Care, phone, Pokédex, mini-games, surfing, bridges and fishing; their calls stay in the events as comments
- abilities, held items, natures, effort values, genders and forms that change in play
- moves with effects of their own: they do their damage, or nothing. The Import Report counts them (`movesSimplified`)
- a choice of which move to forget: a new one is added to those a Pokémon knows
- switching Pokémon during a battle, other than when one faints

Games made with version 18 or earlier import as other XP games do.

## RPG Maker VX

Import a project folder (`Data/*.rvdata`) or a released game (`Game.rgss2a`). VX Ace grew out of VX, so once VX's commands are reshaped into VX Ace's, maps, events, tiles and animations convert the VX Ace way.

| VX | Becomes |
| --- | --- |
| One tileset (`Graphics/System/TileA1`–`TileE`) and System passages | Tileset 1 with MZ flags |
| Encounter areas (rectangles with their own troops) | Regions painted on the map, with encounters per region |
| Six stats (max HP/MP, ATK, DEF, SPI, AGI) | MZ's; spirit becomes both M.Attack and M.Defense |
| Skill damage (base, ATK and SPI factors) | An MZ formula with VX's arithmetic |
| Classes that may equip weapons and armor by id | One weapon or armor type per set of classes, named after them |
| Hit, evasion and critical rates, class position | Traits (95%, 5%, 4%; target rate 4:3:2) |
| Skills 1 and 2 | Stay; Attack, Guard and Escape are added, with a Guard state after the game's last state |
| Transfer Player, Fadeout Screen and Fadein Screen (30 frames out, black held 15, 30 in) | The same fades, as VX Ace games have (`rrRgssFades`) |
| Battle background (the map blurred, BattleFloor) | `RR_VxCompat` |

A per-map battleback table in the game's scripts (`BATTLEBACK_LIST`) sets each map's battleback, and `$game_system.battleback = "…"` in events keeps working through `RR_VxCompat`.

## Media

Every import finishes by converting what the runtime cannot play, with the system's FFmpeg or the build the asset optimizer downloads:

- **Movies** (AVI, MPEG, WMV, Ogg Theora, FLV, MOV, MKV and MP4) become WebM, including those in subfolders.
- **MIDI** becomes Ogg through FluidSynth and a General MIDI soundfont, when both are installed. RPG Maker's loop point (controller 111) becomes the `LOOPSTART`/`LOOPLENGTH` tags. Without them the MIDI files stay, and the report says so.
- **JPEG and BMP** images become PNG.
- **8-bit and other plain PCM WAV** files that Chromium refuses are decoded by the runtime itself.

When the game already has an Ogg or PNG file of the same name, that file is used and no conversion is made.

Every import ends with a check of the files the data names:

- A Windows path (`Folder\Picture`) becomes a folder.
- 2000/2003's "no sound" name (`(OFF)` in any language) becomes none.
- Music played as a fanfare is copied to the ME folder.
- System sounds the game never shipped are cleared, so the game doesn't stop on a load error.
- Whatever is still missing is listed in the Import Report.

File names are made to work outside Windows. Names a zip tool garbled from Shift-JIS are read back (`Battle_01_îÄë║é╠…` becomes `Battle_01_月下の元で`), and references are changed to match each file's case on disk. When a game script plays other music for some BGM names (`case bgm.name when "…" name = "…"`), those names are changed in the data so events name the file that actually plays.

## Reliability audit

Imports use the runtime bundled with the editor and never change the source game. There are no per-game patches: every game goes through the same importer. Besides the conversions above, it handles these cases:

- **Files the game uses.** Event commands, autonomous movement and forced routes all count toward the files taken from the RTP. An RTP can supply a missing file even when the game claims to be a full package. Audio and movie subfolders are kept. Tile sheets, vehicle images and music, both title layers, movies and the importer's own image and sound calls are all checked.
- **2000/2003 artwork.** Character names in subfolders keep their sheet markers. Pictures keep their transparent or opaque choice per command, including in subfolders and with mixed-case names.
- **Event logic.** Indirect variable operands use the runtime's integer arithmetic. Equipment changes keep their party, actor or variable targets and the right equipment type. Costume and portrait changes don't undo each other. Simulated attacks keep their defense and spirit factors.
- **Importing again.** Copied files are writable, and read-only files from an earlier import are replaced.

## Limits

- **Ruby does not run.** Script calls that are not standard and not from a ported script stay as comments; port them by hand from `legacy/Scripts`.
- **Some scripts and plugins have no port.** Community scripts outside the list above, and content the game does not ship, are not converted.
- **2000/2003 transitions:** wipe styles other than fade, zoom, cut and none play as a fade, and battle and menu transitions are approximate.
- **Translated RTPs** other than Don Miguel's are used only when installed; their file names are not mapped.
- **Languages in VX Ace games:** only `Local/<Language>.csv` translations can be chosen, and the language cannot be switched during play.

## Planned

Commands on the event editor's Reactor tab for the 2003 runtime equivalents and the screen features, so you can see and edit them without a Script command.
