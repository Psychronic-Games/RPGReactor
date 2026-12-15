# Rigging a 3D model

**Database › 3D Models › Rig** fits a skeleton to a static model so that motions and Pose Parts work on it. A model that ships with its own skeleton (Mixamo, VRM) has the rig mapped onto its bones instead. This page covers placing markers, hand-held items, the motions a rig gives a model, the Motion editor, and a model's variants and surface.

## Rigging a model

1. Select the model in **Database › 3D Models** and click **Rig**.
2. Pick a template: **Humanoid**, **Quadruped**, **Plant / Tree**, **Vehicle**, **Vehicle rider**, **Blade or tool** or **Gun**.
3. Drag each marker onto the joint it names. Left and right markers mirror each other.
4. Click **Save rig**.

For a template with a skeleton, Save rig also computes skin weights, so the bones become poseable parts. **Reset markers** returns the markers to the template's default places, and **Remove rig** deletes the rig.

Unsaved markers, face points and effects are flagged on their Save button and in the status line. **OK** and **Apply** save them; **Cancel** and leaving the page ask first.

A model is a folder under `3d/` (`3d/Map-Objects/Reactor/`). The model file, any pictures it uses, `model.json` and `thumbnail.png` sit side by side in it. To change a model, put a new file in its folder: everything that uses the model shows the new file, even under another name or in another format. Folders from older projects that keep the model in `source/` and its pictures in `textures/` still work.

The model list shows `3d/<model folder>/thumbnail.png` when there is one. Otherwise it draws a picture and saves it there for next time; it never replaces a picture you supplied.

## Humanoid markers

The humanoid template marks the head, chin, hips, shoulders, elbows, wrists, knees, ankles and toes. The **toes** marker goes on the ball of the foot, where the toes bend: it tells the rig which way the foot points, so walking and running feet stay straight. A rig saved before it had toe markers keeps its old feet until you place the toes and save. On each hand it marks a **palm** center, plus a **base** and **tip** for the thumb and each finger. Held weapons sit at the palm; the finger markers say where the hand ends and which way it closes. A rig without hand markers derives the hand from its elbow and wrist.

A humanoid with no saved rig opens with its markers already placed. If the model has its own skeleton with Mixamo, VRM, VRoid, Unreal, Rigify, Daz or Biped bone names, the markers go on those bones; otherwise they are read from the model's shape, fingers and thumb included. The status line names the parts that were guessed, and those markers have a white rim until you move them.

**Auto-place markers** places them again at any time, and asks before replacing markers you placed. A saved rig changes only when you press Auto-place markers and save.

The yellow chain drawn from marker to marker shows the skeleton.

The **Rig** panel sits at the top left of the preview: **Auto-place markers**, **Face points** and **Reset markers**, then **Remove rig**, **Close** and **Save rig** at its foot. Click its header to fold it away.

The **Preview** bar under the model shows what it does in the game in each situation (standing, walking, dashing and the rest): its animations for that state, its file's clips, the rig's default motions and the effects shown then.

## Placing markers precisely

- The model holds its rest pose while you rig it, because markers describe the bind pose. An idle clip does not play.
- The wheel zooms toward whatever is under the pointer, close enough to fill the view with a fingertip. Shift-drag or the middle mouse button pans.
- A dragged marker snaps into the model at the middle of the limb or body under the pointer, so its depth is right from every angle. Off the model it slides across the camera plane.
- A marker inside the model draws solid; one outside draws faint. The marker under the pointer swells before you grab it.
- Markers keep one size on screen. Finger names appear once the camera is close and never overlap; hover a marker to see a hidden name.

## How the rig moves the model

**Save rig** works out how strongly each bone moves each part of the model. It measures through the model itself, not through the air, so a hand hanging beside a coat doesn't pull the coat; only what the hand is part of follows it.

## Long clothing

A coat's tails, a skirt or a robe that hangs from the hips gets chains of its own. With **Long clothing sways** on (the default), Save rig finds the clothing below the hips that hangs clear of the legs and hangs chains in it from the hips to the hem: one for each side the clothing covers, up to eight round the body. The panel shows how many it made.

