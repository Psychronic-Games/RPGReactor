# Saving, building and plugins audit, 2026-12-06

The fifth area of the pre-release audit: the game's saves (the file itself, the world, battles and vehicles through a save and a load), the editor saving and opening a project, building a game, plugins and Steam. Five read-only reviewers each read one slice; each finding was checked against the code before anything was changed.

The fixes are in runtime 20261206.1, synced into all 17 projects. Tests: `game-save-files`, `game-save-state`, `save-audit` (new), and `model-playback-lifecycle`, `volume-lights`, `vehicles-decks`, `save-safety`, `unused-assets`, `plugin-manager`, `character-3d-motion-library`, `reactor-3d-models`.

Seen running: in the real game (NW.js on the hidden display, a copy of the Demo), two saves to one slot keep the older one beside it, a damaged save loads the older one, an emptied save list is rebuilt at the next start, and one map's ambient light survives another map's. A real Web build of Barebones staged beside its output and left nothing behind. The rest is tests only.

## Fixed

### The save file

- **A crash or power cut while saving could empty the save.** A save is now written beside the old one, flushed to the disk, and then put in its place. The save it replaced is kept as `file1.rrsave_` and loaded when the newer one cannot be read.
- **A lost or damaged save list hid every save** from Load and Continue, for good once the next save was made. Saves with no entry are listed again at the next start, with their play time (party pictures come back with their next save).
- **Web builds: two games made from the same template shared one Game ID**, and with it the browser's save slots: two such games on itch.io wrote over each other's saves. Each new project now gets its own Game ID. Projects that already exist keep theirs.
- **Web: a save said it was done before the save list was written.**

### The world through a save

