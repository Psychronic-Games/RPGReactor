# Battle modes and vehicles audit, 2026-12-03

The third area of the pre-release audit: Classic battles and the Battle Room, the layer under every battle on the map, Tactical, Action and First Person, and vehicles. Five read-only reviewers each read one slice; each finding was checked against the code before anything was changed. One finding (Action, the first below) was reproduced by its reviewer in a test world.

Nothing here was tried in the running game. The fixes are in runtime 20261203.11 and covered by `editor/tests/battle-audit.test.cjs` and the existing battle and vehicle tests.

## Fixed

**Action and First Person**

- **The player shooting across the map.** When an enemy's blow played on the player while a direction was held, the player took one step every frame, unseen, and slid to where that ended when the blow was over (8 tiles in 6 frames in the reviewer's run). The same after a knife swing whose pose outlasts it. A character the battle is animating now takes no step of its own.
- **A battle an event waits for** (Battle Processing, a waiting Start Battle on Map) ran at double speed while the fire button or OK was held, and had no jump, pull-up or step-up. Both fixed.
- **An enemy's item row** (Enemy Items) that hurts was played as the skill with the same number.
- **Guard** counts the Guard Effect of armor and states (it was a flat 40% of the blow).
- **A bystander** stands in the way of shots, as any other event's model does.
- **Formation from the pause menu** keeps each actor in its own body. It moved the leader to where a fallen member lay and stood that member up.

**Tactical**

- **After the blow that wins the battle** the player is no longer asked which way the unit faces.
- **Undo Move** is not offered after the leader's walk set off a map event (a trap, a pickup): the event could be run again.
- **Damage floors and "removed by walking" states** no longer hit the whole party for the leader's steps alone.
- **An enemy's weapon** (Enemy Equipment) gives it its reach, and its equipment its move bonus; **an enemy's item rows** are used.
- **A unit raised where another now stands** gets up on the nearest free cell (two units shared a cell).
- **A unit that decides for itself** considers every cell its move and its grapple reach.

**Every battle on the map**

- **A battle already won stays won** when a page run by the winning blow moves the party to another map. It became an escape: no rewards, If Escape run.
- **A "defeat this unit" goal** is met when that unit's event was erased (the boss that flees).
- **Aboard the boat, the ship or the airship** a battle is on the battle screen. A map battle started with the party still aboard, the leader a hidden rider on water.
- **A unit spawned before the battle** keeps its record's Move.
- **Start Battle on Map with a mode named** goes to the battle screen when On-Map Battles is off.
- **The battle music** is the map battle's own troop's, or the game's: it played the music of the last troop fought on the battle screen.
- **Battle Setup's check** counts Battle Processing as starting the map's battle, and no longer accepts a troop of Appear Halfway members only.

**Battle screen and action sequences**

- **A sequence's Defeat Battler or Change HP step** that fells an enemy makes it fall (it stood there, dead). A mending Change HP no longer raises the dead.
- **An enemy revived in a Battle Room** after an Ash, Ember, Wisp or Shatter collapse is visible again.
- **A sequence cancelled by a Force Action** inside a common event it called no longer carries on to its next hit.
- **A script error in a sequence step** lets the skill land as a plain one. It cost its MP and did nothing, every time.
- **Battle Log: Hide** in a sequence lasts until the sequence ends (it lasted one frame).
- **A troop set to Battle Room with no map chosen** keeps its battleback.
- **A room event's Change Parallax and Change Transparency** no longer reach the exploration map.

**Vehicles**

- **Getting out of the craft during a dogfight** is refused. It left a battle that could not be fought, won or escaped.
- **Get Off Reactor Vehicle with "instant" in the air** is refused: the party and craft were put straight on whatever was below.
- **Gather Followers** no longer waits for ever for followers riding vehicles of their own.
- **States and buffs on a party vehicle** count down and end with the battle. A stun on a tank lasted for the rest of the game.
- **A lost battle that goes on** mends the vehicle on the battle screen as it does on the map.
- **A game loaded and the battle retried** no longer treats the vehicle as already wrecked.
- **Riding over an open map border** is not refused at rows where the far edge has a blocked tile.

## Decided by the owner, 2026-12-03 (runtime 20261203.12)

Decisions 1 to 21 below were approved as recommended and are built. Decision 22 was approved after (enemies brought in for a battle leave the map when it ends, unless made to stay). Where what was built differs from the recommendation:

