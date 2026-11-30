# Face and head redesign (plan, 2026-11-29)

The bodies are fine; every face is not. This plan replaces the human head and face with a new design of our own. It is written for the owner to decide on and for any session (Claude, Codex, the face model) to work from. Built in 0.99.8 as a whole head of our own from average-face scans (`editor/src/forge/Character3D/CharacterHeadSwap.js`, data made by `editor/build-scripts/head-swap/`); the changelog has the detail, and [OPEN-ITEMS](OPEN-ITEMS.md) item 29 what is left.

## 1. What the player should see

- A face that reads as **appealing** at first glance, in the builder's close-up, in the game's 3D view and in a 48-pixel sprite.
- Random gives a believable, good-looking person every time, not one in twenty.
- Women, men and everything between; young adults to old age; every people the builder offers.
- Eyes that look alive: lids resting on the eyeball, the upper lid just over the iris, lashes on the lid's edge, a wet shine.
- A mouth that closes properly, lips with real color and shape, teeth only when it opens.
- Talking, blinking and expressions keep working, as do sprite sheets, the chibi style and the game on weak PCs.

## 2. Why what we have fails

Measured on 2026-11-29 by rendering the defaults and ten random characters (`~/.cache/rr-tests/face-look.cjs`):

- **The head is assembled, not designed.** MakeHuman's 2014 head (or a sculpt laid over it) plus parts made separately by rules: eyeballs, lids, lashes, lip paint, teeth, the inside of the mouth. Each part is fitted to the others by measurements. A millimetre off anywhere reads as wrong, and faces are where people notice.
- **The sliders were made for another head.** MakeHuman's face sliders bend whatever head sits on them. A replacement face follows MakeHuman's skin through 12 bindings per point, so sliders and expressions pull it out of shape.
- **Random stacks unrelated changes.** About 18 face features moved independently per roll: lopsided, heavy, unlike a real face.
- **The shading is flat.** Skin with no light passing through it, eye whites that glare, no shadow under the lids.

Tried on 2026-11-29 and not good enough: MakeHuman's own face, photo skin detail from MakeHuman's skins, pushing sliders toward attractive proportions, bending MakeHuman's head toward scanned average heads, and feeding the scans through the current sculpt pipeline. The last got the eyes right but still left the mouth, teeth and nostrils fighting the generated parts.

## 3. Decisions for the owner

1. **Style.** (a) *Stylized and appealing* (The Sims 4, Pixar-lite, Genshin-like proportions: slightly larger eyes, simpler nose, soft jaw, smooth skin) or (b) *realistic*. **Recommended: (a).** It avoids the uncanny valley, suits chibi sprites and low-end PCs, and is far easier to make look good. Realistic needs AAA assets and shaders and still risks looking dead.
2. **Where the head comes from.** (a) *Commission* one female and one male head from a 3D character artist, to the specification in section 5, with full rights; (b) *start from Blender Studio's Human Base Meshes* (CC0, includes a stylized head with good topology) and have it refined; (c) *I build it alone.* **Recommended: (a), or (b) followed by an artist's pass.** (c) is what failed today: shaping an appealing face by code and measurement.
3. **References.** The owner picks 5 to 10 pictures of faces in the wanted style (games, films, illustrations). Everything is judged against them.
4. **Old saved characters.** Keep their look as saved (their exported models stay valid) and move their recipes onto the new sliders as closely as possible. Recommended.

## 4. The new design

**One head, made whole.** A single authored head (forehead to the neck seam, ears included) with its own eyeballs, lids, lashes, brows, inner mouth, teeth and tongue, made together so they fit by construction. A female and a male version share one topology, so any blend between them is valid.

**Replaces MakeHuman's head at the neck.** The body is cut at a fixed ring round the neck; the new head's neck ends in the same ring and is welded to it. MakeHuman's face, its face sliders and the generated face parts (`HeadMeshData.js`, `CharacterHeadMesh.js`, the face part of `HumanBody.js`) retire.

