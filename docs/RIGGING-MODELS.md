# Rigging a 3D model

**Database › 3D Models › Rig** fits a skeleton to a static model so that motions and Pose Parts work on it. A model that ships with its own skeleton (Mixamo, VRM) has the rig mapped onto its bones instead. This page covers placing markers, hand-held items, the motions a rig gives a model, the Motion editor, and a model's variants and surface.

## Rigging a model

1. Select the model in **Database › 3D Models** and click **Rig**.
2. Pick a template: **Humanoid**, **Quadruped**, **Plant / Tree**, **Vehicle**, **Vehicle rider**, **Blade or tool** or **Gun**.
3. Drag each marker onto the joint it names. Left and right markers mirror each other.
4. Click **Save rig**.

For a template with a skeleton, Save rig also computes skin weights, so the bones become poseable parts. **Reset markers** returns the markers to the template's default places, and **Remove rig** deletes the rig.

Unsaved markers, face points and effects are flagged on their Save button and in the status line. **OK** and **Apply** save them; **Cancel** and leaving the page ask first.

The model list shows `3d/<model folder>/thumbnail.png` when there is one. Otherwise it draws a picture and saves it there for next time; it never replaces a picture you supplied.

## Humanoid markers

The humanoid template marks the head, chin, hips, shoulders, elbows, wrists, knees and ankles. On each hand it marks a **palm** center, plus a **base** and **tip** for the thumb and each finger. Held weapons sit at the palm; the finger markers say where the hand ends and which way it closes. A rig without hand markers derives the hand from its elbow and wrist.

A humanoid with no saved rig opens with its markers already placed. If the model has its own skeleton with Mixamo, VRM, VRoid, Unreal, Rigify, Daz or Biped bone names, the markers go on those bones; otherwise they are read from the model's shape, fingers and thumb included. The status line names the parts that were guessed, and those markers have a white rim until you move them.

**Auto-place markers** places them again at any time, and asks before replacing markers you placed. A saved rig changes only when you press Auto-place markers and save.

The yellow chain drawn from marker to marker shows the skeleton.

## Placing markers precisely

- The model holds its rest pose while you rig it, because markers describe the bind pose. An idle clip does not play.
- The wheel zooms toward whatever is under the pointer, close enough to fill the view with a fingertip. Shift-drag or the middle mouse button pans.
- A dragged marker snaps into the model at the middle of the limb or body under the pointer, so its depth is right from every angle. Off the model it slides across the camera plane.
- A marker inside the model draws solid; one outside draws faint. The marker under the pointer swells before you grab it.
- Markers keep one size on screen. Finger names appear once the camera is close and never overlap; hover a marker to see a hidden name.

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

**+** (Animations) and **Motions…** open **Add a motion**.

For a rigged humanoid, it offers the motion capture library of the 3D Character Builder (Walking, Running, Jumping, Falling, Rolling, flips, climbing, swimming, fighting stances and strikes, sitting, lying, waving and more), fitted to the character.

- Each entry shows the state it plays in. Click that line to change it.
- **▶** plays it on the model beside the panel.
- One button adds it. For a state that already has an animation, the button reads **Use instead of …** and replaces it.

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

**Storyboard.** The motion's poses are numbered cards in a row, each the whole body at that moment. Between each two cards is a step card with the seconds from one pose to the next.

- Click a pose card to show that pose on the model. **+ Next pose** adds a copy of it 0.3 s later for you to change.
- **Copy**, **Paste** and **Delete pose** work on the pose shown.
- **Flip pose ⇆** mirrors the pose shown left to right. **Flip motion ⇆** mirrors every pose, so a motion made with the left hand becomes the same with the right. The flip uses the model's own joints, so it lands mirrored even on a rig whose arms are rolled differently.
- After the last card, a repeating or state motion shows the seconds back to the first pose. A one-off motion ends on its last pose and, in the game, eases back to rest over a fifth of a second. The number after its last card is any time spent returning to rest inside the motion (0 for none).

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
{ name, part, type: "pose", trigger, period, keys: [{ at, rotate, move, ease }] }
```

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
- **Texture:** a picture from the model's `textures` folder.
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
