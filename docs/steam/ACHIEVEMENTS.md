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
| `FORGE_VOICE` | Voice Actor | Save a voice line made in the Voiceover Studio. | the Voiceover Studio saves a file |
| `VOICE_CHANGE` | Many Voices | Change a recording into another voice. | the Voiceover Studio finishes a voice change |
| `FORGE_MUSIC` | Composer | Save a song made in the Music Generator. | the Music Generator saves a file |
| `FORGE_ASSEMBLY` | Some Assembly Required | Export a model from the Assembly Builder. | the Assembly Builder exports a model |
| `FORGE_ICON` | Iconic | Add an icon from the Icon Generator to your icon set. | the Icon Generator writes an icon into IconSet.png |
| `FORGE_ANIMATION` | Frame by Frame | Save an animation made in the Animation Generator. | the Animation Generator saves a sheet or a GIF |
| `FORGE_EFFECT` | Special Effects | Export an effect from the Effekseer Animation Generator. | the Effekseer Animation Generator exports an effect |
| `PLACE_MODEL` | Interior Decorator | Place a 3D model on a map. | a model is put down on a map |
| `GROW_FOLIAGE` | Green Thumb | Grow plants with the Builder. | a Foliage brush stroke paints something |
| `ADD_WATER` | Make a Splash | Fill a basin or lay a river with the Builder. | a basin is filled or a river is finished |
| `JOIN_MAPS` | Open World | Join two maps at their borders. | a neighbor map is picked for a side in the Builder |
| `RIG_MODEL` | No Bones About It | Give a 3D model a skeleton. | Rig > Save binds a skeleton in Database > 3D Models |
| `MODEL_MOTION` | In Motion | Make a motion for a 3D model. | the Motion editor saves a motion |
| `MAP_BATTLE` | Battle Lines | Place a battle unit on a map. | Battle Setup stands a unit on the map |
| `VEHICLE_TYPE` | Road Trip | Create a vehicle type in the Database. | the Database is saved with a new or changed vehicle type |
| `QUEST_MADE` | Call to Adventure | Write a quest in the Database. | the Database is saved with a new or changed quest |
| `DESIGN_UI` | Looking Sharp | Design a user interface in the Database. | the Database is saved with a new or changed interface |
| `ONLINE_GAME` | Better Together | Set your game to be played online. | the Database is saved with the game type changed to Online |
| `WORKSHOP_PROJECT` | Open House | Share a whole project on the Steam Workshop. | a project is uploaded from the Forge |

Each needs two icons (achieved and not yet, 256 × 256 JPG or PNG). The names and descriptions are published in English and 19 more languages (2026-12-21); all of them are in `achievements/localization.csv`. To add one: a row in `definitions.csv`, two rows in `localization.csv` with every language filled in, a drawing in `make-icons.cjs`, then upload both CSV files and the new icons together under Bulk Import/Export, Save, and Publish.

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
