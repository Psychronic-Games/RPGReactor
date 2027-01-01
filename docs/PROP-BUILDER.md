# 3D Prop Builder

**Forge › 3D Prop Builder** makes 3D props and saves them to your project as models: flags and banners, props made from a picture, frames, weapons, firearms, wearables, containers, furniture, vehicles, plants and more. This page covers how to make and save each kind, how wearables fit a character, and how a hero wears equipment in the game.

## Making a prop

1. Open **Forge › 3D Prop Builder**.
2. Pick a type in the left column, for example **Banners & Flags › Flag**.
3. Edit it with the tabs above the controls (each kind has its own, such as **Shape**, **Look** and **Details**).
4. Click **Randomize** for a new take on the same type, or **Undo** to go back.
5. Click **Export Model To Project**. The model appears in **Database › 3D Models** like an imported one, ready to place on a map or assign to a vehicle, weapon or armor.

Use **Save Design** instead when you want to keep the settings without making a model yet. See [Saving and exporting](#saving-and-exporting).

## Finding a type

The left column groups types into sections: Banners & Flags, From Picture, Containers, Nature, Space, Weapons, Furniture & Interiors, Vehicles, Wasteland & Salvage, Wearables, Tools & Gear and Instruments. Large families are split further into Historical, Fantasy, Modern, Wasteland and Sci-fi groups.

- Click a section's header, or press Enter or Space on it, to fold it. Folds last for the session.
- Type in the search box to show every matching type with its section open. Search also matches section and group names, so "sci-fi" finds energy weapons.

Some older or duplicate types are no longer listed (for example the Character Builder's simple axe, spear, staff, bow and shield, or the accessory versions of swords, daggers, books and the guitar). Designs saved with them still open.

## Randomize and Undo

**Randomize** rolls a new version of the current type. The boxes beside it choose what changes: any mix of **Shape**, **Colors** and **Design** or **Details**, depending on the type. All ticked is **Everything**. The choice is remembered per kind, and the type itself never changes.

**Undo** and **Redo** cover every edit, including a roll. Dragging a color picker updates the swatch as you drag; releasing it makes one undo entry and rebuilds the prop once.

## Choosing a picture

Many props can show a picture from the project's `img/pictures` folder: flag and shield emblems, garment and accessory symbols, vehicle insignia, container markings and the From Picture types. In the picture chooser, **Import picture** copies your own artwork into `img/pictures` and selects it. If a file with that name exists, the copy gets a suffix instead of replacing it.

## Banners & Flags

- **Flag, Streamer, Banner:** a flag on a pole, a long pointed streamer, or a tall banner down the pole.
- **Pole:** a metal flagpole, a wooden staff, a wall bracket or a crossbar banner. Set the height, finial (ball, spearhead, eagle or none), the halyard rope on a metal pole, and colors. A wall bracket has its own **Placement height**.
- **Cloth:** the shape (1:2 to 1:1, streamer, pennant, swallowtail, the tall 3:2, 2:1 and pole banner, or Custom), width from 0.15 to 6 m, height up to the pole, the fly end (square-cut, swallowtail or pointed) and the fabric (cotton, silk, heavy wool, worn or tattered).
- **Design:** a background pattern and up to eight emblems over it.
  - Patterns: solid, bands (2 to 5 either way, each its own size), stripes, cross (arm width, centered or toward the hoist), saltire, quartered, checkered, diagonal bend, canton (size, corner and a grid of stars), hoist triangle, border, or a whole-flag picture. Each region has its own color.
  - Emblems: star, circle, crescent, shield, sun, eagle, cross, crown, sword, laurel wreath, cogwheel, skull, tree, or a picture (in its own colors or one color). Place one at a snap point or freely, then set its size, turn, color and mirror. Repeat it as a ring or a row. ▲ ▼ reorder the list and ✕ removes an emblem.
  - Presets: made-up kingdoms, cities, guilds, houses, a republic and an order.
- **Wind:** calm to storm, gusts and direction.

**Hanging banners** hang one or more banners from a pole, an iron rod, a rope or a wire, 1 to 8 tiles long. The ends rest on wall brackets or posts, or run from wall to wall. A rope or wire sags in a natural curve. Banners come as rectangles, swallowtails, points or bunting. Each banner can have its own place and length, and every other banner can carry a second design. The span runs along the x axis, with the origin at the middle of the span on the ground: turn it 90° for a north–south street. The readout gives the size to place it at.

## From Picture

Choose a picture, then pick one of these types:

- **Cut-out:** the picture's outline as a solid board. The outline is **Automatic**, **Transparency** (the picture's transparent pixels) or **Background color** (the picture's background color removed). Background color also clears matching color inside enclosed openings, so rings and letters keep their holes; use Transparency when same-colored details inside should stay solid. Set the height, thickness, edge, back and stand. A picture in separate pieces sits on a backing plate.
- **Turned:** half an outline spun round into a pot, vase, bottle or column, from the picture's silhouette or from points you drag over it. Set the height, segments (64 by default, up to 128), top, wall thickness and surface.
- **Framed:** a painting, poster, hanging banner, crate or book.
  - Frames: plain modern, ornate gilded, rustic wood, thin metal, shadow box, clip frame, or none. Each has a width, depth, rounded or beveled edge, and a material (gold leaf, silver, dark or light wood, painted, black metal).
  - A frame can have a mat and glass. It hangs from a wall hook or stands on an easel or a table stand.
  - Presets: museum gilded, gallery modern, rustic, and poster in a clip frame.
  - A crate takes wood, metal or rope banding, with the picture on all sides or the front only. A book takes a cover color, thickness and spine bands.

## Weapons

Every weapon type has its styles as one-click tiles (switching style keeps colors and materials), 🎲 **Shuffle** for a new take, a size control and a few material and color picks.

- **Swords & Blades:** longsword, katana, scimitar, rapier, greatsword, dagger, machete, falchion, and energy swords.
  - **Blade:** length, width, curve, taper, thickness, tip, single or double edge, fuller and serrations.
  - **Hilt:** crossguard, disc or basket guard with its size and the bend of its arms; grip length, wrap and color; the pommel.
  - **Look:** steel, damascus or bronze blade; steel, gilded, bronze or black iron trim; a glowing edge or blade.
- **Firearms**, in Modern and Sci-fi groups: pistol, revolver, rifle, shotgun, submachine gun, sniper rifle, blaster pistol and rifle, plasma cannon, railgun, laser rifle, ion pistol, pulse carbine, arc caster, particle lance, gravity cannon and micro-missile launcher.
  - **Body:** barrel, receiver and grip. Each preset starts in its own receiver **Style** (Slide and frame, Classic, Carbine, Stamped steel, Bolt action, Sealed shell, Open frame, Armored), and any gun can take any style.
  - **Parts:** magazine (box, ribbed drum, revolver cylinder, tube, energy cell or none), stock, sight (aperture and post, red dot, or a scope on rings), muzzle (plain, ported brake, suppressor, flash hider or finned emitter), rails, forend, glowing coils and capacitor banks.
  - **Look:** body finish (gunmetal, polymer, chrome or painted), grip and stock, paint and glow color.
  - The preview stands a gun upright with its right side to the camera. It saves lying down.
- **Axes & Hammers, Spears & Polearms:** hand axe, battle axe, war hammer, maul, flanged mace, morning star, spear, halberd, glaive, trident and war scythe, with runes inlaid or glowing. A shape slider is named for the style (Beard, Curve, Tine spread and so on).
- **Bows & Crossbows:** longbow, recurve, horse bow, compound bow, crossbow, elven bow, energy bow, an arrow and a quiver of arrows. An arrow can sit nocked, or a bolt loaded in the crossbow.
- **Staffs & Wands:** wizard staff, druid staff, quarterstaff, cleric staff, bone staff, energy staff, and wooden, bone and crystal wands. Crystals and orbs can glow, and **Casts light** adds a light to the saved model.
- **Shields:** round, heater, kite, tower, buckler and energy shield.
  - **Design** is the flag designer laid on the shield's outline: a background pattern and up to eight emblems. "Center" is each shape's own middle, and a Border pattern follows the rim. Bare steel and energy shields take emblems only, painted on the metal or glowing over the energy field.
  - **Look** sets the face, rim and fittings, and **Wear** chips and scratches the paint.

Every sword and gun saves a hand rig (`rig.template` blade or gun, with its markers) in `model.json`. A character holds it through **Database › Weapons** the same way as an imported weapon.

## Nature

Trees, plants, rocks and alien flora to place one at a time. To cover ground quickly, paint foliage, bushes and rocks in the map builder instead.

- **Trees:** broadleaf (oak, ancient oak, maple, sacred tree with a shrine rope), conifer (spruce, fir, pine, cedar), palm (coconut, date, fan palm), birch (silver birch, birch clump, aspen), weeping willow, dead tree (dead, haunted, broken snag), bottle tree (baobab, bottle tree, dragon tree) and blossom tree (cherry, jacaranda, magnolia).
- **Bushes & Plants:** shrubs and a potted topiary ball, hedges, ferns and tree ferns, grasses and reeds, sunflowers, tulips, lavender, cacti, succulents, mushrooms (glowcaps glow) and ivy or hanging vines.
- **Rocks:** boulders, outcrops and scree, cliff chunks, basalt columns, hoodoos, standing stones (menhir, glowing rune stone, trilithon), natural arches and crystal formations.
- **Alien Flora:** lantern tree, glow stalks, fungus towers, parasol fungus, tentacle plants, whip fronds, crystal trees, pod plants, bulb clusters, coral fans, spore puffballs and spiral horns.

Each kind has one page:

- **Kind:** its presets.
- **Shape:** Height or Size, two sliders of its own (such as Spread, Gnarl, Droop or Tiers), and 🎲 **Shuffle**.
- **Look:** the season for trees and plants (spring, summer, autumn, bare, snow); the stone and its cover (moss, snow, sand, lichen) for rocks; the palette and glow for alien flora and crystals.

**Sway in the wind** (on by default, not offered on rocks) saves a looping Sway clip on one wind bone: the trunk stands still and the crown moves. The game always plays it. Models are in meters and stand on their origin; the readout gives the size to place them at in tiles. Triangle budgets: trees 35k, plants 12k, rocks 6k, alien flora 30k.

## Space

Planets, stars, moons, asteroids and cloud banks for sky and space maps. Each is generated from its settings and a **Seed**: the same seed always gives the same body, and **Shuffle** picks a new one.

- **Planet** and **Gas giant:** the **Type** list offers Earth-like, ocean world, desert, ice world, lava world, barren rock, toxic world and gas giant. Choosing a type sets its colors and sliders; the seed, size and motion stay.
- **Star:** a glowing sphere in a corona.
- **Moon:** a cratered grey sphere.
- **Asteroid** and **Asteroid cluster:** one rock with a grained, pitted surface, or a scattered field of them in one model.
- **Cloud bank:** a puffy cloud with a flat base.

A planet's page has four tabs:

- **Surface:** the type, and **Surface** (**Generated**, or **Custom picture** from `img/pictures`, with **Import picture** for your own map). A 2:1 world map (equirectangular) wraps the sphere best. A generated surface has **Ocean** (how much of it lies under the sea; **Basins**, **Lava seas** or **Frozen seas** on other types), **Landmass scale** (a few large continents to many small ones), **Mountains**, **Polar caps**, **Lakes & rivers** (Earth-like, ocean and toxic worlds), **Craters** and **Crater size**, **City lights** (or **Lava glow**) and five colors. Earth-like and ocean worlds also grow biomes on their own: forest where it is wet, desert where it is warm and dry, tundra and snow toward the poles and on high ground. A gas giant has **Bands**, **Turbulence** and **Storms** instead.
- **Sky:** **Clouds** (how much of the planet they cover) and their color, **Atmosphere** (the glowing rim past the planet's edge) and its color.
- **Rings:** **Show rings**, the **Inner edge** and **Outer edge** in planet radii, **Ring color** and **Ring opacity**.
- **Body:** **Diameter** in meters, **Detail** (the sphere's segments), **Picture size** (1024 × 512, 2048 × 1024 or 4096 × 2048; a 4096 body's model.json asks the game to keep its pictures at 4096, which it does except on weak or low-memory machines, where they show at 1024), **Axial tilt**, and **Spin** with its **Seconds per turn**.

A star has **Temperature (K)** (red at 2000 K, yellow around 5800 K, blue above 10000 K), **Brightness**, **Corona**, **Granulation** and **Sunspots**, or a custom picture for its surface (**Surface: Custom picture**), which glows as the painted one does. A moon has **Maria** (dark plains), **Craters**, **Crater size**, **Mountains**, five colors and the same custom picture choice. An asteroid has **Size**, **Rocks** and **Spread** (a cluster), **Elongation**, **Lumpiness**, **Ridges**, **Craters**, **Rock color**, **Color variation**, **Veins** (none, ice or metal) with **Vein amount**, and **Detail**. A cloud bank has **Width** in meters, **Height** and **Depth** (shares of the width), **Puffiness**, **Flat bottom**, **Cloud color**, **Shadow color**, **Opacity** and **Detail**. A cloud bank is made of soft overlapping puffs with no hard edge, so it reads as cloud from outside and when you fly through it; each puff fades as it turns edge on to the view, in the builder and in the game.

Planets, gas giants, moons, asteroids and cloud banks have **Glow** and **Glow color**: the body lights itself in that color, its own surface showing through (a planet's city lights or lava keep glowing as well). Stars glow by their **Brightness**.

**Randomize** on a planet has a **Type** box, ticked with Everything: it picks another kind of solid world, with that type's colors to start from. A gas giant stays a gas giant. At a **Picture size** of 2048 or 4096, a change first shows the body with a smaller picture and replaces it with the full-size one when that is ready.

Space bodies collide: the saved model.json lists collision spheres as `"colliders": [{ "at": [x, y, z], "r": radius }]` in the model's own units. Each rock of an asteroid or cluster has one sphere (two or three along a long rock) the size of its body, with only its higher bumps standing out; a planet, moon or star has one sphere for its body, not its atmosphere, corona or rings. Cloud banks have none, so ships fly through them.

With **Spin**, the saved model carries a looping **Spin** clip that the game always plays: the planet and its clouds turn about the tilted axis, the rings stay still. Clouds, the atmosphere, rings and a star's corona are blended (see-through) parts; city lights, lava and stars glow (glTF emissive).

Triangle counts at the default settings: a planet with clouds and atmosphere about 40k (16k for the sphere alone), a star 20k, a moon 9k, an asteroid 5,120 (80 to 20,480 by **Detail**), a 12-rock cluster 15,360, a cloud bank 500. A planet's pictures are at its **Picture size** (color, relief, and gloss and city lights where it has them; gloss, city lights and clouds stop at 2048); an asteroid's two at 1024 × 512, shared by every rock of a cluster. Each page shows its current count.

## Containers

Wine and wooden barrels, oil and explosive drums, supply and ammunition crates, stacked crates, a treasure chest, cargo crates, fuel canisters, coolant cells and data crates.

- **Shape:** size and construction: barrel staves and hoops, drum ribs, crate braces and handles, chest lids and locks, futuristic panels and bumpers. Round containers can lie on their sides; crates can stack.
- **Look:** colors and wear.
- **Markings:** text, symbols or a project picture.
- **Lights** (futuristic containers only): status lamps, glowing strips, and text, numeric, progress or picture displays. These animate through a saved **Lights** clip that the game plays.
- **Animated lids:** treasure chests (with hollow quilted velvet lid interiors) and single wooden crates export a `Lid` bone, hinge pivot, and on-demand **`Open`** / **`Close`** rules in `model.json` for **Play Model Animation**.

A **Colors** roll keeps the shape and light timing; a **Details** roll keeps the palette and size.

## Furniture & Interiors

| Group | Types |
| --- | --- |
| Furniture | Dining chair, armchair, sofa, bench, bar stool, office chair, dining table, coffee table, tavern table, desk, bed, cabinet, chest of drawers, bookshelf, workbench, throne, floor lamp, curved bar counter |
| Appliances | Refrigerator, microwave, cooking range, washing machine, dishwasher, kitchen sink, toilet, smart toilet, bathtub |
| Electronics | Television, desktop computer (monitor, tower, keyboard and mouse), and in Sci-fi a computer console and server rack |
| Medical | Medical bed, IV infusion stand, patient monitor, medical instrument trolley, surgical examination lamp, diagnostic scanner, medical treatment station, cryogenic pod |
| Panels & Fixtures | Sci-fi wall panel and wall controls |
| Elevators & Lifts | Walk-in Modern elevator, Vintage elevator, Industrial lift and Sci-fi lift |

The fabricator and holographic table are here too.

- **Shape:** width, height and depth in meters. Seating has cushion count and thickness, Plain, Tufted or Channel upholstery, back height and arm width. Storage has shelf, door and drawer counts and book fill. Supported forms stand on feet or a plinth. Consoles add keyboard angle, screen count, key rows and control knobs.
- **Look:** Modern, Rustic or Sci-fi style, with separate upholstery or body, frame, trim and accent colors. Frame material, roughness and edge rounding vary the finish.
- **Details:** small hardware, books, seams, keys and vents.

**Screens.** Consoles, computers, televisions, wall panels and microwaves show status, radar or landscape artwork, with a **Screen** switch and **Screen text** (up to 32 uppercase characters; clear it for no heading). The text is saved in the recipe and baked into the exported screen image. Computer, fabrication and medical screens also have **Animated display**, **Display speed** and **Display readout**: moving traces and bars exported as an animation. The readouts are decoration, not live data.

**Special controls:**

- **Medical bed › Details › Backrest recline** sets a 0–75° position.
- **Holographic table › Details › Holographic display** hides the projected model and leaves an emitter table, for example for an Effekseer effect.
- The fabricator's **Fabrication cycle** is saved in the model and plays in the preview.
- **Smart toilet** defaults to **Look › Shell finish › Chrome** with editable tint and roughness; its screen text is editable.
- **Interactive parts & lighting:** refrigerators, cabinets, cooking ranges, dishwashers, kitchen sinks, microwaves, washing machines, toilets, chests of drawers, desks, cryogenic pods and medical stations export rigged doors, lids, canopies or sliding top drawers with on-demand **`Open`** / **`Close`** rules in `model.json`; office chairs export **`Swivel left`**, **`Swivel right`**, **`Center`** and **`Spin`**; surgical lamps export **`Swing left`**, **`Swing right`**, **`Center`** and a real light source; and floor lamps export an always-on light inside the shade.
- **Elevators & Lifts** build full walk-in elevator cabs (**Modern elevator**, **Vintage elevator**, **Industrial lift**, **Sci-fi lift**) with hollow interiors sized for a character to walk straight inside and rise on a 3D map. Customize **Wall style** (solid cabin, panoramic glass, lattice cage, open platform), **Door style** (sliding doors, accordion scissor gate, overhead industrial freight gate, energy barrier, or open) with **Door opening** (default 100% open) and **Animate doors** (previews the door cycle live). Exported models include dedicated door parts, bones, pivots, and on-demand **`Doors open`** / **`Doors close`** animations in `model.json` that any map event can play via **Play Model Animation** (or edit in **Database › 3D Models**). Also customize **Controls** (illuminated push buttons for 2–12 floors, touch screen, holographic console, old-school brass operator lever, or industrial switch box, placed left, right, both sides, or on a center pedestal, plus emergency stop and exterior call buttons), **Floor indicator** (digital readout with editable **Floor text**, vintage brass pointer dial, or floor lamps), **Hoist rig** (overhead cables, hydraulic guides, anti-grav rings), and interior handrail, mirror, and ceiling light (**Casts light**).

## Vehicles

Vehicles come in Historical, Modern, Wasteland and Sci-fi groups:

- **Road and ground:** compact car, sports coupe, utility truck, armored rover, motorcycle and seven-seat minivan.
- **Historical:** horse-drawn carriage, ox cart and covered wagon. The draft animals are optional still meshes.
- **Wasteland:** scavenger buggy (an open cage), raider interceptor, salvage pickup, six-wheel scrap hauler, water tanker, fortified survivor bus (twelve seats), scrambler motorcycle and tracked recovery crawler. **Rust coverage** and **Patchwork variation** control the finish and repair layout, and cargo or roof racks fit where the model supports them.
- **Air and space:** hover transport, shuttle, survey drone, jet, helicopter, passenger airliner, orbital rocket, starfighter, exploration ship and freighter.
- **Utility walker.**

The tabs:

- **Shape:** dimensions in meters and the relevant proportions: wheel size, axle count and spacing, clearance, cabin height and length, engine size, wing span or stance. The original nine vehicles (compact, coupe, truck, rover, motorcycle, hover transport, shuttle, drone, walker) also have **Body style**: Rounded, Faceted or Armored.
- **Look:** body, secondary body, trim, accent and glass colors; a paint finish (**Enamel**, **Powder coat**, **Brushed alloy** or **Woven composite**); **Paint wear**, **Grime** and **Surface variation**; a **Paint scheme** (Plain, Coach stripe, Rally or Service markings); a **Custom marking** of up to 22 letters, digits and punctuation; and an optional **Insignia** from shapes or a project picture. Road and flight cabins offer **Cabin interior**, **Window opacity** and **Seat upholstery**; turning the interior off makes the windows opaque.
- **Details:** **Detail density**, **Tread pattern** (Road, All-terrain or Mud), spokes, racks, bumpers, cargo and tools, plus options for particular vehicles: **Rear wing height** (car and coupe), **Fairing** (motorcycle), **Flight equipment** (hover transport and shuttle), **Rotor protection** (drone), and **Armor thickness** or **Tool** (walker).

Some vehicles have their own controls:

- **Minivan:** three rows (2 + 2 + 3), **Sliding doors**, **Rear liftgate** and **Cabin cutaway**. The door and liftgate sliders set the pose that is saved.
- **Jet and starfighter:** **Canopy opening** slides the canopy back.
- **Passenger airliner:** 100 seats in 25 rows. **Cabin cutaway** opens the side to show the interior and is saved in the model; turn it off for a closed aircraft. It is a large model, up to about 330,000 triangles.

**Vehicle motion preview** shows what moves: doors swinging open, wheels rolling, landing gear folding, or fans and rotors spinning. The saved `model.json` carries these as rules the game plays by name ("Doors open", "Doors close", "Gear up", "Gear down", and spin rules for fans and rotors), editable in **Database › 3D Models**. Ground vehicles also save their wheel part names, axle centers and radii, seats and driver controls; motorcycles save the rider seat, hand and foot targets and the steering marker. To drive a saved vehicle, see [Authoring vehicles](AUTHORING.md#authoring-vehicles).

## Wasteland & Salvage

Set dressing in three groups: Garbage & Trash, Scrap & Rust, and Broken machinery. The eight types are garbage piles, trash bags, scrap heaps, rusted drums, discarded tires, broken generators, ruined consoles and wrecked engines.

Edit the size, spread, clutter, **Variation** seed, color, rust color and corrosion. Loose pieces settle onto each other when the prop is built, and the same seed always gives the same layout.

## Tools & Gear and Instruments

**Tools & Gear** holds bags, tools, sports gear and other held items, such as the suitcase, hammer, pickaxe, lantern and stethoscope. **Wires & Cables** in this section makes one wire or a bundle: an extension cord, a cable bundle, a hanging power line, a coiled cable or loose wires. Set the path (laid straight, sagging between two ends, coiled, or lying on the ground), length, sag, wire count and gauge, wire colors, a jacket, ties, and the ends (plugs, stripped ends, ring terminals or sci-fi couplings).

**Instruments** has Strings, Winds & Brass, Drums & Keys, Fantasy & Sci-fi, and Stage gear.

## Light fittings

**Tools & Gear › Light Fittings** has lamps with their light inside: ceiling panel, downlight, strip light, ring light, hanging lamp and caged lamp for ceilings; up and down light, light bar, spotlight on an arm, wall lantern and warning beacon for walls; and a floor uplight. **Light** sets the color, brightness, reach, beam width, whether it is steady, pulses or flickers, and how strongly the beam shows in the air. **Glow on the wall or ceiling** is a picture and costs no light. **Casts shadows** is off at first: turn it on for one lamp in a room, not all. The graphics card lights a scene with the nearest 32 lights.

On a 3D map a ceiling lamp hangs under the ceiling over the spot pointed at, in the 2D view too.

## Wall fittings

**Tools & Gear › Wall Fittings** has what makes a plain wall look used: a maintenance hatch, power relay, open service panel, cable run, pipe run, air vent, junction box, emergency locker, wall lamp, intercom and grab rail. Cable and pipe runs end at the same heights on both sides, so runs put side by side read as one long run; **Climbs the wall** turns one upright.

On a 3D map they go straight onto the wall pointed at, facing out. Drag to line up more. **Hang on walls** in the Objects panel does the same for any other model.

## Wearables

The Character Builder's accessories, each as a standalone model: hats, eyewear and headsets, masks, jewelry and ties, capes and scarves, packs and harnesses, nails and claws. Wearables also holds the full wardrobe of garments; see [Clothing equipment](#clothing-equipment).

An accessory has one page with three parts:

- **Shape:** overall size, then what the accessory has: style, fit, height or length, and its own options. A choker, for example, has its band (leather, velvet, metal links or lace), width, thickness, charm and studs. Caps have bill length, backpacks pocket count, and jetpacks vent count.
- **Look:** its colors, and a material for each part (original, metal, leather, plastic, fabric, velvet or glass).
- **Placement:** the origin (bottom, for a map; center; or the attachment point, for a character), the side it is worn on, and rotation. Loose pairs such as earrings and bracelets have **Pair spacing** for display on their own; attachment placement keeps their arrangement on the body.

## Clothing equipment

**Wearables** also contains every bundled wardrobe garment: tops and jackets, trousers and skirts, dresses and suits, armor, footwear and gloves, underlayers and clothing accessories. This includes the MakeHuman clothing and the Star Shift armor pieces. Search by garment name, outfit name, group or slot.

To make one:

1. Pick a garment in **Wearables**, or click **Edit as wearable prop** on a garment card in the [Character Builder](CHARACTER-BUILDER.md). The second way carries the garment's colors, details and the character's body settings into the Prop Builder.
2. On the **Garment** tab, set the shape, construction, material, pattern, wear and light controls that garment has. Authored clothing keeps its own texture unless you recolor it.
3. On the **Body Fit** tab, adjust the reference body the garment is fitted to. Changing to another garment keeps this body.
4. Click **Export Model To Project**.

The built-in Carol, Jolt, Max and Vay pieces start with **Body Fit › Preserve original tailoring**, which keeps their authored proportions. Turn it off to fit them to another body.

Garments made from outfits imported into the project are still edited in the Character Builder.

A garment saves the usual `prop.json`, GLB and `model.json`. Unlike a rigid accessory, it keeps its complete weighted skeleton, so the wearer's bones bend its sleeves, trousers and boots. To wear it in the game, see [Worn by a hero](#worn-by-a-hero).

For the best fit:

- Start from the character's own body settings: **Edit as wearable prop** does this for you. Bone fitting cannot work out an unrelated model's waist, bust or muscle shape.
- Export the base character in underlayers if it will change equipment. Equipping a garment does not remove clothing already baked into the character's model.

## Wearable symbols and patterns

**Cape**, **Scarf** and **Jetpack** have **Emblem › Symbol**. Each choice shows a small preview in the dropdown.

1. Choose a built-in shape, or **Picture** and then an image from `img/pictures`.
2. Set its size, horizontal and vertical position, and rotation. These are separate from the fabric pattern.
3. Transparent pixels show the fabric beneath. A picture keeps its own colors unless **Recolor** is on.

A cape's print faces outward on the back, over a plain inner lining. **Trim width** sets its painted bottom band. A scarf's fabric is Solid, Stripes or Checks with a **Pattern scale**, and its symbol sits on the hanging front.

Procedural torso clothing (shirts, jackets, tunics, dresses and undersuits) also has **Emblem**, placed on the left or right chest, the front or the back. Imported clothing and rigid armor do not offer it. **None** removes a symbol and leaves the fabric pattern as it is. The same controls appear on the Character Builder's Outfit and Accessories cards.

The printed texture is saved inside the GLB, and the recipe keeps every control. A symbol adds no geometry.

## Worn by a hero

A wearable saved here can be worn in the game:

1. In **Database › Armors**, pick the saved prop as the armor's **3D Model**.
2. Equip that armor (or accessory) on a party member with a rigged humanoid model, imported or built in the Character Builder.

The hero then wears it on the map and in battles fought on the map.

- **Rigid accessories** (a helmet, a gauntlet, a pack) record in `model.json` which body part carries them and where the reference body's joints were. The game lines the prop up with the same part of the wearer, joint to joint in direction and length, and that bone carries it through every motion. Use the 3D Model row's **Scale** and turn values to adjust the fit for one armor.
- **Garments** are fitted to the wearer once, when equipped; after that the wearer's bones bend them.
- Enclosing helmets and hoods hide the wearer's head hair. Closed helmets and gas masks also hide facial hair. On bodies made in the Character Builder, skin under opaque clothing is hidden. Taking the item off restores all of these.
- A Grappler worn this way is the one a Tactical grapple fires from: the line leaves its barrel. In the Demo, the Grappler (armor 114, `3d/Props/Grappler`) is worn by Fleagus, Carol, Jolt and four other actors.

## Saving and exporting

**Save Design** keeps the prop's settings and a picture in the Forge without making a model: `forge/prop_3d/props/<group>/<name>.json` and `.png`. Choose the group under **Group**: **No Group**, an existing group or **New Group**. Saving under the same name replaces the earlier design without asking; saving into another group moves it.

**Export Model To Project** writes `3d/Props/<name>/`:

| File | Contents |
| --- | --- |
| `<name>.glb` | The model, with its textures inside. Cloth is skinned to bones and carries a three-second loop, the clip **Wave**, baked from the cloth simulated in the builder. Nothing is simulated in the game. |
| `model.json` | How the game shows it: looping clips that always play (Wave, Sway, Lights), and the origin where the prop stands. Weapons add their hand rig, hanging banners add `span` (length in tiles, axis, origin), vehicles add wheels, seats and motion rules, and wearables add `wear` (see below). |
| `prop.json` | The recipe, which the builder reopens. |
| `thumbnail.png` | The picture **Open** shows. |

Every prop rests on the floor except wall-hung ones (a painting on a hook, a bracket flag, a span on brackets), which keep their height.

`wear` names the rig part that carries the prop (`RightLowerArm`, `Chest`, `Head` and so on) and the reference body's joints in the model's own coordinates. A pair spread apart for display (earrings, bracelets) has no `wear`.

**Open** lists your saved designs (ungrouped first, then each group; ✕ deletes one), then **Exported Models**. Choose one to load it for editing.

A saved model does not change when the builder's generators improve. Open it and export it again to pick up the changes.

## Sprite sheets and pictures

**Export Sprite Sheet** draws the prop as a character sprite sheet in `img/characters`, turned to face each direction, with its loop (cloth in the wind, a tree's sway, a container's lights) spread over the frames.

- **Directions:** 1 (one row, shown whichever way the event faces), 4, or 8 (an `[8D]` sheet).
- **Frames:** 1 to 12 per row. A prop with no loop needs only one.
- **Frame width (px):** 16 to 1024. The height follows the model and is shown before you export. **Character scale** sets the width the prop would have beside exported characters.
- **Camera angle** (0–60°), **Look** (Smooth, Pixel art, or Pixel art, drawn) and **Outline**.

The file is named like `!$Name[4F].png`, `!$Name[1D][8F].png` or `!$Name[8D][6F].png`: one character per sheet, drawn where it stands.

**Export Picture** saves the current camera angle, zoom and pose as a PNG in `img/pictures`. Width and height are each 16 to 4096 pixels. **Transparent background** removes the studio floor and walls.

## In the game

The game lights each face of a prop by the way it turns, and still props also carry soft shading in their colors so carved detail reads under any light. Glowing edges, coils, screens and emitters glow (glTF emissive). Clips saved with a prop (cloth Wave, tree Sway, container Lights, animated displays) play on their own.

## Limits

- **Worn equipment** is not shown in a Classic battle's Battle Room or in the Database's previews.
- **A rigid wearable is sized by the length of its body part**, not the wearer's girth: a gauntlet on a heavy arm can sink in. Use the 3D Model row's **Scale** to correct it.
- **Garments** cannot match a very different body shape, and extreme bends or layered armor can still show clipping. The Character Builder's secondary cloth simulation is not part of a saved wearable; loose hems follow the body's bones.
- **Vehicles** are models with motion rules. Flight craft and walkers have no flight or walking behavior of their own, and a furnished interior does not add passengers.
- **Salvage piles** are static set dressing, not physics objects.
- **Space bodies:** a planet's atmosphere is a rim of three see-through shells, not a lit sky; city lights glow on the day side too, where they are faint. Planets and moons are lit by the map's light like any prop.
- **Sprite sheets** are limited to 16,384 pixels per side and 64 megapixels in total. Very tall props are scaled down to keep frames within 1024 pixels high. Larger combinations show a size message and cannot be exported.
