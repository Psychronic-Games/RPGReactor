# Online worlds, collaboration and live editing

RPG Reactor can turn a project into an online game: many players on the same maps, with accounts, chat, voice, parties and shared battles, served from one folder on an ordinary PHP web host. This page covers what works today, then lists what is [planned](#planned): collaboration, live editing, player-built structures and placing character groups.

Each player's game runs the whole game, exactly as in single player. The server only carries information between games: positions, chat, shared values, saves and characters. It draws nothing and runs no events. That is why existing plugin-heavy games keep working online.

## Using it today

1. Open **Database › Online** and set **Game type** to **Online**.
2. In **Server › Public address**, enter where the game will be hosted, such as `https://example.com/mygame`. Use https: passwords travel to your server, and the build warns about an `http` address.
3. Choose how players sign in under **Accounts**, and what is shared under **Shared with every player**. The rest can stay at its defaults.
4. Open **Deploy Game**, tick **Online Server** and choose the **Server folder**: a web folder on your host, such as a mounted `public_html`, or a local folder you upload yourself.
5. Deploy. On the first deploy to a folder, the build log prints the password for the [admin page](#the-admin-page) once. Copy it somewhere safe.
6. Open the public address in a browser. Players start or load a game there, or in a desktop build.

Desktop builds (Windows, macOS, Linux) of an Online project connect to the public address, whether or not **Online Server** is ticked in the same deploy.

The bundled Demo is already an Online project, pointed at demo.rpgreactor.org, with accounts or guests, chat, voice, sleeping and waking, shared values and **Connect during playtest** on. A playtest of the Demo joins that live world. A new project made from the Demo starts as single player and leaves those settings behind.

### Playtesting online

Playtests stay offline unless **Database › Online › Server › Connect during playtest** is on. With it on, a playtest joins the server at the public address.

A game goes online once a player starts or loads a game, so the title screen and any map shown before that stay offline.

## Online settings

**Database › Online** keeps its settings in `data/ReactorOnline.json`. That file exists only once you change something there. `System.json` and RPG Maker's other data files are not touched, so a project that stays single player runs no online code.

A setting the server enforces (player limit, accounts, chat rules, storage limits, movement checks) takes effect the next time you deploy.

**Server**

| Field | Default | What it does |
| --- | --- | --- |
| **Public address** | | Where the game is hosted. Desktop builds use it to find the server |
| **Most players** | 64 | 1 to 1,024. A full server turns new players away |
| **Updates per second** | 5 | How often each game reports its player. Higher is more responsive and works the server harder; 5 suits most web hosts |
| **Largest character (MB)** | 0 | The most one player's built character may take on the server. 0 is no limit |
| **Room for characters (GB)** | 0 | The most all built characters may take together. 0 is no limit |
| **Connect during playtest** | Off | Whether playtests join the server |

**Accounts**

| Field | Default | What it does |
| --- | --- | --- |
| **Signing in** | Guests only, no accounts | Or **Accounts or guests**, or **Accounts required** |
| **Sign-in screen title** | | The title of the sign-in screen |
| **Allow new accounts** | On | Off: only existing accounts can sign in |
| **Shortest password** | 8 | 6 to 32 characters |
| **Keep progress on the server** | On | Players with accounts wake up where they signed off, on any device |
| **Seconds between saves** | 60 | 10 to 600 |
| **Let players start over** | On | Offers **Start over** beside **Wake up** |
| **Show sleeping players** | On | Players who signed off stay in the world, lying where they stopped |
| **Days a sleeper stays** | 30 | 1 to 365 |

**Players**

| Field | Default | What it does |
| --- | --- | --- |
| **Party** | Each player alone | Or **Each player leads the starting party** |
| **Get up after a defeat** | On | Instead of Game Over, a defeated player gets up where they last entered a map, fully recovered. Off: Game Over returns them to the title screen, which signs them out |
| **Show names above players** | On | |
| **Show connection label** | On | A small label in the top-right corner: how many players are here, or that the game is connecting or has lost the connection |

**Shared with every player**: **Switches**, **Variables**, **Party switches** and **Party variables**, as lists such as `1-5, 12`. See [Shared switches and variables](#shared-switches-and-variables).

**Chat**: **Players can chat**, **Who can chat** (everyone or signed-in players only), **Allow a world channel**, **Show speech above heads**, **Chat key** (T), **Seconds between messages** (2), **Longest message** (200 characters), **Messages kept per channel** (50) and **Blocked words**. See [Chat](#chat).

**Voice**: off by default. See [Voice](#voice).

**Fast connection**: **Use a fast connection where the host allows it** (on), **Updates per second, fast connection** (15), **Server checks movement** (Speed) and **Fastest speed, in tiles per second** (16). See [Engine mode](#engine-mode).

## Deploying the server

In **Deploy Game**, tick **Online Server** and choose the **Server folder**. The build writes the game and a small PHP server, `reactor-online/`, into that folder. There is no database to set up and no router to configure.

- **Your files stay.** Files already in the folder are kept unless the game replaces them, `index.html` included.
- **Later deploys are quick.** The first deploy to a folder sends every file. Later ones send only the files that changed and remove the ones the game no longer has. The folder's `.rr-deploy.json` records what was sent. The Demo's 1,095 files took 13 minutes the first time over a mounted server folder, and about a minute after a small change.
- **Player data is kept.** Rebuilding updates the server and keeps its secret, its admin password and every player's data. New server files are written beside the old ones and swapped in at the end.
- **Pack files into archives** is off by default. Turn it on only if your host limits how many files you may have. It packs a separate copy and then writes the result, so nothing else in the folder is touched.

The server keeps players' data in plain files, in a folder beside the web root (`reactor-online-data/<project>`) where the host allows it. Otherwise it uses a folder inside `reactor-online/` with an unguessable name that the web server refuses to serve. See [Where players' data lives](#where-players-data-lives).

### Publishing on a store page such as itch.io

Stores limit what a web game may upload. To publish there and still play from your server:

1. In **Deploy Game**, tick **Web (HTML5)** and, under it, **Play from a server**.
2. Check the **Game address**. Your Online Server's address is filled in already.
3. Deploy, zip the Web build's folder and upload it to the store.

The Web build is then one small page that shows the game from your server. The game's size no longer matters, and players see each deploy at once. Your server serves every one of those players.

A browser keeps the saves of a game shown inside another site apart from saves made on the game's own site, and Safari may keep none. Guests playing through a store page therefore have their own saves there. Accounts are not affected, because their saves are on the server.

## Accounts and signing in

When a player chooses New Game, the game asks what they want: **Create an account**, **I have an account**, or **Play as a guest** if the project allows guests. These are game windows, so they use the project's window skin and font.

- **Creating an account** asks for a name of 3 to 20 letters or numbers and the password twice. The screen states the shortest password the project allows.
- **Lost passwords** are reset by you on the admin page. There is no email, and the sign-in screen says so.
- **A device that remembers an account** greets it by name with **Wake up** or **Continue**, and offers **Sign out** for someone else on that device.
- **An account remembers its character**, so signing in on another device brings it back and skips character creation.
- **One account is one body.** Signing in on a second device signs out the first. Returning to the title screen signs off.
- **Names are unique.** A registered name belongs to its account: anyone else who picks it is shown as "Name (guest)". No two players online share a name; a number is added when needed.

These screens, the chat's labels and the server's messages to players are in the game's language, set in **Database › Terms › Game Language** (18 languages). **RPG Reactor's Words** on the same page lists each one, with a field to write your own.

Passwords are stored hashed and sent only in request bodies, never in a URL. Repeated failures lock sign-in for 15 minutes: after 8 failures for one name, or 40 from one address.

### Sleeping and waking

With **Keep progress on the server** on, a player with an account lives on the server, not on their device.

- **Saving.** The whole game saves to the server every **Seconds between saves** (60 by default), and ten seconds after a player first enters. It never saves in the middle of an event or of a battle action; a battle waiting for its next move does save. A Save from the menu also saves to the server.
- **Where they stopped.** A small note of where the player stands goes up every five seconds, in events and battles too, and as the game closes. Someone who leaves before their first save still wakes where they stopped, in a new game.
- **Waking up.** Signing back in on any device offers **Wake up**, which restores everything and returns the player to that spot. **Start over** appears if the project allows it. After a sudden crash, a player may wake a few seconds' walk back.
- **Sleepers.** Other players see a sleeping player lying on the floor where they stopped, for **Days a sleeper stays**. Each game draws the 64 nearest sleepers, one per tile.

Guests keep ordinary local saves on their device.

## Shared switches and variables

Events run on each player's own game, as they do in single player. Everything stays personal to each player unless the project shares it.

- **World values.** List switches and variables under **Database › Online › Shared with every player** (for example `1-5, 12`). When one player's game changes one, every other game changes it too.
- **Party values.** **Party switches** and **Party variables** are shared only among the members of a [party](#parties).
- **Self switches.** Add `<world>` to an event's note to share its self switches, so a chest opens once for everybody.

Other games apply a change through the same `setValue` that a **Control Switches** or **Control Variables** command uses, so event pages respond as usual. No event command changes, and a single-player game is unaffected.

How changes combine:

- Several changes within a moment send only the last one.
- The last change to arrive stands, so two players setting one value at once can overwrite each other.
- **Control Variables** with **Add** or **Sub** travels as a change rather than a result, so two players adding at once both count.
- A shared variable must exist in the project.

## Chat

A line in the corner of the map always shows the chat and voice keys.

- Press the **Chat key** (T by default) to open chat. **Enter** sends; **Escape** closes.
- Choose the **Map** or **World** channel beside the input. A [party](#parties) adds a **Party** channel.
- The server enforces who may chat, the wait between messages, the longest message and blocked words. Blocked words become stars and cannot be used as account names.
- Messages from you on the admin page appear as from the Server. Players cannot answer them privately.

Chat costs no extra requests until there is something new: each update already carries the world's message count.

### Chat commands

| Command | What it does |
| --- | --- |
| `/block Name`, `/unblock Name` | Hide someone's chat on your own device. Blocking also ends a voice call with them and refuses new ones |
| `/voice off` | Turn voice off |
| `/invite Name` | Ask someone to join your party |
| `/accept`, `/decline` | Answer an invitation (also offered on screen) |
| `/leave` | Leave your party |
| `/party` | List your party's members |
| `/follow`, `/follow Name` | Walk after the party leader, or after a named party member |
| `/stop` | Stop following |
| `/duel Name` (or `/challenge Name`) | Challenge another player to a battle |

## Voice

Voice is off until you turn it on in **Database › Online › Voice**. Nearby players then hear each other from where their characters stand, and each 3D character's mouth moves with the sound.

| Field | Default | What it does |
| --- | --- | --- |
| **Players can speak as their characters** | Off | Turns voice on for the project |
| **Speaking** | Hold a key to speak | Or **Microphone stays open** |
| **Voice key** | V | |
| **Hearing range, in tiles** | 20 | 5 to 100 |
| **Who can use voice** | Everyone | Or signed-in players only |
| **Connection servers** | A public Google STUN server | One per line. Add a TURN server as `turn:host:port user password` to reach players whose home router would block a direct call |

For a player:

- The voice key asks for the microphone and turns voice on. After that, they hold the key to speak, or the microphone stays open if the project chose that.
- The line in the corner shows which, and how many players can hear. Both players must have voice on and be in range.
- `/voice off` ends voice. `/block Name` ends a call and refuses new ones.

How it sounds and looks:

- Each player connects to the eight nearest speakers within hearing range. Volume falls off with distance, and sound pans left or right by position.
- Live loudness and pitch drive the same mouth shapes that a Show Text uses, on the same rig. A character speaking in a Show Text keeps that mouth movement until the message ends.
- On a 2D map, or on a model without mouth shapes, a ♪ appears beside the speaker's name.

Audio goes directly between players over WebRTC. The server only passes each pair's connection offer, at most once a second, and only for players who have voice on, so voice adds almost no load to it.

**Privacy.** A direct call shows each player the other's internet address. Nobody connects until they press the voice key, and the setting's help text in the editor says so. The default connection server sees that two players are connecting but carries no sound.

## Parties

Type `/invite Name` in chat. The other player is asked on screen and can accept or decline.

- A party has up to eight players and a leader. Its members are listed in the corner of the screen, and `[Party]` appears on their names.
- Everyone keeps their own game, actors and save.
- **Party switches** and **Party variables** reach the other members within a few seconds, through the ordinary `setValue`. The last change to arrive stands. The Demo shares switch 13 and variable 16 this way.
- `/follow` walks after the leader, and `/follow Name` after anyone in the party, across maps too. `/stop` or walking by hand ends it. Events and battles only pause it.
- A party member in a battle is the first choice offered to anyone else in the party who comes near it.

## Shared battles

A battle belongs to the player whose game started it: that game **hosts** it. Other players nearby can join, fight against the host, or watch. The host's game rolls every hit and moves every enemy; the other games mirror it. Two games rolling separately would disagree, and the server runs no game logic.

The same rules apply in every battle mode:

- **Rewards stay personal.** Each game applies its own experience, gold and event results. Only the host's events run in the battle.
- **Saving is off during a shared battle**, since half of it is on another machine. Where the player stands is still recorded.
- **The host's screen can hold the battle.** A message on the host's screen holds a shared Tactical or Classic battle until the host answers it; an Action or First Person battle carries on. The host's menu pauses a shared battle for everyone.
- **Fighting another player:** join their battle on the other side, or challenge them with `/duel Name`. If they accept, the challenger's game starts a battle on the map, in the mode the map or game uses (Tactical where that would be Classic), and waits up to a minute for the other player to arrive.

### Tactical battles

Walking within 12 tiles of a Tactical battle offers:

- **Join _name_'s side**, **Join the enemies**, **Fight for myself**, **Watch** or **Retreat**.
- **Join _friend_** first, if a party member is in it.

The question is asked once, until the player has gone 20 tiles away.

- **Guests** run the same battle screen with no AI, turn queue or battle events of their own. They play what the host reports: moves, actions with their results already rolled, and corrections to the numbers. On a guest's turn the normal menus work, and the chosen order goes to the host. The guest's units are their real party, so wounds last after the battle.
- **On the host,** a guest's actors are units built from a copy of their stats. The host waits for their orders and takes orders only from the player whose units they are. After 90 seconds without orders, those units act on their own. A player who joins gets a turn before the round ends.
- **Sides** are team names, so someone fighting for themselves is a third side with its own turn. On each player's screen, every side but their own wears the enemy color.
- **Ending.** With other players in it, a Defeat All battle lasts until one side stands, even if the host's party falls. Other goals end as they would alone. A guest who leaves is removed.
- **When the host leaves,** the lowest-numbered player left in the battle takes it over after about 12 to 20 seconds. Their game already holds every unit, so it starts deciding from the next round. The leaving host's units go with them. If only watchers remain, the battle ends.
- **Vehicles.** A player who joins while riding stays aboard, with the vehicle's move range. Everyone sees the vehicle, and attacking with it works.

### Classic battles

Coming near a Classic battle offers **Join _name_'s side**, **Fight _name_** or **Retreat**, since its screen has only two sides.

- **Joining the host's side:** each game adds the other's actors to its party for the battle as temporary actors, and both face the same troop.
- **Fighting the host:** each player sees the other's party in the troop, wearing their character. The host's monsters fight on the host's side, so the challenger's screen does not show them; their actions appear in the battle log.
- **Turns:** the host's game decides when an order is needed, whichever battle system the project uses. A guest's game always runs turn by turn. After 60 seconds without orders, a player's battler guards.
- **Ending:** a shared Classic battle never leads to Game Over. When fighting the host, one side's win is the other's loss. If the host leaves, the battle ends as an escape for the guests.
- Other players' numbers come from a copy of their stats, kept until the battle ends.

A Classic battle cannot be watched, because its screen is built around a party.

### Action and First Person battles

Coming near one offers the same choices as a Tactical battle, **Watch** included. A player joins as their party leader alone.

- **Each player moves on their own game.** Their unit stands on their character, so enemies chase it and shots stop on it.
- **The host runs the enemies.** Guests see them move from ten reports a second.
- **A guest's own weapon decides what it hit,** because a shooter should hit what they saw. The guest's game reports the hit to the host, which rolls the damage and tells everyone. The host accepts shots and hits only for the sender's own unit and holds a shot's numbers to what a weapon can have.
- **Guard and dodge** are reported as they start, so they count on the host.
- Riders are taken off their vehicles as the battle starts, as in single player.

These battles need [Engine mode](#engine-mode) to play well. Without it, players read the battle's messages about three times a second, which works but feels slow.

### Watching

**Watch** shows a Tactical, Action or First Person battle from the host's side, with no units of your own. Cancel leaves.

## What each player has to themselves

Most of the Database and most event commands work as in single player, separately for each player. Check this list when designing an online game.

| Feature | Online |
| --- | --- |
| Actors, party, levels, items, gold, equipment, skills | Each player's own. There is no trading between players |
| Switches, variables, self switches | Each player's own, unless listed as world or party values, or marked `<world>` |
| Event pages, Erase Event, Transfer Player, Show Text, choices | Run on the game of the player who triggered them |
| NPC movement, weather, tint, timers, music | Each player's own. Two players can see the same NPC in different places |
| Random encounters, Battle Processing | The player's own battle, which others nearby can join |
| Troop and battle event pages | Run only on the host's game; other players see the results |
| Experience, gold and drops from a battle | Each player gains them on their own game |
| Game Over | The player gets up where they last entered a map, fully recovered, if **Get up after a defeat** is on. Otherwise the title screen, which signs them out |
| Save in the menu | Also saves to the server for an account, so **Wake up** finds it |
| Shop, Name Input, menus | Pause only that player's game. In a shared battle, the host's menu pauses the battle for everyone |

Other players are not events. They do not appear in `$gameMap.events()`, so event commands and Conditional Branches cannot see them, and a Show Text cannot name them. See [In the running game](#in-the-running-game).

What other players see of you: position, facing, walking, chat, shared values, what you ride and whether you are in a battle. Jump height, followers, events and the battles themselves are not sent; battles are shared by joining them. Another player's vehicle is a model that follows them, turning in four directions, with the rider upright on it.

## Character Creation

**Database › Character Creation** lets players choose a character or build their own 3D character in the game. It works in single-player and online games. Its settings are kept in `data/ReactorCharacters.json`, which exists only once you change something; without it, a game plays its actors as authored.

| Field | What it does |
| --- | --- |
| **How players get their character** | **Off: play the project's actors**, **Choose from a list of characters**, or **Build a character with sliders** |
| **When players get their character** | **As a new game starts**, or **When an event calls it**: see [After an intro](#after-an-intro) |
| **Screen title** | The creator screen's title |
| **Ask for a name**, **Longest name** | Whether the player names their character, and the longest name (1 to 24, default 16) |
| **Characters to choose from** | The actors to choose from. With none ticked, players choose from the starting party. A built character plays as the first of them, with that actor's class and stats |
| **What players can change** | **Body**, **Face**, **Hair**, **Outfit**, **Colors**, **Extreme proportions** and **Anatomical detail**, plus **Species** (human only, or all species) |
| **Model quality** | **Standard** (smaller and faster, about 11 MB) or **High** (more detail, larger files) |

**Anatomical detail** is off by default. Unless a project allows it, characters start dressed and stay dressed, and the server refuses undressed ones. Player characters are 18 or older in every project.

### The creator screen

The creator is a menu scene built from game windows: tabs, a list of controls, and the 3D view in a window frame. It uses the project's window skin and font, follows anything a plugin changes about windows, and works with keyboard, gamepad, mouse and touch.

- **Left** and **Right** move a slider (hold **Shift** for fine steps) or step through a list.
- **OK** opens a whole list or a color.
- **Q** and **W** change tabs.
- Drag a slider's bar to set it, or drag the character to turn it.
- A name is typed on the project's own Name Input screen.
- A character starts in everyday clothes, even where a project allows anatomical detail.
- **Back** warns once before leaving a character behind.
- **Done** takes the character's portrait from the 3D view. That portrait replaces the actor's face in every window and is saved with the character. It is one neutral face, not a set of expressions.

### How a built character is stored

1. The game builds the character in the background, using the same modules as the editor's Character Builder (the Forge).
2. **Done** packs the model, its motions, rig and recipe into one file.
3. A single-player game keeps that file on the player's machine (`save/characters/` on desktop, IndexedDB in a browser), linked from the save file.
4. An online game also uploads it to the server in 1 MB pieces, so a host's upload limit does not matter. The server checks it and stores it under a hash of its contents. Everyone who meets that player downloads it once.

Players upload finished models, not recipes, so only the player creating a character pays the cost of building it. A package is about 11–12 MB, about 9 MB compressed for download.

A build copies the Forge's files into the game's `reactor-builder/` folder (about 36 MB), so a Forge update reaches games at their next build. Only players creating a character load them, and a game that does not build characters ships none of it. For playtests, the editor copies the same files into the project's `reactor-builder/` folder when the Forge has changed, because a game can only start a background worker from its own folder. Builds leave that folder out and copy fresh files instead.

### After an intro

To show an intro before players create their character:

1. Set **When players get their character** to **When an event calls it**.
2. Put the **Character Creation** event command (on the **Reactor** tab) where the intro hands over.

Until then, the player is the first actor. In an online game, sign-in still comes first, because New Game is when a player's account is needed; the map and its intro follow.

| Option | What it does |
| --- | --- |
| **Only if the player has no character yet** | Skips the creator for someone who already has a character, such as a returning account, so a replayed intro does not ask twice |
| **The player must finish it** | Removes the way back, for an intro that cannot continue without a character |
| **Switch set when it ends** | On if the player has their character, off if they backed out, so the event can branch |

The same command with none of these options works as a mirror, barber or tailor.

## The admin page

Open `https://<your site>/reactor-online/admin`, or `admin.php` on a host that does not rewrite addresses. Its password is printed once, in the build log of the first deploy to a folder. It is kept only on the server, in `reactor-online/config.php` (the `adminKey` line), and never in the project, because anything in a project reaches every player.

The page uses the theme you deployed with and the editor's 18 languages; pick one from the menu in its header. It starts in your browser's language. Anything that cannot be undone asks first.

| Tab | What you can do |
| --- | --- |
| **Overview** | See who is playing now, with **Message**, **Remove** and **Ban** for each. Counts of players (against the most allowed), accounts and stored characters, and whether the server runs Engine or Lite |
| **Accounts** | See when each account was made, when it last played and on which map, and its character. **Reset password** (the new one is shown once), **Ban** or **Unban**, **Remove character** (the account and its progress stay; a new character is made at the next sign-in), **Delete** |
| **Characters** | Every stored character with its size, date and who uses it. Delete characters nobody uses (no account, and no guest playing now), one at a time or all at once |
| **Chat** | Read chat live. Write to everyone, or to one player chosen from a searchable list. An account reads it at once if playing, otherwise when it next plays; a guest only while connected. **Remove** takes a line down for everyone |
| **Bans** | Banned addresses, each with **Lift ban**. Banning a player bans their account and their address |
| **Settings** | The rules the server enforces, read only. Change them in **Database › Online** and deploy again |

## Engine mode

By default the server is plain PHP, and games ask it for news several times a second (polling). This is **Lite** mode and runs on any PHP host. Where the host allows it, the server also starts a small Node.js program, the **Engine**, and games connect to it over a WebSocket. Updates are then pushed as they happen, and the server can check movement.

The game picks the best mode it can reach; nobody has to choose. Engine and Lite players share one world, and any failure leaves a game on polling.

| Mode | Needs | What it adds |
| --- | --- | --- |
| **Lite** | Any PHP host | Accounts, saves, chat, positions, shared values, parties, battles, voice |
| **Engine** | PHP that can start Node.js, and a WebSocket proxy | Pushed updates, movement checks, one writer for shared values, and fast messages for real-time battles |

### Turning on Engine mode

The Engine is `reactor-online/engine.cjs`. It has no dependencies, so a deploy is still one folder. PHP starts it as the site's own user, on a local port, when a player joins. It stops after ten minutes with nobody connected.

Games reach it at `wss://<site>/reactor-online/ws`. The folder's `.htaccess` passes that address to the Engine when Apache's `mod_proxy_wstunnel` is on, so no port needs opening. To turn it on, once, as root on an Apache server:

```sh
a2enmod proxy_wstunnel && systemctl restart apache2
```

The host also needs Node.js where the server looks for it: `/usr/bin/node`, `/usr/local/bin/node`, `/usr/bin/nodejs` or `/opt/homebrew/bin/node`. On Debian, `apt install nodejs` puts it at `/usr/bin/node`.

**Deploy again after turning it on.** If no game reaches the Engine, it stops after two minutes, leaves an `engine.unreached` file, and is not started again until the next deploy.

To keep every game on Lite, untick **Database › Online › Fast connection › Use a fast connection where the host allows it**.

### How the Engine works with Lite

- **Mixed players.** The Engine writes its players into the server's position files every 200 ms and reads the polling players from them, so each sees the other as usual.
- **Rebuilds.** Each deploy changes a stamp, and the next player to join replaces a running Engine with the new one.
- **Shared values.** While it runs, the Engine is the only writer of shared switches and variables, and PHP passes polling players' changes to it. If PHP has to write them itself, the Engine adopts that write.
- **Updates.** The Engine sends to each player 15 times a second by default (**Updates per second, fast connection**, 5 to 30), and each player sees at most 64 neighbours. A connection that is backed up skips an update rather than being cut off.
- **Battle messages.** Real-time battles pass their messages through the Engine. Each sender may send up to 256 KB a second.

### Movement checks

**Server checks movement** refuses moves a player's game could not have made. A refused move is passed to nobody, and the player is put back.

| Setting | What it checks |
| --- | --- |
| **Off** | Nothing |
| **Speed** (default) | Speed, against **Fastest speed, in tiles per second** (16). It is a budget in tiles, so many small reports cannot add up to a jump. Raise it if a vehicle or plugin moves players faster |
| **Speed and walls** | Speed, and walls from a passability grid baked at deploy from the tileset's passage settings. The grid is ignored while a player jumps, rides, is moved by a route or walks through things |

Use **Speed and walls** only if no plugin changes where players can walk, since the grid cannot see a plugin's rules.

Only the player's own game runs its events, so the server cannot tell a real Transfer Player from a claimed one. It limits transfers to one a second.

## How the server works

This section is reference for planning and debugging.

### In the running game

The local player is `$gamePlayer`, `$gameParty` and `$gameActors`, as in single player, restored from their own save. Every other player is a `Game_RemotePlayer`: a drawn character with a name and a model, and no battler, party or events. In a shared battle, another player's actors also stand as units, with a copy of their stats.

Remote characters move smoothly. Each report carries the sender's clock, so a watcher replays the walk as it happened, about 400 ms behind. After a stall, a character hurries to catch up at up to 13 tiles a second instead of jumping. Only a move no runner could make, or falling more than 12 tiles behind, is shown at once.

### Where players' data lives

All of these are in the server's data folder.

| What | File | Lasts |
| --- | --- | --- |
| Account: name, password hash, character's name, actor and model | `accounts/<hash of name>.json` | Until removed |
| Progress: the whole game's save | `accounts/<hash>.save`, the previous one in `.save.bak` | Replaced each save |
| Where the player stopped | `accounts/<hash>.wake`, and `sleep/m<map>/` for others to see | Replaced every 5 seconds |
| Built character | `models/<hash of contents>.rrch` | Shared by content |
| Who is online: slot, name, actor, model, ride, battle | `names.json` | Until the slot is reused |
| Each slot's current visit | `nonce.bin` | Until the slot is reused |
| Parties and invitations | `parties.json` | Until the party empties |
| Running battles and their messages | `battles.json`, `battles/<id>.log` | Removed 5 minutes after they stop |
| Positions | `p2m<map>.bin`, one file per map | About 5 seconds |
| Shared switches and variables | `world.json` | Until changed |

### Security

- **The server checks what clients send:** character recipes and packages, moves (with the Engine), chat rules and admin actions. A value that is not valid JSON is refused rather than written over a good file.
- **A token is good for one visit.** Joining gives the player's slot a new token. Once a player is removed, or signs in elsewhere, everything their old token asks is refused.
- **Uploads** are stored by hash, never where PHP would run them, and outside the web root where the host allows.
- **No code is pushed to players.** The server sends no events or scripts; other games only receive shared values, which they apply through `setValue`.

### Capacity

These figures are from load tests on a strong dedicated server (an AMD EPYC 7401P) with bots on one map. A budget shared host or a small VPS will hold fewer.

- **Lite** handled 200 players at 5 updates a second with no errors (median request under 1 ms). At 400 players it failed: the limit was about 1,400 requests a second.
- **Engine-style server:** a prototype server with the same design handled about 2,000 players on one map, using about 150 MB of memory and 4.4 KB/s of traffic per player. The Engine itself has not been load tested.
- Players see only those near them, so traffic per player stays flat as a world grows.
- Crowds of custom 3D characters have not been load tested. A built character is about 40,000–80,000 triangles, so busy maps will need lighter models.

## Limits

- Built characters are 3D models. On a 2D map, a player shows the actor's own sprite.
- The creator's labels are in English. A project whose menus are custom [User Interfaces](DESIGN-USER-INTERFACES.md) gets the same window skin and font in the creator, but not their layout.
- Without an account, a character lives on one device; a player on a new device starts again.
- The server checks a character's recipe and that the file is a self-contained model. It cannot prove the model matches the recipe, so a modified game could upload a different model.
- In Lite mode the server trusts positions sent by games. The Engine checks speed and walls, but nothing can prove a save or a transfer without game logic running on the server.
- A modified game could claim hits it did not make in Action and First Person battles.
- A remote character stands on the ground beneath them, so someone on a roof can appear at street level.
- Without Engine mode, Action and First Person battles play poorly when shared.
- In a shared Tactical battle, blows aimed at a guest's vehicle land on the rider; the host does not track that vehicle's HP. Mounting or dismounting partway through a shared battle is untested.
- Without a TURN server, voice may not connect between players behind some home routers (about [10–25% of connections](https://getstream.io/resources/projects/webrtc/advanced/stun-turn/) need a relay). Those players are retried every 20 seconds.
- Each player hears at most eight speakers. A crowd of hundreds in one place would need a media server. There is mute, block and hold-to-talk, but no way to report a player.
- A character saved by an early version may have no mouth shapes until it is built again.
- Hosts differ in whether they allow `mod_proxy_wstunnel` and starting Node.js. Lite works without either.

## Planned

Nothing in this part is built yet, unless it says so.

RPG Reactor is open source and built for creators who run their own worlds. The plan is one foundation for online play, collaboration, live editing and an admin's "god mode": a **project server** and a **stream of changes**. An editor, a running game and a remote player would all be clients of the same server, and god mode would be an editor and a player connected at once.

### Collaboration

Several authors working on one project at once, without corrupting its JSON:

- **Sync per record:** one actor, one event, one map region at a time, merged against a common base when saving.
- **Presence and soft locks:** see who is where and who is editing what. Two people changing different fields of one record merge; the same field asks.
- **The server validates and writes atomically,** so JSON cannot be corrupted, and keeps a history for rollback.
- **Assets stored by content hash,** so only changed files move. Deploys already work this way, one way and for one author.
- **Collaborators are trusted like developers,** but changes that contain code (plugins, Script commands) need approval before they run.

It would work over plain HTTP, so Lite hosts could run it.

### Live editing and god mode

Today a playtest is a separate process with no link back to the editor. The same stream of changes would let edits to a map or event apply to the running game. That needs no server, so it comes first.

God mode is the same stream pointed at an online world: an admin signs in from the editor, sees players drawn on the map view in real time, and adds events.

### Player-built structures

Players could build their own structures in the shared world and set passwords on their doors. Accounts already give a building an owner, and shared values give every player the same state. It still needs:

- the 3D Build tools inside the game;
- building rules set per project: where, how much and what;
- structures stored on the server so every game loads them;
- door locks checked by the server, with a password step like accounts have.

### Group generation

Generating a set of characters with a shared look for a town, tribe or people is built: see **Character Groups** in the [Character Builder guide](CHARACTER-BUILDER.md). It uses the standard generator with ranges you set for species, body shapes, ages, clothing and colors.

Placing a group on a map is not built yet. Many unique models on one map has the same cost as a crowded online world, so lighter versions of the models would help both.

### Server growth

- **Game logic on the server:** a third mode that runs shared events on the server and can prove what a player did.
- **One worker per map,** so capacity grows with the server's cores.
- **Hosting from your own PC,** for a LAN game, with an option for a home machine to connect out to a small relay on any web server so nobody needs port forwarding.
- **WebTransport,** behind the same message layer, when it is worth adding.