In the game the chains swing with the body's movement, settle under their own weight, blow in the map's wind (the wind set with the map's foliage) and are pushed out of the legs, so the legs stay inside the clothing when the character walks, runs, kneels or sits. In water the clothing floats and trails behind the swimmer. Where a limb still comes a little way through, the clothing is drawn over it, and a lined coat's lining only shows from inside. The rest of the body is moved by its own bones as before.

Clothing that clings to the legs, such as trousers or a tight skirt, moves with the legs. Turn the switch off and save to give a model no chains.

## Things held in a hand

A sword, a tool or a gun takes a rig of markers only: no bones and no skin weights.

| Template | Markers |
| --- | --- |
| **Blade or tool** | **Grip top**, **Grip bottom**, **Tip**, **Edge** |
| **Gun** | **Grip top**, **Grip bottom**, **Trigger finger**, **Muzzle**, **Rear**, **Fore grip**, **Stock** |

Tip, Edge and Trigger finger sit on the model's surface; every other marker snaps to the model's middle plane.

A hand holds a marked model by its markers: it closes between Grip bottom and Grip top, the blade runs to Tip with Edge leading, a gun points from Rear to Muzzle, and the index finger rests at Trigger finger. A model without markers is held by its shape.

## Motions a rig gives a model

A rigged humanoid plays a built-in motion for every movement state it has no animation of its own for:

| State | Motion |
| --- | --- |
| Idle | Breathe |
| Walking | Walk |
| Dashing | Run |
| In the air | Jump |
| Deep water | Swim (a front crawl) |
| Still in deep water | Tread Water |
| On a ladder | Climb |
| Mounted | Ride |

A quadruped gets an idle sway and a walk. The Animations list shows which are in use ("Rig defaults: …"), and its switch turns them off (`defaultMotions: false` in `model.json`).

A clip in the model's file named for a state plays in that state without being added, rigged or not: Walk or Walking, Run, Running, Dash or Sprint, Idle, Breathe or Stand, Jump, Swim, Tread, Climb, Ride. A trailing number, "Loop" or "In Place" may follow, as in `Idle_9`. Its row under **Embedded clips** says when it plays.

An animation in the Animations list set for a state wins over both.

## Adding motions

**+** (Animations), a click on a part of the model, or a click on a part's row asks **Animate** that part, with five pictures:

- **Swing**: rocks back and forth about its pivot.
- **Spin**: turns round and round, like a wheel or a fan.
- **Bob**: rises and falls, like something floating.
- **Poses**: opens the Motion editor with the part ready to bend.
- **Door**: makes the whole model a door that opens and closes (below).

Swing, Spin and Bob are made at once on their card, where Axis, Degrees, Speed, Duration and **Play when** shape them. A change is saved as it is made; Ctrl+Z undoes it. The part's pivot is the yellow dot on the model: drag it, and it snaps to the centre, top, bottom and each side of the part (the grey dots). The chooser also lists the part's own animations to open, and **Ready-made motions…** where the model has them. With no part chosen, the four apply to the whole model.

**Doors.** **Door** turns the view to the model's front and finds the part that opens: on a framed door, the leaves inside the frame. A dashed yellow outline on the model shows it. Drag its edges to fit, and for two leaves drag the dotted middle line to where they part. What is outside the outline stays still. The card then sets:

- **How it opens:** Slide apart, Slide aside, Slide up, Swing, or Swing apart.
- **Slides to** or **Hinge:** left or right, for one leaf.
- **Opens:** away from you or toward you, for a swing.
- **How far** and **Duration.**
- **Names:** the two animations it makes, **open** and **close** by default.

Each change is saved as it is made and plays the door open. The **▶** buttons play open and close. An event plays them with **Play Model Animation**, and open stays open until close is played. **Fit again** goes back to the first guess. **Remove door** takes away the parts (door, or door-left and door-right) and both animations.

When the outline can't fit the door (an arched or round door, or a door set in a wall of the same mesh), **Pick by hand** chooses a leaf's triangles with the selection shapes below, starting from what it has now. **Apply** brings back the Door card. The card then keeps the leaves as picked, hides the outline, and puts the hinge and the slide at the leaves' own edges. A triangle given to one leaf leaves the other. Editing door-left, door-right or door from **Parts** does the same. **Fit again** goes back to the outline.

**Carving a part.** **+** under **Parts** starts choosing its triangles. The bar over the model offers four shapes:

- **Box:** drag a rectangle. It takes every triangle it touches.
- **Circle:** drag from the middle outward. It takes what it touches.
- **Lasso:** drag round an outline and let go to close it.
- **Polygon lasso:** click each corner, then click the first corner again (or double-click, or press Enter) to close. Corners snap to the model's nearest corner; hold Shift to place one anywhere. Backspace takes the last corner back.

Both lassos take the triangles whose middle is inside, so an outline drawn along a seam takes nothing across it. Alt with any shape removes instead of adding. Only what can be seen is taken unless **Through** is on. **Apply** makes the part, and its row asks for a name. What carving leaves of a one-piece model is called **Rest of the model**.

**Motions…** and **Ready-made motions…** open **Add a motion**.

For a rigged humanoid, it offers the motion capture library of the 3D Character Builder (Walking, Running, Jumping, Falling, Rolling, flips, climbing, swimming, fighting stances and strikes, sitting, lying, waving and more), fitted to the character.

- Each entry shows the state it plays in. Click that line to change it.
- **▶** plays it on the model beside the panel.
- One button adds it. For a state that already has an animation, the button reads **Use instead of …** and replaces it.

The **Motion library** at the foot of the Animations list shows the same library by group (Move, Fight, Rest, Exercises), with a tick on each motion the model has:

- **+** on a motion adds it under its own name, to play when an event or a battle asks for it.
- **Every motion in the library** adds every motion the model doesn't have yet.
- **Motion-capture battle motions** adds the battle set under the names battles use (attack, guard, damage and the rest).
- Walk, Run and the other movement motions read **Plays by itself** while the rig's defaults are on.

Click the library's header to fold it away.

A hand-keyed motion in a state the capture covers says "in place of the motion capture" in its row. **+ Pose it yourself** under **Make your own** opens a new motion in the Motion editor.

On a model without motion capture, Motions… offers hand-keyed starting points for the model's template. For a humanoid: the movement states above; gestures (Wave, Take a Bow, Nod, Shake Head, Hop); stances that hold until another stance replaces them (Guard, Aim Rifle, Aim Pistol, Dual Wield, Lower Arms, Sit); and strikes (Overhead Strike, Slash, Thrust). Quadrupeds, plants and vehicles have their own, such as Pounce, Wind Sway, Rustle, Roll and Bounce. Each is added as one editable motion.

## The Motion editor

A motion is every pose rule in the Animations list that shares a name, shown as one row however many parts it moves. Click the row to open the Motion editor under the model.

**Top bar**

- **▶** plays from the first pose; **❚❚** pauses on the card shown.
- The motion's name and when it plays: **On demand**, **Always**, or while idle, moving, walking, dashing, jumping, swimming, treading water, climbing or riding.
- The total length.
- **Repeat** (On demand and jumping motions).
- **Stance** (On demand only): take the pose and keep it.
- **×** closes the editor.

**Storyboard.** The motion's poses are numbered cards in a row, each the whole body at that moment. Between each two cards is a step card with the seconds from one pose to the next; type them on the card. A motion played once (On demand, not repeating) begins with a **Rest** card, the model as it stands, and a step to pose 1: the time it takes to get there (0 starts the motion already in pose 1). A new motion's first pose comes 0.3 s after rest. **▶** plays from rest.

- Click a pose card to show that pose on the model. **+ Next pose** adds a copy of it 0.3 s later for you to change.
- **Copy**, **Paste** and **Delete pose** work on the pose shown.
- **Flip pose ⇆** mirrors the pose shown left to right. **Flip motion ⇆** mirrors every pose, so a motion made with the left hand becomes the same with the right. The flip uses the model's own joints, so it lands mirrored even on a rig whose arms are rolled differently.
- After the last card, a repeating or state motion shows the seconds back to the first pose.
- A motion played once chooses how it ends, with **Then** in the top bar. **Back to rest**: the number after its last card is the time spent returning to rest inside the motion; at 0 it ends on its last pose and, in the game, eases back over a fifth of a second. **Stay in the last pose**: a one-way motion (an arm extending, a door opening) that keeps its last pose until another animation plays; the storyboard shows **Stays** after its last card. Played in the editor, it ends as the game would: on **Rest**, or on its last pose.
- **Rest** shows the model as it stands with the motion off.

**Step timing.** Click a step card to set its seconds (− and + nudge by 0.05; later poses move with it) and its pace, each shown with a picture of its curve:

| Pace | Movement | Saved as `ease` |
| --- | --- | --- |
| **Smooth** (default) | Flows on through the pose. | (none) |
| **Steady** | One speed. | `steady` |
| **Start slow** | Eases in. | `in` |
| **End slow** | Eases out. | `out` |
| **Slow both ends** | Stops at the pose. | `both` |
| **Snap** | Gets there almost at once, then holds. | `snap` |
| **Overshoot** | Goes past and settles back. | `overshoot` |

Picking a pace plays the motion from that step. While a step is selected, nothing on the body can be bent; click a pose card to bend again.

**Bending a part.** Click a body part on the model. It lights up with three rings and three arrows (red, green, blue). Drag a ring to turn the part about that axis, or an arrow to slide it. The sliders beside the storyboard follow: **Rotate** (Bend red, Turn green, Tilt blue) or **Move** (Side, Up, Forward). The switch above them picks either by hand. **Reset** returns the part to rest in that pose. A part first bent in a later pose stays at rest in the earlier ones.

**Fine timing…** shows a timeline with one row per part and its own keys, to time a part on its own: **+ Part…**, **Add key**, **Delete key** and the length in seconds. A spin, swing or bob in the motion is listed there and opens on its own card. **← Storyboard** goes back.

With a motion open, the state buttons under the model show each state. Picking a motion in the list turns the preview to its state.

### How motions are saved

Motions are ordinary pose rules in `model.json` › `animations`, so a file written by hand or by a generator opens in the editor the same way:

```js
{ name, part, type: "pose", trigger, period, keys: [{ at, rotate, move, ease }], stay }
```

`stay: true` (On demand, not repeating) keeps the last pose after the motion has played.

`period` is half the motion's length, in frames. `ease` on a key sets the pace of the step that arrives at it; Smooth leaves it out.

## Pose axes

Rotations are in degrees about the model's own axes, with the character facing +Z and its right side at −X. They apply Z first, then Y, then X. A part's pose uses these axes whatever its parent does.

- A limb swings forward on −X; a knee or elbow bends on +X.
- An arm lifts out to the side on −Z (right) or +Z (left). Lifting it far overhead that way folds skinned shoulder armor; raise it forward (−X) instead.
- The torso and head lean forward on +X and turn left on +Y.
- Y turns an arm about its length only if the rest pose hangs it straight down. On an A-pose model, Y also moves the arm.

Between keys a motion follows a smooth curve. It slows only where it turns back or holds, never overshoots a key, and a looping motion runs through its end without pausing.

## Variants

A variant is the same model worn another way. **Database › 3D Models › Variants** lists **Model's own** and each variant.

- **+** adds a variant. Click a row to open its card, with **Color**, **Texture**, **Surface** and **Effects**. Rename it in the card's title; delete it from its row. Changes save as you make them.
- **Color:** **Colorize** lays one color over the model's own light and dark, with **Strength** and **Lightness**. **Adjust** changes the hue, saturation and brightness of what is there. One color recolors the whole model; for different colors per part, use a replacement texture.
- **Texture:** a picture from the model's folder. **Add picture…** copies one in.
- **Surface:** see [Surface](#surface).
- What each media surface shows, or off.

Anything a variant leaves alone comes from the model. Renaming a variant renames it in every effect's list. Deleting one removes it, and an effect only that variant wore shows in no variant until you change its **Shown in**. The preview wears the selected variant until you click the chip under the tools.

Choose the variant wherever the model is used: an event page, a placed model or a Database binding. In play, changing a model's variant adds and removes its effects. From a script:

```js
Reactor3D.setModelVariant(character, "Name"); // "" for the model's own
```

## Surface

The **Surface** tab of a look's card (Model's own or a variant) has a **Reflections** switch. Nothing reflects until it is on. Then:

| Setting | Meaning |
| --- | --- |
| **Reflection** | How much of the world it mirrors. |
| **Gloss** | 1 is a clean mirror; lower values blur it. |
| **Metal** | 1 reflects as strongly face-on as at an angle, like chrome; 0 reflects only at glancing angles, like paint. |
| **Texture** | How much of the model's own texture shows under the reflection: 0 is a mirror, 1 a clear lacquer. |
| **Tint** | A color for the reflection. |

**Chrome**, **Polished**, **Glossy**, **Gold** and **Brushed** are starting points. A model whose file is polished metal starts from the file's own values.

The surface is saved as `model.json` › `surface` (a variant's in its own entry under `variants`) and applies wherever the model is placed.

## What the game reads

The rig is saved in the model's `model.json` as `rig: { template, markers, bones, weights }`. A held-item rig is `rig: { template, markers }`.

The game uses the hand markers: the palm is where a held weapon's grip goes, and the finger bases and tips give the knuckle line and fingertips. Each finger and thumb with a base and a tip marker becomes two joints when the model loads, which close on what the hand holds. A finger is the mesh surface that grows from its tip; fingers the mesh does not separate close as one. Without markers, these come from the hand and forearm joints.

See [Battle presentation](BATTLE-PRESENTATION.md) for how action sequences hold, aim and pose a rigged model.
