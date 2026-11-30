# RPG Reactor 0.99.8

## Highlights

Every human in the Character Builder has a new face, made from real average faces and shaped by the sliders you already know. Flying vehicles really fly: lift the sample project's Shuttle off the lake, climb through the clouds into orbit, and fight enemy craft in dogfights with a Flight HUD and a 3D radar. The Shuttle also fights in Tactical battles without landing, and your party can stand on top of it. The Prop Builder makes planets, stars and asteroids, games can show RPG Reactor's own words in their own language, saves move to RPG Reactor's own .rrsave files, and contributors added damage over time that carries an element and music played from a plan.

## Pictures

![New human faces](../media/releases/0.99.8/01-new-faces.jpg)

Every human in the Character Builder has a new head made from real average faces. Face sliders, people, age and build still shape it, and hair and beards grow on it.

![Planets in the Prop Builder](../media/releases/0.99.8/02-prop-builder-space.jpg)

Prop Builder › Space makes planets, gas giants, stars, moons, asteroids and cloud banks, each with its own sliders.

![Flying the Shuttle](../media/releases/0.99.8/03-flying-the-shuttle.jpg)

Flying vehicles really fly: lift off from the lake and steer with the mouse, with the new Flight HUD and its 3D radar.

![Above the clouds](../media/releases/0.99.8/04-above-the-clouds.jpg)

The sample project's Shuttle climbs through Sky, a map of clouds, on its way to Orbit, with no fade between the maps.

![A dogfight in orbit](../media/releases/0.99.8/05-dogfight.jpg)

An enemy craft that takes off to fight starts an Action battle: its health over it, your guns and their rounds on the right.

![Shot down](../media/releases/0.99.8/06-shot-down.jpg)

Shoot every enemy craft down to win the battle.

![Aircraft in Tactical battles](../media/releases/0.99.8/07-aircraft-in-tactical.jpg)

The Shuttle fights in a Tactical battle without landing, firing its guns at a target below.

![Standing on a big vehicle](../media/releases/0.99.8/08-standing-on-the-shuttle.jpg)

Grapple up onto a large vehicle in a Tactical battle and ride along on top of it as it flies and turns.

## New

