# Steam achievements and Workshop

RPG Reactor's own achievements, and the Steam Workshop in the Forge. (Steam for games made with RPG Reactor, under their makers' own App IDs, is [STEAM-FOR-GAMES.md](../STEAM-FOR-GAMES.md).) The code is in `editor/src/steam/` and `editor/src/forge/Workshop/`; Steam is used only when Steam starts the editor (or `RR_STEAM=1` with the Steam client open).

## Achievements

Set up in Steamworks > App Admin > Stats & Achievements > Achievements, then published. The API name must match exactly; the editor unlocks it where the last column says.

| API name | Name | Description | Earned when |
|---|---|---|---|
| `NEW_PROJECT` | A Blank Page | Create a new project. | File > New Project succeeds |
| `FIRST_PLAYTEST` | It Runs! | Playtest your game. | a playtest window opens |
| `MAP_3D` | A New Dimension | Open a map in 3D. | the 3D view comes on |
| `PROJECT_IMPORT` | Welcome Home | Import a project made in another editor. | an import finishes |
| `FORGE_CHARACTER` | Character Smith | Add a character from the Forge to your project. | the Character Builder saves a model to the project |
| `FORGE_PROP` | Set Dresser | Add a prop from the Forge to your project. | the Prop Builder saves a model to the project |
| `FORGE_SOUND` | Sound Designer | Save a sound effect made in the Forge. | the Sound Effect Generator saves a file |
| `BUILD_GAME` | Ship It | Build your game for players. | a game build completes |
| `WORKSHOP_SHARE` | Show and Tell | Share a design on the Steam Workshop. | a design is uploaded from the Forge |
| `WORKSHOP_ADD` | Borrowed Brilliance | Add a design from the Steam Workshop to a project. | a subscribed design is added to a project |
| `RUNTIME_INSTALL` | Reactor Online | Install the Reactor Runtime in an existing project. | Build > Install Runtime finishes |
| `FIRST_EVENT` | Something Happens | Create an event on a map. | a new event is saved with OK |
| `BUILD_PIECE` | Groundbreaking | Place a building piece with the Builder. | a Builder stroke lays a piece |
| `SHAPE_TERRAIN` | Earthmover | Reshape the land with the Builder. | a Terrain brush stroke changes the ground |
| `PLACE_LIGHT` | Let There Be Light | Place a light on a map. | Lighting places a light |
| `MEDIA_SURFACE` | Now Showing | Put a media surface on a map. | a new media surface is saved |
| `BLUEPRINT` | Architect | Save a building as a blueprint. | the Builder saves a selection as a blueprint |

Each needs two icons (achieved and not yet, 256 × 256 JPG or PNG). Names and descriptions can be translated in Steamworks per language.

## Workshop

- Steamworks > Workshop > General: enable ISteamUGC for file transfer. Until the Workshop is made public there, only the developer accounts see it.
- Steamworks > Application > Steam Cloud: a byte quota and a file count above zero, published. An item's preview picture is stored through Steam Cloud; with no quota Steam creates the item and takes its files, then refuses the picture ("UGC Upload Access Denied for file previewfile_<id>.png" in Steam's `logs/cloud_log.txt`; the editor says "access denied"). Seen 2026-11-23 on the first upload, item 3844853442.
- A project item (`WorkshopProjects.js`, tag Project) is the project's data, assets and plugins, never its engine or saves; it opens as a new project with every plugin turned off.
- A design item is a Forge design as data, never code: `item.json` (format `rpg-reactor-forge-design`, the design record), `preview.png`, and a picture prop's picture. The Forge's Steam Workshop page shares the designs kept with Save Design (Character Builder, Prop Builder) and adds subscribed ones to the project in each builder's Workshop group.
- A plugin item (`WorkshopPlugins.js`, tag Plugin) is one game plugin's script, or one editor plugin's script with the pictures, sounds, fonts and text of its own folder; added to a project it is listed turned off, after a warning that it is code. The Type tag category in Steamworks › Workshop › Tags needs **Plugin** added (and published) to list it there.
- The Type tags of Steamworks › Workshop › Tags match `WorkshopItems.KINDS` and the project and plugin items: Project, Plugin, Character, Prop, Assembly, Animation, Effect, Sound, Voice, Music and Icon (Assembly the 2D/3D Assembly Builder's, Voice the Voiceover Studio's, Music the Music Generator's, Icon the Icon Generator's; Music and Plugin published in Steamworks 2026-12-12; Icon added and published in Steamworks 2026-12-16; Assembly added and published in Steamworks 2026-12-20, its translated names waiting for Steam's tag id from Download Localization). Their names are translated into 19 Steam languages: Steamworks › Workshop › Tags › Upload Localization takes one JSON file per language (`{"language", "appid", "tag_<id>": name, "category_readytouse_tags_0": heading}`; Download Localization shows the ids). A new tag gets its id only when the tags page is saved again after the save that added it. The upload does not take the heading ("Type"): it is stored per language in the tags form itself, `readytouse_tags[0][<language>]` beside `[english]` (only English is shown; added as hidden fields and saved, then published), 18 languages; Steam drops Arabic, and its community pages show Arabic visitors English throughout. The words are kept in `~/.cache/rr-tests/steam/workshop-tags.json`, the Workshop title and description in `workshop-text.json` (desktop).
- A project notes what it has shared in `forge/workshop.json`, so sharing again updates the same item.
- Valve asks that the Workshop terms be linked where items are submitted; the page does that, and says so when Steam reports they aren't accepted yet.

## Steam Cloud

The editor's settings follow the player between computers. These are the Options record (theme, language, list labels and the like, without the 3D view switch) and the tools' remembered choices (the Builder's brush shapes, the animation preview, the map picker's view, the Forge's random parts). They are kept in one Steam Cloud file, `editor-settings.json`, through the Steam Cloud API (`src/steam/SteamCloudSettings.js`, `RRSteam.cloud`). Projects, paths and graphics-driver records are never synced. A copy written by another computer replaces this computer's settings at start-up, before the theme and language are applied. Otherwise this computer's settings are sent whenever they change.

- Steamworks › Application › Steam Cloud: 10 GB and 10,000 files per user (set for the Workshop's preview pictures, above), not developers-only, no Auto-Cloud rows.
- Store page › Basic Info › Supported Features: Steam Cloud.
- Seen working on 2026-11-24 with the owner's Steam client: cloud on for the account and the app, a probe file written, read back and deleted through steamworks.js 0.4.0.