- **Loading after an edit or a patch dropped the player to the ground floor**: saved on a roof, a bridge or an upper storey, they came back in the room or the water below. The floor is kept, for the party too.
- **What Play Model Animation set going was lost on a load**: a chest left open, a turret sweeping, a lever pulled stood idle after Continue. The last lasting play is kept on the character and started again; a one-off that had ended is not played again.
- **A held pose went back to rest after the menu**, a battle on its own screen, or a load (a tank's cannon raised). Held poses are latched again when the model is built.
- **A light effect switched on until switched off** came back dark after a load. It is lit again.
- **Transform Light and Ambient Light were kept for one map at a time**: night set in town was gone after a visit to the inn, which set its own. Each map keeps its own. Saves from before are read.
- **Imported 2000/2003 games: saving while a new panorama loaded failed.**

### Battles and vehicles through a save

- **A vehicle wrecked in a battle stayed wrecked when the battle was won**, if a load or a trip off the map came between. It gets up as the fallen do.
- **A wrecked vehicle looked whole after the party left and came back**, and would not be boarded with no reason shown. It lies wrecked.
- **A battle's map set up again put every unit back on its editor tile** (a load after an update, or a return to a kept battle), and Tactical gathered the party round the leader. Each goes back to the cell it stood on.
- **Tactical lists worked out before a load** (turn order, aim, an enemy's plan) could be taken for the loaded battle's. They are let go on a load.

### The editor

- **Ctrl+S and Playtest did not save the plugin list**: a playtest ran the list on disk. They do now.
- **Ctrl+S and Playtest did not save the 3D Models card's unsaved work or edited HDR settings**, and the Database's Cancel then put back model files that had just been saved. Both fixed. Closing the editor now asks about that work too.
- **One damaged map side file (`MapNNN.r3d.json`) failed every save of the project**, the Database's included, with a message that named no file. The Database and the map list now save; the map stays unsaved, and the message names the file.
- **A Database file that did not parse stopped the project opening** with a message that did not say which. It names the file.
- **A Database file missing when the project opened** (a sync still arriving) was written back empty by the next save. It is left alone unless edited.

### Building and plugins

- **"Don't bundle unused files" left out an effect's HDR file** (`<effect>.hdr.json`) while keeping the effect: the built game played it without its HDR look. It ships with its effect. Effekseer curve files are read as an effect's files too.
- **A build copied the whole project into the system's temp folder**, which on many Linux systems (this desktop's included) is memory, and a cancelled build left it there until a restart. Builds now stage beside their output and clear what a cancelled build left.
- **A plugin added in the Plugin Manager lacked every parameter with no default.** RPG Maker MZ writes them as empty; a plugin that read one could stop the game. They are written.
- **A plugin that stops the game while loading is named**: the error screen shows its file and line.

### Also done today

Jolt Eagle and Max Triton rigged in the Demo. A rigged model with no idle of its own stands with its arms down instead of in its modelling pose.

## The decisions

Held by the owner (2026-12-06): none is needed before launch; item 8 is declined (builds stay where they are). Each as a scene, with what I would do.

1. **The project open on two machines.** You leave the editor open on the desktop and open the same Dropbox project on the laptop. The laptop takes the lock without a word, and both editors save over each other: a map added on one drops out of the map list on the other's next save. **I would** have the lock say which machine holds it, and ask "This project is open on DESKTOP. Open it anyway?" before taking it.
2. **No autosave or backups in the editor.** The editor crashes after an hour's work since the last Ctrl+S: all of it is gone. A saved mistake (a map deleted, a Change Maximum) cannot be taken back. **I would** keep a recovery copy every few minutes in a separate folder, offered at the next open, and keep the last five saves of each file. And mark the window title when anything is unsaved.
3. **A built game's saves live in the game's own folder**, as in RPG Maker. A Mac player who replaces the game with a newer copy loses every save; a game installed somewhere read-only cannot save, and its autosave fails without a word. **I would** leave this as it is for the launch (the Steam Cloud guide is written for it) and tell the player when an autosave fails.
4. **No autosave when crossing map borders.** On bordered maps the player can walk for hours without a faded transfer, so nothing autosaves. **I would** autosave after a crossing, at most once every two minutes, where the project's autosave is on.
5. **Building with a newer NW.js.** You pick "Latest stable" with the video codec ticked: the build fails, because only NW.js 0.120.0's codec is pinned by hash (on purpose: unpinned native files are refused). **I would** keep the refusal and offer only pinned versions while the codec is ticked, with a message that says why.
6. **The Steam overlay in a built game.** Achievements unlock, but the pop-ups and Shift+Tab may not show: Chromium-based games usually need two extra switches for the overlay. **I would** try the Demo's build from Steam first, and add the switches only to projects with Steam on, if the overlay does not show.
7. **Editor plugins run as soon as a project opens.** A project downloaded from a forum with an editor plugin switched on runs it with full access to the computer. **I would** ask once per project before running its editor plugins.
8. **Builds go inside the editor's own folder by default.** On Steam, uninstalling the editor deletes them. **I would** default to a folder in Documents, and refuse an output folder inside the project.

## Left to do, no decision needed

- **Editor:** a map and its side file are written one after the other, not together; the quest-log sync rewrites the plugin list behind the Plugin Manager's back; deleting the start map writes the whole System file, Database edits not yet applied included; Playtest with the event window open runs without its edit, unasked; deletes in the save path have no retry on Windows; Map Properties OK saves the open map's unsaved painting.
- **Game:** held weapons are put away after a load in a battle on a 3D map; aircraft magazines refill on a load; Change 3D Camera with Keep follows another map's event of the same number; a follower's model speed and variant stay with its place in the line, not the actor.
- **Online wake** (for the online area): the position noted on closing is put on a save from up to a minute before; a map updated since is not set up again.
- **Building:** a failed or cancelled build leaves a half folder under the build's name; Linux and macOS builds made on Windows lose their executable bits; a new NW.js version in an update loses the player's sign-in and blocked list; every downloaded NW.js prints a developer warning; `build-scripts/build.js` is an older second copy of the build; the runtime check before a build lists only the start-up scripts; `fonts/*.css` and a plugin loaded by another plugin can be left out as unused.
- **Steam, to try:** whether the graphics-backend restart at launch (Intel laptops) stops Steam's play time and Cloud upload early.
- **Dead code:** the unused StorageManager remove functions; the planned-targets methods; `getNextMapId`; the duplicate `bumpVersionId`.