- **3.** In Action a confused or Auto Battle leader is played by the game until the state ends; no message says why. An actor with a permanent Auto Battle trait who leads is never controllable there, as in Tactical.
- **4.** A side's turn-end happens as its next turn begins, and a state put on a unit outside its own side's turn is not counted down the first time. So a one-turn stun costs one turn whichever side applies it. A three-turn poison put on your unit in the enemy's turn ticks four times. Initiative order is unchanged.
- **2.** Healing spells reflect too, as on the battle screen. A counter needs Attack not sealed, and the counterer turns to face the attacker. Substitute stays battle screen only; the Traits help now says where each works.
- **6.** A Support member helps friends within 2 tiles and does not walk to them; it revives and heals, no buffs. Following starts past 6 tiles and stops within 3.
- **8.** The D-pad cannot carry hotbar slots (the left stick reads as the same buttons). Default: Back is slot 1; L3 left unbound (owner: too easy to click); 2 to 8 bindable.
- **12.** Game Over comes about 2.5 seconds after the first explosion.
- **13.** With controls off a flying craft levels and eases to a hover, not a cruise: a cruise through a long message would fly into something.
- **14.** A craft with Step 0 still skims rises up to 0.75 while flying. A large craft lowered to the ground cannot taxi up a slope. It can still set down on a roof under its middle.
- **16.** A held enemy craft also neither chases nor shoots until the player has left its wake distance once.
- **17.** Parameters is hidden on the stock rows too.
- **19.** An old save's entry is dropped only when the record still starts on the same map.

Not seen in a running game yet: all of it. Tests: `battle-decisions-{action,core,flight,vehicles}.test.cjs`.

## The decisions

Written as what you would see, with my recommendation.

1. **The Victory interface after a battle on the map.** A project that makes its own Victory screen sees it after battle-screen battles only. After Tactical, Action and First Person battles the plain message lines show. **Recommended:** show the Victory interface there too.
2. **Counter Attack, Magic Reflection and Substitute never happen in battles on the map.** An actor with Counter Attack 100% never counters in Tactical or Action. **Recommended:** add reflection (the spell lands on its caster) in both, add counter-attacks in Tactical for a blow from an adjacent unit, and say on the trait rows what Action does not do.
3. **Confusion, Charm and Auto Battle on the map.** On the battle screen a confused battler attacks the wrong side. In Tactical such a unit is only taken from the player and then plays normally; in Action nothing changes at all. **Recommended:** make the unit attack the side its state names, in both.
4. **One-turn states in Tactical's Team turns.** An enemy stuns your unit: the stun ends at the end of that same round, before your unit's turn, so it costs nothing. Your stun on an enemy works. **Recommended:** a state lasts until its bearer's side comes round again.
5. **Enemy Appear and "Appear Halfway" members in battles on the map.** A troop page "Turn 2: Enemy Appear #3" brings reinforcements on the battle screen and nothing on the map. **Recommended:** make it spawn that member on the map.
6. **Party members in Action never heal, revive, buff or use items**, whatever their AI setting, and never follow the leader across a wide map. **Recommended:** a member set to Support heals or raises a friend who needs it, and idle members walk after the leader.
7. **A sealed Attack, or an attack skill that costs MP, does not stop or charge the player in Action**, though it does for party members and enemies. **Recommended:** the same rule for the player.
8. **A gamepad cannot use the hotbar in Action**, and the Controls page has no rows to bind it. Look speed and inverted look have no field either. **Recommended:** add the hotbar rows and the two look fields.
9. **Dodge while walking** gives the safe frames but no hop, because the hop is only taken from standing still. **Recommended:** hop from the cell the step ends on.
10. **Removing a party member during a battle on the map** puts the members after it into the wrong bodies. **Recommended:** fix.
11. **A battle "kept" across maps leaves its battle music playing** on a map with no music of its own, and the next battle then restores that battle music as "the map's". **Recommended:** fix.
12. **The player's craft destroyed while no battle is running** (flown into rocks in space) turns invisible and nothing ends. **Recommended:** Game Over, as when the party falls.
13. **A flying craft and events.** With the controls off (a message, a cutscene) a freely flying craft keeps turning toward where the aim cursor was left, at open throttle. Transfer Player's facing and a route's turns are ignored by it, and it keeps its throttle after a transfer. **Recommended:** hold it straight and level while the controls are off, and take the transfer's facing with the throttle closed.
14. **Collision of large craft.** The whole-body collision added this week covers free flight only. The other flying mode (an airship under a top-down camera) still tests the middle alone, so a 12-tile airship flies its sides through houses; and no flying body is tested for height, so a shuttle can set down through a hut under its belly. **Recommended:** one body test for both, with height.
15. **"Get off" in the air** lands only where the middle tile allows an airship to land, and gives up silently after a second and a half; lowering by hand has no such rule. **Recommended:** one landing rule for both, with the buzzer and "No room" when refused.
16. **A lost dogfight that the map lets continue** starts again within a second, over and over. **Recommended:** the enemy craft holds off until the player has been out of its reach once, as ground units do.
17. **Class, Level, Equipment, Traits and Skills on the Boat, Ship and Airship rows** of the Vehicles page are saved and never used: the party fights as if on foot. **Recommended:** hide those sections on the three stock rows.
18. **Handling fields that free flight ignores** (Turn circle, Coast, Lean, Jump) show for every vehicle; a Brake under 0.8 s flies as 0.8. **Recommended:** hide the unused rows for a free-flying craft and make the editor's minimum match.
19. **A parked Database vehicle is written into a save the first time its map is left**, so moving its start in the editor later does nothing for players with that save. **Recommended:** a vehicle nobody touched follows its record.
20. **A vehicle that arrives on a map can take the event number of a unit that stayed there**, or a number in the scenery range on a map with props (it is then cut away like a tree in the Tactical view). **Recommended:** number arriving vehicles below the scenery range and clear of staying units.
21. **Cinematic camera and Slow motion on kills** are hidden on the Battles card unless the game uses Tactical, but a Battle Room on Cinematic Cuts reads both. **Recommended:** always show them.

