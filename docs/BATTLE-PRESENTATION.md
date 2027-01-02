# Battle Rooms and Action Sequences

A **Battle Room** is a map used as the 3D stage of a Classic battle: the party and the troop stand on it, and the battle camera moves through it. An **Action Sequence** is a list of visual steps (run up, swing, show an animation, land the hit, run home) that a skill, item, weapon, class, actor or enemy plays in battle. This page covers both: setting up rooms and their cameras, building sequences, assigning them, and how they work with battle plugins.

Both are optional. A troop without a room uses its battleback as usual, and a battler without a sequence plays the built-in action.

## Quick start: a battle in a room

1. Open **Database › Troops** and select a troop.
2. In **Battle Scene**, choose **Battle Room**, then choose the map with **Choose Map…**. In the Demo, map 004 (**Reactor Room - Battle Map**) is a ready-made arena.
3. Click **Set Up Room**. Drag each party slot and enemy marker to where it should stand, or type its X, Y, Z and facing.
4. Click **Apply**, save the database, and start a **Battle Test**.

To go back to a flat battle, set **Battle Scene** to **Battleback**.

## A battle where it begins

To fight a troop on the map the player is on instead of a separate arena, choose **The map the battle starts on** in place of a map. When the battle starts:

- The party stands in a line where the player stands, facing the way the player faces. The enemies stand ahead of them, further off and wider apart when they are large (a tank).
- Each battler stands on the ground under it, and the camera looks at the fight from behind the party, raised over any hill in the way.
- The map's events stay where they are at that moment. The event that started the battle, and any erased event, are not shown.

Below the choice, the Troops screen lists every place the troop is fought: each map event with a **Battle Processing** for it, and each map whose random encounters include it. Click a place to show it in the preview. Moving anyone in that place's preview gives the place a layout of its own; **Set Up Here** opens the full room setup there, with the camera. **Use Automatic** goes back to the automatic layout. A battle from a random encounter always uses the automatic layout.

### Placing units in the preview

In the Troops preview of any Battle Room, party slots are marked **P1**, **P2**… in blue and enemies **E1**, **E2**… in red. The picked one is yellow, with a short line showing which way it faces.

- Drag a marker to move it.
- With one picked, the arrow keys move it a tenth of a tile, and **Q** and **E** turn it 15°. Hold **Shift** for a whole tile and 45°.
- **Position**, below the Battle Scene settings, shows the picked unit's **X**, **Y**, **Z** and **Facing** to type exactly. Choose any unit in its **Unit** list.
- On the map the battle starts on, a unit stays on the ground as it moves. **Stand on Ground** puts it back on the ground after you have typed a Z.

## Battle party size

**Database › System 1 › Starting Party › Max Battle Members** sets how many party members fight (1 to 99). The rest of the party are reserves. Battle Room setup offers that many party slots, including slots the starting party does not fill.

- The value is stored as `maxBattleMembers` in `System.json`. When it is set, the game uses it even if a party-size plugin is installed.
- Until you edit the field, the project keeps its existing limit. The editor reads the limit of PSYCHRONIC Party System, MOG Battle HUD or YEP Party System when one of them is on; otherwise it shows four.
- **Use Existing Limit** removes the database value, so the plugin or the game's default decides again.
- A plugin that works out its limit some other way cannot be read by the editor. Set **Max Battle Members** for those projects.
- A script call to `setMaxBattleMembers` still works and is kept in the save.

HUD layouts are designed separately from this number.

## Setting up a Battle Room

### Placing the party and enemies

**Set Up Room** opens a preview of the room with a marker for each party slot and each enemy in the troop. Select a marker and drag it, or type exact **X**, **Y**, **Z** and **Facing** values in the inspector. **Reset Formation** puts both sides back in the default facing lines.

Positions belong to this troop. They do not change the map, and they do not change the troop's battleback positions, which a flat battle still uses.

The **Battle Preview** on the Troops page shows the room with its saved camera and starting formation, and labels the enemies **E1**, **E2** and so on. You can drag an enemy marker or model there too; it edits the same saved formation. Applying **Set Up Room** refreshes the preview. **Show Battle UI** draws the battle windows over it. The preview shows placement, models and effects; room events only run in Battle Test.

### The room camera