- **New human faces:** every human in the Character Builder now has a whole new head, made from real average faces, in place of the old one. Face sliders, people, age and build still shape it; hair, brows, lashes, beards and moustaches grow on it; it blinks, talks and makes every expression with real teeth and tongue; and freckles, stubble, makeup and lipstick show on it.
- **Faster Character Builder:** a new or changed character is ready about a third sooner, its pictures painted on several processor cores at once. A chibi sprite sheet no longer freezes the editor while its chibi copy is made, and the next sheet of the same character starts at once.
- **Prop Builder › Space:** Glow for planets, gas giants, moons, asteroids and cloud banks (a strength and a color; city lights and lava keep glowing); a custom picture for a star; Randomize's Everything can change a planet's type (a Type box of its own).
- **Stand on a big vehicle in Tactical battles:** the top of a vehicle at least two cells across both ways, such as the Shuttle, is a place to stand, parked or flying. Grapple up to its edge, or climb on where it sits low; whoever is up there rides along as it flies and turns, and can fight from the roof. Stepping off is a fall; if the vehicle is wrecked, everyone on it falls.
- **Asteroid collisions:** flying into an asteroid or a planet now stops you and damages your ship, more the faster you hit it; a graze does little. Shots stop on rocks, and enemy ships steer around them.
- **Tactical zoom:** the mouse wheel zooms a Tactical battle in any phase, closer and further than before, and the camera stands back to show a large unit such as the Shuttle whole while it acts.
- **Flying guns feel like a rifle:** the Flight HUD's aim cursor now opens to your guns' spread, turns red over an enemy craft, shows hit and kill markers and a reload ring, and a new Weapons panel shows each weapon with its rounds left and its reload (two guns of one weapon show once, as ×2).
- **Flight HUD and a 3D radar:** flying a vehicle now shows its own HUD, made in **Database › User Interfaces** like any other: the aim reticle, the hull, speed, throttle and height, marks over enemy craft with their health and distance, arrows to those off screen, a lead mark, and a radar that shows craft above and below you as a tilted disc, a globe or a flat scope, with the map's edges and the ways up and down. The Action, First Person and Flight HUDs are listed in the sample project's User Interfaces with their default layouts, ready to change.
- **Aircraft in Tactical battles:** the Shuttle now fights in a Tactical battle without getting off. It flies over houses and walls, climbs or comes down a step at a time (the level key picks the height), and fires its guns at targets below from up there; blows from beside cannot reach it while it flies high.
- **Planets, stars and asteroids in the Prop Builder:** a new Space section makes planets (Earth-like, ocean, desert, ice, lava, barren, toxic and gas giants) with sliders for seas, continents, mountains, polar caps, craters, city lights, clouds, a glowing atmosphere and rings, or wrapped in your own picture, plus glowing stars, cratered moons, asteroids and asteroid fields, and cloud banks to fly through.
- **Dogfights are battles:** an enemy craft that takes off to fight you starts an Action battle on the map, with the battle's damage numbers, rewards and Win, Escape and Lose branches. Shoot every enemy craft down to win; fly well away from them, or off the map, to escape; if your craft is shot down it blows up and the battle is lost (Game Over, unless the battle can be lost). Flying vehicles no longer pass through each other: they bump apart and both take damage by how hard they hit.
- **Vehicle weapons:** a flying vehicle's guns are the weapons you equip on it in **Database › Vehicles**, set up on the weapon's own page (fire rate, magazine, reload, range, sound), mounted on hardpoints you place on its 3D model. An enemy craft is a vehicle event set to fight on the enemy side, with the enemy that pilots it. The sample Shuttle carries two Railgun Cannons.
- **Space:** the Shuttle in the sample project flies up from Open Road: Lake through **Sky**, a map of clouds, into **Orbit**, over a planet among asteroids, and back down, with no fade between them. A map set over another can be marked **Open sky** in **Map Properties › Beyond the Border › Above and Below**: the other map is drawn whole and flown into without a break. A map can also have no ground (a sky), and on such a map a model can be placed below height 0. Flying vehicles now steer as space games do: the mouse moves an aim cursor and the ship turns smoothly toward it, banking into turns and rolling level when you let go. A map can be set in space: no gravity, no ground, no ceiling.
- **Passengers:** your party's followers sit in a vehicle's other seats while you drive or fly it, instead of vanishing. Seats are added and moved in **Database › 3D Models › Rig › Vehicle rider**, and vehicles from the Prop Builder come with theirs (the hover transport and shuttle seat a pilot and their passengers).
- **Flying vehicles really fly:** with the camera behind it, a flying vehicle such as the shuttle hovers and lifts off, then flies like an aircraft once it has speed: W opens the throttle and S brakes (and backs away while hovering), the mouse steers, A and D roll it, Space rises and Ctrl comes down, and a bank turns it; a controller works too (triggers for the throttle, the sticks to fly). Loops and barrel rolls work, diving gains speed, it flies on into the next map over a border, as vehicles drive on, and it lands where you set it down gently. **Database › Vehicles** sets how high it may climb, how fast it turns and rolls, and which way Up moves the nose. With the camera looking down, Space and Ctrl raise and lower it.
- **RPG Reactor's own save files:** games now save as `.rrsave` instead of RPG Maker MZ's `.rmmzsave`. Existing saves still load, and each moves to the new name the next time that slot is saved. Games made in RPG Maker MV keep their `.rpgsave` files, and plugins that choose their own save names (such as VisuStella's Save Core) keep them.
- **Your game in its own language:** a new **Game Language** in **Database › Terms** sets the language of RPG Reactor's own screens in your game: signing in and chat online, the character creator, the options and quest log it adds, map battles, the victory screen and the server's messages to players, in all 18 languages. **RPG Reactor's Words** on the same page lists them, with a field to write your own.
- **Editor settings in Steam Cloud:** in the Steam version, your theme, language, Options and tool choices follow you to any computer you sign in on. Projects stay where you keep them.
- **Steam Cloud saves for your game:** "Putting your game on Steam" now shows how to keep your players' saves in Steam Cloud, with no change to the game.
- **Plugins on the Steam Workshop:** share a single game plugin or editor plugin from the Forge's Steam Workshop page, without sharing a whole project. A plugin you subscribe to is added to your project turned off, so you decide when it runs.
- **Workshop uploads show their progress and can use your own picture:** a progress bar shows each step of an upload, and every item can go up with a picture you choose instead of the default.
- **Smaller editor packages:** Build → Deploy Editor can leave out the Demo project (new projects then start from the blank project), and a Minimal package can leave out NW.js entirely, with a note saying which version to download and where to put it.
- **A getting-started tutorial:** a short walkthrough from a new project to a painted map, a character who talks, and a playtest (contributed by avaldivieso-meraki).
- **Treasure chests wait for room:** a new **Can Receive** condition asks whether the party has space for an item before a chest gives it, so a full bag no longer swallows the reward. Treasure chests made with the quick event check it for you (contributed by Xehanort88).
- **Damage over time with an element:** a state's damage over time (Poison, Burn, Bleed) can carry elements, set in **Database › States › Slip Damage Elements**. A fire-immune enemy no longer burns, one that absorbs Fire is healed by Burn, and an element plugin's rules apply to it as they do to a skill (contributed by Xehanort88).
- **Music plans:** a game can play music put together from many short files, as a music tool exported it, with every join landing exactly on time: `AudioManager.playBgmPlan(folder)` plays the plan in `audio/<folder>/plan.json` (contributed by Xehanort88).
- **HDR effects:** an HDR effect can play an ordinary companion effect beside it, and its bloom and colour grade can change over the course of the effect (contributed by Xehanort88).
- **HDR settings in the Database:** an HDR effect's bloom, its twin and its companion can be changed in **Database › Animations**, with the preview following each change before you save. The settings belong to the effect, so the page lists every animation that shares them.

## Fixes

- **Exclude unused files keeps a music plan's files:** a build with Exclude unused files no longer leaves out the pieces a music plan plays, which stopped the game on the Retry screen; a plan nothing plays is left out whole (contributed by Xehanort88).
- **Prop Builder › Space:** a planet's Ocean at 100% now paints a world of water (it showed none); a big star or planet no longer vanishes as its Diameter grows; at a Picture size of 4096 × 2048, Randomize shows the new body within a second at a smaller picture and the full one when it is ready (it took up to fifteen seconds); cloud banks no longer show flat discs seen along their plane, in the builder and in the game.
- **Aircraft in Tactical battles:** a flying vehicle now turns in the air with Left and Right and is drawn facing the way you chose (it used to refuse most turns and keep facing one way). Blows from beside no longer reach it while it flies high. Its guns' shot is seen leaving its muzzles, and a large shooter's long shot is filmed from the side, shooter and target in one picture, instead of from inside its hull. While a flyer moves, a hint says which key changes its height, and the mouse wheel with that key held goes up or down.
- **Attack while riding:** the two attacks of one who rides an armed vehicle say whose each is ("Fleagus: Short Sword", "Shuttle: Railgun Cannons"), also with a plugin that draws the skill list its own way.
- **Doors** open only for someone at their level: walking on a roof or flying over a house no longer opens the doors below.
- **Walls through roofs** when a Tactical battle's view is zoomed far out are gone.
- **Flying guns fire where you aim:** a vehicle's guns now follow the aim cursor across its whole reach. Before, they turned only a little, and with the cursor much off the middle of the screen they fired straight ahead. Shots also go straight along the line you aim instead of being bent toward the nose by your ship's speed, and an enemy ship under the cursor is aimed at where it is.
- **Board a parked aircraft in a Tactical battle:** a party member standing beside a parked Shuttle now has **Mount**, as beside a motorcycle, and flies from then on. **Dismount** in the air sets the craft down on the ground under it first, and a party member other than the leader still flying when the battle ends lands and gets off.
- **The map's name no longer covers the battle's objective:** in Action, First Person and Flight HUDs the objective (and, on narrow screens, the target panel) sits under the map name shown as you enter a map.
- **Database › Vehicles is more compact:** its numbers sit side by side in rows instead of one wide field a row.
- **Flying vehicles' camera:** in space it no longer jumps far above the ship, it rides further back behind a large ship, and **Database › Vehicles** has a **Camera distance** to set how far. The editor shows a vehicle facing the way it faces in the game.
- **Large 3D maps open in the editor:** a 3D map larger than 200 by 200 (up to the 512 by 512 the Map Properties allow) shows in the 3D view instead of a message that it is too large.
- **3D Models preview and rider rig:** spinning parts such as a hover transport's fans turn in place in **Database › 3D Models**, as they do in the game. The Rig panel is tidier: a vehicle's rider points move with drag arrows (inside a closed cabin too), with compact X/Y/Z fields and a **Mirror sides** box to move each point on its own, the vehicle drawn see-through, passenger seats you can add for a vehicle that seats more than one, and hardpoints that say where a vehicle's weapon is mounted.
- **The Database on a 1080p screen:** the list of pages down the left side fits without a scrollbar, and the Animations page's titles are larger, with the same banded headers as the rest of the Database.

- **The editor in your language, all of it:** the Build and Deploy Editor logs, the import log for RPG Maker 2000/2003/XP/VX projects, the motion library's names, the troop battle-mode notes, the Interface designer's stock part names, and a few Forge and Media Surface hints were still in English in every language. Two text-code help lines were too, from a typing slip in the translations. The font preview also shows a sample in your language.
- **Vehicles face the way you mark them:** the front, back, left and right you mark when choosing a vehicle's model in **Database › Vehicles** are kept, and the vehicle travels nose first.
- **A vehicle's new model shows straight away:** choosing another model on the Vehicles page (or any 3D model in the Database) shows it at once, instead of the old one until the Database was closed.
- **A rider's seat inside a cabin:** in **3D Models › Rig › Vehicle rider**, the seat, grips and footrests stay at their own depth as you drag them, so they can be placed inside a closed cabin. Shift-drag moves a point through the body, Alt-drag moves one side only, and the chosen point's position can be typed.
- **Pictures and videos on moving parts stay put in the map editor:** a logo or screen attached to a swinging part of a model now moves with it in the 3D map view, as it already did in the database, instead of trailing a frame behind and sinking into the model.
- **Mirrors up close:** walking right up to a mirror wall (the sample project's Mirror Room) shows your reflection, instead of sky and a blurred floor.
- **Rooms of mirrors:** where two mirror walls meet, the corner no longer shows a black wedge that moved from wall to wall as the camera turned. Every mirror on screen now gets a sharp reflection, and so do the reflections inside it. On a fast screen, reflections move as smoothly as everything else instead of skipping behind. Standing right up to a mirror no longer smears or flickers, and in first person you and your followers stay in the mirror, even with your face to the glass. In first person your character faces where you look while walking or running sideways, and running along a mirror no longer pushes your face through it. The reflections deep inside a room of mirrors stay sharp and in place instead of showing blurred, oversized copies, from any angle: looking into a mirror at a slant no longer turns the room behind your reflection into a smeared blur. Your party walks and runs in the mirror as it does beside you, instead of sliding along without taking a step when it is behind you. The thin mirror faces beside a doorway reflect the room too, instead of a tall blurred figure, and a room with no sky no longer shows a strip of sky in its mirrors.
- **Water to one side of the view:** a pond or lake off to one side of the screen shows its reflection, instead of a blurred stand-in.
- **Hendrix HUD Designer:** games using it (such as Hendrix Action Combat v200) no longer stop on the first frame with "Cannot read properties of undefined (reading 'type')".
- **HD-2D, top-down and isometric cameras under a map above:** in a room with another map over it (the sample project's first Reactor room, under High Lake), these cameras showed the map above from over its ground instead of the room. The map above is now left out of the picture while the camera is over the room's ceiling, as the ceiling itself already is.
- **Large effects keep all their particles:** big Effekseer effects no longer silently lose particles when many play at once. The larger particle pool is only reserved once an effect actually plays (contributed by Xehanort88).
- **Action sequences on 2D battlers:** a battler lifted by a jump, float or leap stays lifted between frames, and **Wait for Animation** waits for the animation it names (contributed by Xehanort88).
- **Hover transports built in the Prop Builder:** the jet engines and lift fans no longer sink into the hull at any wing span or engine size. The lift fans hang in their own pods beside the hull, so their blades spin in full view, and every vehicle the Prop Builder makes now tells the game which end is its front, so a flying one no longer flies backwards. Save an existing hover transport again in the Prop Builder to get the fix.