22. **Enemies brought in for a battle that are still standing when it ends stay on the map.** After escaping a random encounter in Tactical, the troop's enemies stand there as solid, idle events; each escaped encounter adds more, and on a "comes near" map they start a new battle when the party returns. An existing test says the living stay on purpose, so I left it (I had removed them, and took that back). **Recommended:** after an escape, enemies that came with a troop leave the map; units made by Spawn Unit stay only when "Stays on the map after the battle" is ticked, as the guide says.

## Left to do, no decision needed

- Done with the decisions: hardpoint weapon models on a craft seen before boarding; hotbar cooldowns and magazines per actor.
- **Initiative order:** a one-turn state on a unit that has already acted still ends at the round's end.
- **Online:** a craft destroyed outside a battle respawns the party aboard a destroyed craft.
- **Other players online** do not see a boat, ship or airship ride, and see a flown craft on the ground turned to four directions (for the online area of the audit).
- **Dead code:** `BattleRoomView.holdBoth`, an unreachable branch of the sequence adapter, a turn-order override nothing sets.

## Reported but not confirmed

- An Overwatch shot is fired without checking its cost.
- Set Terrain Cost seems to carry into later battles and other maps.
- Camera steps in a sequence do nothing in Action, though the guide reads as if they work in every on-map mode.
- An ally event unit backed by an actor outside the party that falls in an escaped battle stays at 0 HP for good.
- A load that reloads the map puts every event unit of a running battle back on its authored tile.
- `flightTick` has no water rule: a craft can probably be landed on a lake bed.

## For the performance pass

Work the reviewers saw repeated every frame, as a starting list (not measured):

- **Every map battle:** asking whether an event is starting walks every map event, several times a frame (`reactor_fight.js` `F.anyEventStarting`, through `isBusy`); `character(unit)` rebuilds the party's battle members for each follower on each call; `units()`, `unitAt` and `unit(id)` allocate or scan on each call.
- **Tactical:** every unit's position rehashed and every unit's bar projected each frame; the fallen looked up each frame; hull squares rebuilt each frame while a long body is in the battle.
- **Action:** the player's `canMove` runs `isBusy` (the event scan above) several times a frame; `playerUnit()` and `isActing` scan on each call; a running sequence copies every role's home pose each frame.
- **Battle Room:** each battler's model spec looked up and its screen position projected two or three times a frame; every material of every model walked each frame to mirror the sprite's look.
- **Vehicles:** the flight body test makes about 54 ground-height reads for a large craft, two to four times a tick, even hovering; every bolt is tested against every craft; a Tactical battle rebuilds a map of the vehicles' decks each frame.