- **Use Map Camera** takes the map's own camera preset and angles: isometric, third person or first person on a 3D map. Third- and first-person cameras follow the first party slot. A 2D map is seen from straight above.
- **Override for This Troop** gives the troop its own camera. **Mode** offers **Free Camera**, **Isometric**, **Third Person**, **First Person**, **Top Down** and **Cinematic Cuts** (see [Cinematic battle camera](#cinematic-battle-camera)), with exact fields for position, yaw, pitch, distance and field of view.

While you drag a marker, the setup camera holds still. When you let go, a third-person camera eases back behind the first party slot.

### Moving the setup camera

With **Override for This Troop** chosen, you can move the camera in the setup preview:

| Input | Action |
| --- | --- |
| Drag empty space | Orbit |
| Ctrl-drag | Orbit, even over a marker |
| Shift-drag, right-drag or middle-drag | Pan |
| Mouse wheel | Zoom |
| W A S D or arrow keys (preview focused) | Move; the pointer turns the camera while you move |
| Q / E | Down / up |
| Shift | Move faster |

Moving the camera switches the mode to **Free Camera**, which no longer follows the party; choose a third- or first-person preset again to follow it. In **Cinematic Cuts** mode, moving the camera edits the saved overview shot and the mode stays as it is. The camera fields update as you move; the formation does not change.

**Apply** saves the troop's camera; **Cancel** discards your changes.

### Events in a room

The troop's own event pages stay in Troops. Events on the room's map run inside the battle. Each map event has a mode in the room panel:

| Mode | Runs |
| --- | --- |
| **Called Only** | When a troop page calls it |
| **On Room Enter** | Once, when the battle starts |
| **Parallel During Battle** | Over and over while the battle runs |

To call an event from the selected troop page, use the room panel's **Add Call to Troop Page** button. It inserts the plugin command **Call Battle Room Event** (see [Plugin commands](#plugin-commands)).

Inside a room:

- Common events called from a room event act on the room too.
- Move routes, event placement, animations, balloons, scrolling and their waits act on the room's events.
- Self switches belong to the room and last for that battle. Ordinary switches and variables are shared as usual.
- Map transfers, vehicles, followers, tileset or parallax changes and battles started from inside the room are skipped, with a message in the console. They do not change the exploration map or hang a wait.
- The exploration map, its events and the player's position are left as they were while the battle runs.

Plugins and scripts that use `$gameMap` directly need an adapter to work in a room.

### What a room draws

The room keeps `Scene_Battle` and its battle windows. It draws the map's tiles, props, lights and attached Effekseer effects, and the battlers as 3D models or as sprites standing in the room.

- Props keep the direction, rotation and scale they have in the map editor.
- Each prop plays its animation queue and media surfaces with their saved speed, repeat, anchor, rotation and size. Lights pulse and flicker as they do on the map.
- Room battles do not load unused battleback images, but keep the background sprites that battle plugins expect.
- The room draws on the game's own WebGL context. Set `Reactor3D.battleRoomShared = false` to draw it on a separate canvas that is copied in instead.

## Cinematic battle camera

Set a troop's camera to **Override for This Troop › Mode: Cinematic Cuts**. Place the overview shot with the preview navigation or the camera fields, then **Apply** and save. The setup preview shows the overview; Battle Test shows the moving camera.

During each action the camera:

1. Swoops down from the overview to the acting battler and orbits it gently. Before the hit, it frames the battler over its shoulder with the target down the line. Where there is no room for that (a wall right behind, a target against it, an action on itself), it frames the battler alone.
2. Follows a battler running at its target or a projectile in flight.
3. Cuts to the target as the hit lands, closer and lower, and creeps in. A hit on a group frames the group. Repeated hits do not restart the shot.
4. Pulls back up to the overview.

Short cuts close together become eases instead. When the next battler acts while a shot is still up, a small turn is eased and a large one is a cut. Shots are sized from the posed model's height and footprint.

A hit that defeats a battler slows the battle to 0.4 of its speed for about three quarters of a second. Slow motion is off when the **Cinematic camera** setting in **Database › System 1** is **Off**, when **Slow motion on kills** is unticked, when the player turns the **Battle Camera** option off, and always in a battle shared online.

The cinematic camera works with ordinary battle actions and with Action Sequences. A sequence's own **Camera Key** steps and the **Battle Room Camera** plugin command take over the camera while they run. Automatic camera moves never change the saved camera values. In a 2D room, the camera keeps its top-down view and only moves and zooms.

## Building an Action Sequence

1. Open **Database › Action Sequences**. To get the 19 editable starters in an existing project, click **Add Starter Sequences**. Or create a new entry.
2. In the step list, click **Starters…** and choose one, such as **Unarmed Punch**, **Melee Strike**, **Projectile Shot**, **Heal**, **Use Item**, **Throw Item**, **Throw Weapon** or **Boomerang**. This replaces all the steps.
3. Open the **Preview** line above the stage and choose who plays it (**User**, **Target**) and with what (**Skill / Item**, **Weapon in Hand**).
4. Click **Play / Pause**, or drag the scrub bar. Select a step to edit it in the inspector on the right.
5. Choose **Hits** at the top (see [Hits](#hits)).
6. Save the database, then assign the sequence to a skill, item, weapon, class, actor or enemy (see [Assigning sequences](#assigning-sequences)).

**Used As** at the foot of the editor says what kind of sequence it is:

| Used As | For |
| --- | --- |
| **Action (attacks, skills, items)** | Attacks, skills and items; the steps are divided into phases |
| **Battler Motion (idle, states, reactions)** | A battler's idle, state or reaction animation |
| **Routine (called by other sequences)** | A reusable piece played by a **Call Sequence** step |

The starter set is 13 action starters, the routines **Run to Target**, **Return Home**, **Hold Equipped Item**, **Hold Action Item** and **Clear Held Item**, and the action **Punch**. The Demo's sequence **#1 Unarmed Punch** is one of them.

### Phases

An action's step list is split into five phases, each with a numbered heading:

| Phase | What happens |
| --- | --- |
| **Prepare** | Before moving: ready the battler or begin casting |
| **Movement** | Approach the target or step forward |
| **Execute** | The action itself. A **Show Animation** step on the targets and one **Apply Action Effect** step land the hit |
| **Return** | Move the battler back home |
| **Finish** | Clean up after the return |

A sequence provides only the phases it has. A phase it leaves out comes from the next record down the assignment chain, or from the built-in action. So a sword sequence with only an Execute phase keeps the actor's own run-up and return.

- A step belongs to the phase it sits in. Drag it into another phase, set its **Phase** in the inspector, or click **+** on a phase heading to add a step there.
- **Phases…** adds a missing phase, or sorts the steps into phases automatically from what they do.
- An empty phase has a **Remove** button. Removing it lets that phase come from further down the chain again.
- An Execute phase with no **Apply Action Effect** step gets the built-in animation and hit after its last step.

Starters provide every phase, so a starter owns the whole action until you remove a phase.

### Editing steps

Each row in the step list describes the step from its settings, such as **User: Punch**, **Run → Target** or **Return Home**. Hover a row to see the full description.

- **Add Step…** opens the step picker, grouped as in [Step types](#step-types) and searchable. The new step goes below the selected one.
- Drag rows to reorder them. A line shows where the step will land, and the list scrolls at its edges.
- Right-click a step for **Play Step**, **Cut**, **Copy**, **Paste**, **Add Step…**, **Duplicate** and **Delete**.
- With the step list focused: Ctrl+C, Ctrl+X, Ctrl+V, Delete, and the up and down arrows. Ctrl+Z and Ctrl+Y (or Ctrl+Shift+Z) undo and redo; **Undo** and **Redo** are also at the top.

**Play Step** plays only the selected step. Earlier steps set up the starting pose without replaying their sounds or effects. A step that takes no time is shown for one frame, or for one second if it is a motion.

The playback bar also has **Reset**, frame-by-frame buttons, **Loop** and **Speed**. Scrubbing and previewing never apply damage or change game data.

### The preview

The **Preview** line above the stage folds open to show what the preview stands in for. None of it is saved in the sequence: in battle, whichever battler uses the sequence plays it, with its own equipment and model.

| Field | What it sets |
| --- | --- |
| **User**, **Target** | Any actor or enemy, shown with its current 2D or 3D graphic |
| **Skill / Item** | The action whose icon, model and animation the steps use |
| **Weapon in Hand** | The equipped weapon, or any weapon, for weapon steps |
| **Targets** | 1 to 4 targets |
| **Swap Sides** | Puts the two sides the other way round |
| **Scene** | **Grid**, **Battleback** (with a floor and wall), or a troop's Battle Room |
| **Projection** | **3D**, **2D (Horizontal)** or **2D (Vertical)** |

The cast, target count, sides, weapon and action are remembered per sequence. Projection, scene, zoom and **Frame Battler** are remembered per project.

Camera controls on the stage:

- Drag empty space, or right-drag anywhere, to orbit.
- Shift-drag or middle-drag to pan. The wheel zooms.
- **Reset View** returns to the default view. **Frame Battler** keeps the selected battler in the middle of the view.

The preview camera never changes the battle's camera.

The toolbar above the stage switches between **Edit Step** and **Arrange Preview**:

- **Edit Step:** dragging a battler or a gizmo edits the selected step, and **Undo** reverts it. **Move** shows the axis arrows, **Rotate** the rings.
- **Arrange Preview:** drag the user or a target, or type X, Y, Z and **Facing**, to try the sequence from other positions. **Reset Formation** restores the test layout. These positions are not saved; battle formations are set in Troops.

### Moving battlers

A **Move / Position Key** step moves a battler to the target, to home or to an offset. X follows the direction of the attack.

- **Approach Target** stops on the attacker's side of the target, also in diagonal and mirrored formations. **Stop Short (tiles)** sets the gap (the starters use 1.2). Y moves sideways and Z changes height.
- **Facing** can follow the movement, face the target, keep the current direction, or restore the home facing.
- Dragging the battler in the preview edits the same offsets.

Adjust the distance and duration for battlers of different sizes. Other movement steps are **Jump**, **Leap**, **Float**, **Fall**, **Set Home Position** and **Face Direction**.

3D battlers use their running and walking clips while they move. Side-view sprites use their own motions.

### Motions and poses

A **Battler Motion** step plays a named motion or a model clip.

**Unarmed Punch** runs to the target for 30 frames, punches with the hit at frame 46, waits, then runs home and restores its facing by frame 96. It uses no image, effect or sound files. For a model, an action rule named `punch` plays if the model has one. Otherwise a humanoid skeleton with a right upper arm, forearm and hand gets a short generated jab. Other creature rigs and static props need their own `punch` motion. Side-view sprites use their thrust motion.

**Whole Model** moves, turns and scales the whole model during the motion. Tick **Override Transform**, then use the **Offset**, **Rotate** and **Scale** tabs or the gizmos in the preview:

- Offset uses map X and Y and height Z. Rotation is in degrees about the model's X, Y and Z.
- Scale multiplies all axes; untick **Proportional** to scale each axis on its own.
- Double-click a slider to reset that axis. A typed number can go past the slider's range.
- The change happens over the motion's duration and stays until the next motion. A motion without an override puts the model back. Battle cleanup always restores the model, even if the action is skipped or cancelled.

2D sprites support position, screen rotation and X/Y scale. 3D models also support pitch, yaw and depth scale.

**Pose Parts** poses the model's own parts instead of playing a clip. Click a part on the model, or pick it in the fold, then drag its rings and arrows or use the card's tabs. Axes are coloured the same everywhere: X red (forward), Y green (depth), Z blue (up). Elbows and knees show **Bend** first.

- The pose is reached over the step's frames and held until a later step moves that part. A kick is one step raising the thigh and shin and a later step bringing them back.
- **Start from rest** sends every posed part home first.
- A plain motion after a pose (Walk, Idle, a clip) brings the posed parts home over its own frames. A 0-frame motion snaps them home.
- A part can **Aim at target**: it turns about its up axis to face the target, so a tank turret needs no authored turn. A later step with **Keep posed parts** plays without bringing the aim home, so a fire motion can follow.
- Parts are found by the rig's names (the humanoid rig's Hips, Spine, Chest, Neck, Head, arms, hands, thighs, shins and feet). The same sequence works on any model rigged with those names, and a model without a part skips it.
- A model with its own skeleton and clips (a Mixamo or VRM character) is posed on its real bones. Posed parts hold over the playing clip; the rest of the body keeps playing it.
- Sprite-sheet battlers wait through a pose step.

While a pose holds in battle, the model's idle clip stops on its first frame so it does not move the posed arm.

### Weapons and held items

A **Weapon** step is **Show**, **Move** or **Hide**:

- **Show** puts the equipped weapon (or the skill's item) in the hand: its icon, or its 3D model in a room.
- **Move** changes its offset, turn and scale over the step's frames, with easing.
- **Hide** puts it away.

Select a Show or Move step and the gizmos sit on the held item. Drag the arrows to move it in the hand (X is forward of the hand), and the rings to **Tilt**, **Turn** and **Roll** it. Turn and Roll apply only to 3D models; an icon has Tilt alone.

- **Held By** chooses the grip. **In the fist** puts the handle across the palm with the blade out by the thumb (a gun by its grip, trigger finger free), and moves with the hand. New Show steps start this way. Choosing it clears the step's offset and turns. **Its grip**, **Middle** and **Top** hold a 3D model by its own grip, middle or end.
- **Held With** **Both hands** puts the other hand on the forestock.
- **Aim at target** bends the holding arm so a gun points at the target. A long gun's stock rests at the shoulder; a pistol is held at arm's length.
- A hand with finger markers closes on what it holds and opens when the item is hidden.
- A model with its own grip markers (**Database › 3D Models › Rig**, **Blade or tool** or **Gun**) is held where they say. See [Rigging models](RIGGING-MODELS.md).
- Without markers, a 3D model is held by its shape: the long axis is the blade or barrel and the widest end is the handle.
- The held model's size comes from its binding under **Database › Weapons** or **Items**. The step's **Scale** multiplies it.

**Advanced** holds the rest: **Phase**, **Drawn As** (icon or weapon sheet), layer, hand, **Bone Name** (blank finds the hand), the icon grip fields, **Edit Model Poses** and **Start from rest**.

A Motion step can also move the weapon while it poses. With a weapon in hand, the step shows a **Weapon in Hand** card (Offset, Rotate). Click the weapon in the preview to put the gizmos on it; click a limb to go back to posing. This writes a weapon Move step just before the Motion step, running alongside it for the same length, and it is deleted with the Motion step.

When you select a step, the preview shows the sequence as of that step. A weapon shown by the next step is not in the hand yet.

### Projectiles

A **Projectile** step throws something at a battler.

- **Projectile** is what flies: a colored dot, the skill or item's icon or model, the equipped weapon's icon or model, a chosen icon, a picture, any 3D model in the project, or a database animation that rides the flight.
- **Thrown To** picks the landing battler: an ally or an enemy.
- **Flight** is **One Way** or **Return** (a boomerang).
- **Starts From** is the hand, the body or a position offset.
- The card's **Start** tab is the launch point: drag the arrows or set X (forward of the thrower), Y and Z. **Arrive** sets the landing height and the arc, previewed halfway through the flight. **Look** turns, spins and scales the projectile.
- Graphic owner, bone name and grip are under **Advanced**.

In a flat battle, a 3D model projectile flies as the colored dot.

### Sounds and animations

**Show Animation** opens the animation picker with a live preview. X and Y offsets are in tiles, Z is height, and **Scale** multiplies the animation's size. The database animation itself is not changed. Animations play their sound timings in the preview and in battle.

**Play Sound** opens the **Select Sound Effect** picker. Listen to the project's SE files there and set volume, pitch and pan. The inspector shows the file and a summary of the levels; change them in the picker. **OK** saves the sound and its levels as one undo step.

New sound and animation steps start with **Wait (frames): 0**, so the next step starts at once. **Wait for Sound** and **Wait for Animation** hold the sequence until the cue ends, then wait the frames set.

### Hits

The **Hits** field at the top decides how damage is applied:

| Hits | Meaning |
| --- | --- |
| **Hits: the skill decides (one Apply Action Effect)** | Use one **Apply Action Effect** step. It applies the skill's own targets, damage and repeats. |
| **Hits: each Apply Action Effect lands once** | Every **Apply Action Effect** step hits its chosen battlers once. The skill's repeats are not added. |

Use the first for most skills. Use the second for a deliberate multi-hit combo.

A step can address **User**, **Current Target** (the first target), **All Targets** (the distinct targets together) or **Target 1** to **Target 4**. Target numbers count the action's distinct targets, not repeated hits. A step for a target that does not exist is skipped. The hit itself still reaches every target and repeat the battle system chose.

If the action is skipped, the hit is still applied once. If it is cancelled, hits that have not landed are not applied.

## Animations by the result of a hit

Off by default: tick **Hit Animations** in **Database › Reactor Features**. Skills, Items, Weapons, Enemies and **System 1** then have a **Hit Animations** section.

| Row | Plays on the target when |
| --- | --- |
| **Normal Hit** | the hit deals damage |
| **Critical Hit** | a critical hit deals damage; the Normal Hit one if none is set |
| **Draining Hit** | a drain deals damage; the Normal Hit one if none is set |
| **Absorbed Hit** | the damage heals the target instead, as an absorbed element does |
| **Blocked by a Barrier** | a barrier plugin's barrier (VisuStella Anti-Damage Barriers) takes all of the damage |

They play on the frame the damage lands and the battle does not wait for them. Hits that land on a target together show the same animation once. A miss, an evasion, an immune target and a healing skill play nothing. The first of these that sets an animation is used: the skill or item, the enemy attacking, its weapon, the element (absorbed hits only), **System 1**. A weapon counts only for an action whose animation is **Normal Attack**.

**Database › Elements** (shown while Hit Animations is on) gives each element the animation of an absorbed hit, so absorbing Fire can look different from absorbing Ice whichever skill it comes from. Names stay on **Database › Types**. It goes by the elements the action carries: the skill's own, the attacker's for **Normal Attack**, several at once, and those VisuStella's Element Core adds with its note tags or in an action sequence. A hit with several plays one animation: of the elements that set one, that of the element the target absorbs most, the first in the action's order when equal.

**Critical Attack** (Weapons, Enemies and System 1) is shown in place of the attack animation when the attack is going to be critical. It needs an action whose animation is **Normal Attack**. The critical is rolled just before the animation, with the same chance as always, and the hit uses that roll.

Limits:

- A critical attack animation can still end in a miss: whether the attack hits is decided afterwards.
- A battler that takes the hit for another, or counters it, has its critical rolled again.
- When one animation covers several hits on the same target, the first hit goes by the roll the animation showed; the others roll on their own.
- An enemy whose own attack animation differs from its weapon's does not show the weapon's Critical Attack.
- An assigned Action Sequence plays the animations in its own steps, so Critical Attack does not apply to it. Nor does it to the animation steps of a VisuStella action sequence, except its Action Set steps. The hit's own animations play in both.
- Battles on the battle screen only, not battles on the map.

They are stored as `rrHitAnimations: { hit, critical, drain, absorb, barrier, attackCritical }`, animation ids, on the record or in `System.json`; an element's are in `System.json` under `rrElements: { "2": { rrHitAnimations: {…} } }`, by element id. Only what is set is stored.

## Hit frames

Off by default: tick **Hit Frames** in **Database › Reactor Features**. **Database › Animations** then has a **Hit Frames** box above the timings. It takes frame numbers, such as `6, 14, 22`, counted as the timings below it are. **Hit Here**, beside the preview's buttons, marks the frame the preview shows, playing or paused, and a second click on that frame takes the mark off; an effect's scrubber shows the marks in red. A skill, item or weapon showing the animation lands its hits on those frames.

- A target's first hit lands on the first frame, its second on the second. Hits past the last one land on the last one; frames left over do nothing. The number of hits, their targets and their damage are the skill's own.
- When the animation plays on several targets, each target has the same frames. Their hits follow each other from that frame on, one or so in each drawn frame, so that a skill on many targets does not freeze the picture: with eight enemies the last is hit some 7 to 18 frames after the first, later on a slow computer. It is the same without Hit Frames. Leave that much of the animation after its last hit frame.
- When the animation plays again for each hit (Attack Times, random targets), each hit lands on the first frame of its own.
- An animation with an empty box keeps its timing exactly.
- An action whose animation plays once still ends when it did before, so an early hit does not start the next action early.

With VisuStella Battle Core, a skill with its own action sequence keeps its timing: its **Action Effect** steps say when each hit falls. So does a Reactor Action Sequence. **Database › Reactor Features › Hit Frames** can let the animation decide in VisuStella's instead (`rrSequenceHits: "animation"` in `System.json`):

- After an animation step whose animation has hit frames, a target's first Action Effect lands on the first frame, its second on the second. Every step still runs once and in order.
- A wait step right before an Action Effect ends early if its frame comes first. The time cut is waited after the last hit, so what follows starts no sooner than before.
- An Action Effect the sequence reaches after its frame lands at once. Those past the last frame keep the sequence's timing, and so do those after an animation without hit frames, or one shown at a point of the screen.

Without Battle Core, the battle log shows each result before the next hit, so frames close together are stretched.

**Database › Skills** and **Items** say so in a small line under **Animation** when the record's **Repeats** and the animation's hit frames differ in number, such as "Hits: 3. Hit frames in the animation: 2." It is a note, not a fault: one animation may serve many skills. There is no line when the animation has no hit frames, when it plays again for each hit, for **Normal Attack**, or when an action sequence of the record's own lands the hits.

They time the battle screen only, not battles on the map. They are stored as `rrHitFrames` on the animation in `Animations.json`, ascending and counted from 0.

## Assigning sequences

Skills, items, weapons, classes, actors and enemies each have an **Action Sequence** card with one choice. The card's priority line shows the lookup order:

**Skill / Item › Weapon › Class › Actor / Enemy**

| Choice | What happens |
| --- | --- |
| **None** (default) | The next record down decides. The label says which: on a skill, "the weapon, class or battler's"; on an actor or enemy, the built-in action |
| A sequence | Its phases play; missing phases come from further down |
| **Use Engine / Plugin Action** | Stop here and use the project's existing action presentation |

Each phase of an action comes from the first record in the chain whose sequence has that phase. The built-in default fills any phase no record provides. For example, a sword that only has Execute keeps the actor's run-up and return. A gun that also has Movement replaces the run-up with its own step forward.

- A weapon's sequence is used for normal attacks.
- An actor's or enemy's own sequence is its default action, so it is also its unarmed attack.
- **Open Sequence** opens the chosen sequence; **New Sequence** creates one for the record.

To use the Demo's **Unarmed Punch**: choose it as an actor's **Action Sequence**. In Battle Test, select that actor, remove their weapon in the test equipment, and use **Attack**.

Records saved with separate per-phase assignments still work and show **Per-phase assignments (older)**. In that mode each phase is chosen on its own among the records set to phases.

### Idle, states and reactions

- **Reactions and Idle Motions**, on the Action Sequence card of an actor, enemy, class, skill or item, sets idle, movement, guard, damage and other battler states, each to **Follow Battler Defaults**, **Use Built-in Motion** or a Battler Motion sequence. Actions take priority over these.
- A state's **Motion** (**Database › States**) plays a side-view motion, another motion of a drawn battler, or a Battler Motion sequence instead of idle while the state is on. The highest-priority state wins. So poison or sleep can animate from the State record.
- Actors and enemies have a graphic selector: side-view, character set, static picture or 3D model. Character-set battlers take their sheet row from **Facing** (**Face the Target** or a fixed direction), which suits a vertical formation.

### Used by, copying and deleting

The editor lists the records that use a sequence under **Used by:**. Click one to preview the sequence as that record uses it.

A sequence that is in use cannot be deleted, or cut off by **Change Maximum**, until its assignments are removed. Copied and duplicated records keep their assignments, graphic settings and 3D model bindings inside the same project. Copying into another project does not carry sequence references across.

## Hits and defeat on 3D battlers

In a room, a model takes a hit on the body: it is pushed back from the attacker, springs past home and settles. Big models move less. The damage blink flashes the model white. Models also show the engine's sprite effects (hit and animation flashes, collapse fade, boss shake) and stand on a soft shadow.

An enemy's **Collapse Effect** (**Traits › Other**) works on models as well as sprites:

| Collapse Effect | Look |
| --- | --- |
| **Ash** | Shards in the model's colours leave its surface from the feet up while the model dissolves |
| **Ember** | Like Ash, tinted towards fire, with sparks |
| **Wisp** | Like Ash, green, soft and slow |
| **Shatter** | The model breaks into triangular shards that tumble and settle on the floor |
| **Corpse** | The enemy stays on the ground for the battle: a picture turns on its side and dims, a model falls over. It gets up if revived |

In a flat battle these run on the battler's sprite; Shatter cuts the sprite into triangles.

**Collapse Sound**, under Collapse Effect on the Enemies page, sets the sound of that enemy's collapse with its own volume, pitch and pan. It reads **System default** until you choose one. It plays for any collapse effect, including Instant. The same trait on a state or class keeps the engine's sound, because the sound is read from the enemy's own record.

## Animations sized to their target

Off by default: tick **Fit Animations to Target** in **Database › Reactor Features**. **Database › Animations** then has a **Fit to Target** box, under **Align Bottom** for an effect and beside **Position** for a sprite animation. An animation with the box ticked is drawn at its own size × the enemy's height ÷ **Reference Height**, so one animation suits a bat and a giant.

The settings under the feature's tick are for the whole project:

| Setting | What it does | Default |
| --- | --- | --- |
| **Reference Height (px)** | The enemy height at which an animation keeps its own size | 128 |
| **Smallest (%)** | The smallest an animation may become | 50 |
| **Largest (%)** | The largest an animation may become | 400 |
| **Also fit on actors** | Fits animations that play on side-view actors too | Off |
| **Actor Reference Height (px)** | Shown while actors are fitted: the actor height at which an animation keeps its own size | The same as Reference Height |

- The height is the enemy's whole picture as drawn, empty space around it included. An enemy that VisuStella's Battle Core grows or shrinks takes the animation with it.
- An animation set to the center of all targets uses their average height, each measured against its own side's reference. One shown at the center of the screen is never resized.
- The box on Animations says what size the enemy chosen under **Target** in the preview gets, and an effect is previewed at that size. A sprite animation is previewed at its own size.
- **Offset** is not scaled: it stays the number of pixels typed.
- On the battle screen only, not in battles on the map. In a Battle Room, the animation steps of an Action Sequence are drawn in the room and keep their own size.
- An effect is resized as a picture: it looks the same, only bigger or smaller. An effect, with the box ticked or not, is no longer cut off a screen's height away from its target, except on a screen more than twice as wide as it is tall.
- An animation a plugin shows at a point of the screen, or on a projectile, has no battler to fit and keeps its own size.

The box is stored as `rrFitTarget: true` on the animation, the settings in `System.json` as `rrAnimationFit: { reference, min, max, actors, actorReference }`, each only while it differs from its default. A plugin that sizes animations itself can ask `sprite.reactorFitsTarget()` on an animation's sprite and leave alone the ones the engine fits.

## Battle messages and the command window

Two ticks in **Database › System 1 › Options** turn off stock battle messages:

- **Announce enemies at battle start**: off skips the "emerged" line and the preemptive and surprise lines.
- **Show escape messages**: off lets the party escape, or fail to, without the escape messages from Terms.

To show the actor command window above the battler whose turn it is, set `"commandWindow": "battler"` in `data/BattlePresentation.json`. This works in flat battles and in rooms, and overrides a HUD plugin that moves the window itself. There is no editor field for it.

## Battle Test and missing files

Battle Test uses its own party, stored in `System.json` as `testBattlers`; it can differ from the Starting Party. The Battle Test dialog lists actors whose 2D battler graphic is missing, for the side-view and the PSYCHRONIC Charset paths. An actor with a 3D battler model uses the model instead of its old image file. Nothing is substituted automatically: choose a configured actor, or give the actor a graphic in **Actors**.

When a one-shot sound file is missing, the game logs it once and skips it instead of requesting it every time. The reference stays in the database so you can fix it; import the file and the next play works.

## Plugin compatibility

- **PSYCHRONIC Battle Engine:** combat is resolved by the plugin as before; Reactor plays assigned sequences. Its ATB enemy icons use the enemy's 3D model.
- **VE Battle Motions, YEP Battle Engine Core, VisuStella Battle Core, LeTBS:** keep their own action sequences, with a message in the console. Reactor cannot play its sequences for them until adapters exist. Their sequence syntax is not imported.
- **MOG Battle Cursor:** in a room, the cursor uses the model's on-screen bounds, including its alignment and offset settings.
- **Other HUD and battle plugins:** the room keeps `Scene_Battle`, and battler sprites report the on-screen position of their room battler. Plugins that read standard sprite positions follow it. A plugin that keeps its own private copy of positions may need an adapter. Ordinary battles position battlers as before.

3D battlers keep the loading bitmap that state-icon and plugin code expects.

## Reference

### Files

Both files are optional; a project without them battles as usual.

| File | Holds |
| --- | --- |
| `data/ActionSequences.json` | The sequence library: a database array with `null` at index 0 and stable IDs |
| `data/BattlePresentation.json` | Room setups per troop, assignments per record, enemy collapse sounds and the battle switches |

The editor saves the two files together through a recovery journal, so an interrupted save can be rolled back. A file with a newer format than the editor knows is refused, not overwritten. Ordinary database records and their note tags are left unchanged.

### BattlePresentation.json

Top-level keys: `version`, `troops`, `skills`, `items`, `weapons`, `classes`, `actors`, `enemies`, plus the optional switches `startMessages`, `escapeMessages` (both `false` to turn off) and `commandWindow` (`"battler"`).

A troop set up as a room:

```json
"troops": {
  "1": {
    "type": "room",
    "mapId": 4,
    "cameraSource": "custom",
    "projection": "3d",
    "camera": { "mode": "cinematic", "x": 29, "y": 33.8, "z": 1, "yaw": -45, "pitch": 14, "distance": 29, "fov": 40 },
    "actors": [ { "x": 33, "y": 27.8, "z": 0, "facing": -90 } ],
    "enemies": [ { "x": 12.6, "y": 25.7, "z": 0, "facing": 90 } ],
    "eventModes": { "3": "enter", "5": "parallel" }
  }
}
```

- `cameraSource` is `"map"` (**Use Map Camera**) or `"custom"` (**Override for This Troop**).
- `actors` holds one entry per party slot, `enemies` one per troop member.
- `eventModes` maps a map event ID to `"enter"` or `"parallel"`. Events not listed are **Called Only**.

An assignment on a record (`skills`, `items`, `weapons`, `classes`, `actors`, `enemies`, keyed by ID):

```json
"weapons": { "1": { "mode": "sequence", "sequenceId": 18 } }
```

| `mode` | Editor choice |
| --- | --- |
| `"inherit"` | **None** |
| `"sequence"` | A sequence (`sequenceId`) |
| `"existing"` | **Use Engine / Plugin Action** |
| `"phases"` | **Per-phase assignments (older)** |

An enemy's collapse sound is `enemies[id].collapseSe`.

### ActionSequences.json

Each entry has `id`, `version`, `name`, `note`, `steps` and `phases` (the phases it provides: `prepare`, `movement`, `execute`, `return`, `finish`). Optional keys: `purpose` (`"action"`, `"motion"` or `"routine"`; `"action"` when absent) and `hitPolicy` (`"once"` or `"authored"`).

Each step has an `id`, a `type`, a `phase`, a `duration` in frames, a `role` and its own fields. For example:

```json
{ "id": "step-pa6kx6iv39", "type": "motion", "phase": "execute", "duration": 0, "role": "user", "motion": "run" }
```

### Step types

These are the groups in the **Add Step…** picker.

| Group | Steps |
| --- | --- |
| Templates | Run to Target, Punch, Return Home (each expands into ordinary steps) |
| Movement | Move / Position Key, Jump, Leap, Float, Fall, Set Home Position, Face Direction |
| Battler | Battler Motion, Hold Sprite Pose, Battler Opacity, Whiten Battler, Balloon, Icon |
| Action | Apply Action Effect, Show Animation, Weapon, Projectile, Wait, Call Sequence |
| Targets | Select Targets, Clear Pending Targets |
| Audio | Play Sound, System Sound, Stop Sound Effects, Background Music, Background Sound |
| Camera & Screen | Camera Key, Screen Flash, Color Tone, Screen Shake, Picture, Scrolling Plane, Play Movie, Battle Background |
| Battle UI | Battle Status Window, Battle Log |
| Game Data | Change HP, Change MP, Change TP, Change Buff, Change State, Defeat Battler, Change Inventory, Control Switch, Control Variable, Damage Formula, Damage Elements |
| Logic | If, Else If, Else, End If, Common Event, Run Script |

In the preview, an **If** step uses a preview result you choose instead of running the condition.

### Plugin commands

Both are registered under the plugin name `RPGReactor` and act on the current Battle Room.

| Command | Arguments | Effect |
| --- | --- | --- |
| `BattleRoomEvent` | `eventId` | Runs that room map event's current page as a child of the calling event |
| `BattleRoomCamera` | `x`, `y`, `z`, `yaw`, `pitch`, `distance` (each optional) | Sets the room camera to fixed values |

## Limits

- Rooms do not reproduce every exploration feature: plugin fog and overlays, and plugin commands that depend on the map, are not drawn or run in a room.
- The cinematic camera does not avoid obstacles. Check the room and the overview shot in Battle Test.
- Battleback (non-room) battles have no cinematic camera, and sequence **Camera Key** steps only move a room camera.
- The sequence preview uses a neutral stage or a chosen room. Check final framing and game effects in Battle Test.
- Sequences from other battle plugins (note tags or text) are not converted.