**Face sliders as the head's own shapes.** About 25 sliders, each a shape made on the head by the artist, within ranges that stay appealing: face width, cheekbones, cheeks, jaw width, chin length and width; nose width, length, bridge, tip; eye size, spacing, tilt, lid height; brow height and ridge; lip fullness, width, mouth corners; ear size and angle; forehead height. Plus age shapes (young adult, middle-aged, old) and per-people shapes for the builder's peoples.

**Expressions as the head's own shapes.** The 52 standard face shapes used by iPhone face tracking (ARKit), made on the head: blink, smile, jaw open, visemes for talking. The builder's expressions, talking and the runtime's face animation map onto them.

**Faces from a library.** 20 to 40 approved faces (slider settings) per sex across ages and peoples. Random blends two or three of them and adds small, symmetric variation within safe limits. Every roll stays in the approved range.

**Skin and eyes.**
- A face picture painted for the head's own layout: tone-neutral detail (pores, lip lines, brow shading) tinted by the skin-tone slider, with layers for lip color, blush, freckles, age and beard shadow.
- Skin shading that lets light through a little at the edges, cheap enough for weak PCs.
- Eyes with a separate cornea and iris, a wet line on the lower lid, and a shadow under the upper lid.

**Hair, brows and facial hair** grow on the new scalp and jaw. The hair builder already grows on a head's surface; it is pointed at the new head's scalp and its brow and beard regions.

**Unchanged:** bodies, clothing, poses, the skeleton (eye and jaw bones added if the head needs them), species with their own heads, sprite sheets and the chibi proportions (they scale the head bone).

## 5. Specification for the head (what an artist delivers)

- Quads, about 6,000 to 10,000 triangles for the head with eyes and mouth; edge loops round the eyes and mouth for blinking and talking.
- Female and male versions on one topology; the neck ring matches the body's cut ring (we supply it).
- Separate eyeballs (sclera, cornea, iris), lids with proper edges, lash and brow cards, inner mouth, teeth, tongue.
- UVs for one face picture; the face's albedo detail without color (we tint it), a normal map.
- The ~25 slider shapes and the 52 ARKit expression shapes, on both versions.
- Neutral expression, eyes open, mouth closed.
- Full rights to ship inside a character creator.

## 6. Phases, each ending with something the owner judges

1. **References and style** (owner, a day). The decisions in section 3.
2. **The head in the builder** (one to two weeks after the head arrives). Default female and male replace MakeHuman's head, welded at the neck, with eyes, lids, mouth and teeth. Judged at rest in the builder, front and three-quarter.
3. **Sliders, face library and Random.** Judged on a sheet of 40 random faces.
4. **Expressions, blinking, talking.** Judged in the builder's talk preview and in game.
5. **Skin and eyes.** Shading on weak and strong GPUs (both Windows laptops).
6. **Hair, brows, facial hair; sprites; the game.** Judged on sprite sheets and in the Demo.
7. **Retire the old face code; move old recipes.** Tests for the weld, sliders, Random and exports.

## 7. Timing

Steam release is 21 January 2027 (Coming Soon by 7 January). Phases 2 and 3 fit before it only if the head is in hand by mid-December. Otherwise ship with today's face and bring the new one in an update.

## 8. Today's experiments

Left in the working tree, uncommitted and switched off (characters build exactly as before): photo skin detail (`RR_SKIN_DETAIL`, `data/skin-detail.png`, `build-scripts/build-skin-detail.cjs`), eye and lip color (`RR_FACE_LOOK`), the average-face field (`RR_FACE_AVG`, in `HumanBody.js`), teeth set back (`RR_TEETH_BEHIND_LIPS`). The scan-head generator and data are in `scratchpad/face-avg/` (not in git). To be removed once the direction is chosen; the skin-shading lessons carry into phase 5.
