# How a Forge character is put together

A design for the Character Builder's 3D characters: one small set of rules every piece follows, so a new head, a new
garment or a new species fits without rules of its own. Written 2026-11-30, before the code is changed to it.

## The idea

The body is a fixed map. Every other piece either **replaces** part of that map or **sits on** it, and says so in the
map's own terms: its fixed points, worked out once. Nothing is fitted afterwards by measuring and guessing.

This works because MakeHuman's body always has the same points in the same order, whatever the sliders, people, age or
build. Point 4,203 is always the same place on the neck.

## The body: regions and seams

The body is divided once into **regions**: head, neck, torso, each upper arm, forearm, hand, thigh, shin and foot.
Between two regions is a **seam**: a closed ring of the body's own points. Regions and seams are data, made once from the
base mesh and checked by a test (each seam is one closed loop, and every point belongs to exactly one region).

The neck ring the new head joins to (`neckSeam`, 2026-11-30) is the first seam built this way.

## Three kinds of pieces

**1. Replacements** take over a region's skin: the human head, an animal or insect head, a merfolk tail, a centaur's
horse body, a cyber limb, a slime body.
- A replacement names the regions it replaces and brings its own open edge for each seam.
- The region's skin is removed, and the replacement's edge is laid on the seam, in order, with the seam's bone weights.
- The two meet edge to edge: nothing overlaps, so nothing has to be hidden.

**2. Attachments** sit on the skin: hair, brows, lashes, facial and body hair, body art, decals, close-fitting
garments, armour plates.
- Each point is stored once, on the neutral character, as a place on its owner's surface (a triangle, where in it, and
  how far above it).
- Every later change (sliders, people, age, build, expressions, animation) moves it by reading that place again. There
  is one rule for all of them, and no per-part fitting.
- The owner is whatever draws that region: the body, or the replacement that took it.

**3. Rigid pieces** keep their shape: eyes, teeth, tongue, the mouth's inside, helmet shells, glasses, props.
- Each is tied to one frame: a bone, or a frame on the owner (the jaw, the eyes).
- They move with the frame and never bend.

## Covering

A garment names the regions it covers, fully or partly. Skin under a fully covered region is not drawn; partly covered
skin stays. Nothing is hidden because a test decided it was probably underneath.

## One order of work

1. Shape the body (sliders, people, age, build).
2. Replacements take their regions and join at the seams.
3. Attachments read their places on their owners.
4. Expressions move the owners; attachments follow by step 3, rigid pieces by their frames.
5. Bones.

## How we know it works

Numbers first, pictures second.
- Every seam: the edge covers the whole ring, in order, with no gap.
- Every attachment point lies on or above its owner (no point under the skin).
- No surface turned inside out near a seam.
- One fixed picture set before anything is called fixed: the 12 peoples, both genders, four builds, four expressions
  and three outfits (the harness builds `peoples.json`, `six.json`, `faces.json`).

## What we have now, against this

| Piece | Now | Under this design |
|---|---|---|
| Human head to body | Seam on the neck ring | Already a replacement; remove the leftovers of the old rules |
| Head following expressions | Each point follows its nearest MakeHuman points, then evened | An attachment-style place on the body's face, read again |
| Hair, brows, lashes | Grown on a stand-in head, then fitted | Attachments on the head |
| Hats, hoods, glasses on the new head | Carried point by point, with ear rules | Attachments or rigid pieces on the head |
| Skin under clothes | Left out where tests say it is covered | Covering by region |
| Animal, insect heads; merfolk; centaur; slime | Each cuts and fits in its own way | Replacements on seams, one at a time |
| The mouth's inside | Painting rules on the scan's mouth | A rigid piece of its own (begun: the dark mouth behind the teeth) |

## Order of the work

Each step leaves every character working, and is checked by the numbers and the picture set above.

1. Regions and seams as data on the body, with their test.
2. The human head on the general seam; remove the old join's leftovers (the join's lift, the height bands).
3. One module for attachment places; move the head's expression following and the worn head pieces onto it.
4. Covering by region.
5. The other replacements onto seams, one per step: animal and insect heads, then merfolk, centaur, slime, cyber limbs.

## The rule for fixes

A fix goes into one of these contracts, or changes the contract for every piece. A rule for one face, one build or one
garment is not a fix.
