# 3D Character Builder

The 3D Character Builder makes a character with sliders and pickers and saves it to your project as a rigged 3D model, as 2D sprite sheets, or both. It builds humans and humanoids of any species, Slimefolk, and non-humanoid creatures. This page covers making a character, each tab, saving and exporting, sprite sheets, Character Groups and the limits.

The Forge lists the builder as **2D/3D Character Builder**.

## Making a character

1. Open **Forge › 2D/3D Character Builder**.
2. On **Species**, choose **Humanoid** or **Non-humanoid**, then a species or animal tile. It sets the body, face, skin, eyes and features to start from.
3. Shape the body, face, hair and colors under **Body**, and dress the character under **Outfit**.
4. Type a name in **Name** on the toolbar.
5. Click **Export Model To Project** to save a 3D model, or **Export Sprite Sheet** to save 2D sheets. Click **Save Design** to keep the settings for later editing without making a model.

Everything a species tile sets stays editable. **Reset** returns to the species' starting point, and **↶ ↷** undo and redo.

## The toolbar and the view

| Control | What it does |
| --- | --- |
| **Name** | The character's name, used for saved files. |
| **↶ ↷** | Undo and redo. |
| **Randomize** | Rolls the parts ticked in the list beside it: Gender, Body, Face, Hair, Outfit, Colors and Body art (Shape and Colors for a creature or Slimefolk). With everything ticked it rolls a new character; untick Gender to keep the current gender. It leaves **Anatomical detail** as set. |
| **Reset** | Returns to the species' or creature's starting point. |
| **Open** | Shows saved designs (by group) and exported models as pictures. Click one to load it. **✕** on a design deletes it after asking. |
| **Group** and **Save Design** | Saves the settings as a design in the chosen group. See [Saving and opening](#saving-and-opening). |
| **Generate Group** | Opens [Character Groups](#character-groups), where a group can share this character's outfit and accessories. Humanoids only. |
| **Export Sprite Sheet** | Opens the [Sprite view](#the-sprite-view). |
| **Export Model To Project** | Writes the 3D model. See [Exporting a 3D model](#exporting-a-3d-model). |

In the view, drag to turn the character and use the wheel to zoom. **Whole Body** and **Face** frame the view, and **Sprite** switches to the sprite sheet workspace. The **Pose** list on the right previews the character in any of its poses (see [Poses and saved motions](#poses-and-saved-motions)). A preview pose does not change the saved Idle.

Every section in the side panel folds by its header.

### Catalog pictures

Hair styles, species, outfits, garments and accessories are chosen from picture tiles. For humanoids the tiles show a mannequin, not your character: one per sex, grey for what is worn and plain for hair. Click a tile to see the choice on your character in the main view. Creature tiles show the creature itself.

Pictures load progressively, visible tiles first. They are kept in the editor's data folder (`character-builder-previews`) and shared by every project, so they appear at once the next time. A garment taken from one of your project's own 3D models is drawn the first time it is shown.

When the Forge and the 3D map are open together, the window you click or focus animates and the other pauses. Switching to another application pauses both.

## The tabs

The tabs are grouped. For a humanoid:

- **Species**
- **Body**: **Shape**, **Face**, **Hair**, **Colors** and **Body art**
- **Outfit**: **Clothing** and **Accessories**

A non-humanoid creature has **Species**, **Body**, **Gear** (four-legged animals) and **Colors**. Slimefolk have **Species**, **Body** and **Accessories**.

**Extreme proportions** (on Shape and Face) lets every slider run past its natural range. The natural part of each track is shaded.

### Species

Choose **Humanoid** or **Non-humanoid**, then a tile. Humanoid species come in four groups:

- **Common:** Human.
- **Fantasy:** Vampire, Elf, Dark elf, Dwarf, Halfling, Gnome, Orc, Goblin, Troll, Ogre, Merfolk, Centaur.
- **Beastfolk:** Insectfolk, Lizardfolk, Dragonborn, Hydrata, Birdfolk, Catfolk, Werewolf, Wolffolk, Rabbitfolk, Minotaur.
- **Otherworldly:** Tiefling, Demon, Angel, Fairy, Undead, Grey alien, Klingon, Vulcan, Ferengi, Andorian, Cardassian, Android, Slimefolk.

Choosing a species starts from its own defaults, including dimensions, colors and equipment. Changing species clears the previous species' own features (antennae, paired heads, extra arms and so on). Some species start with features worth knowing:

- **Klingon, Vulcan, Ferengi, Cardassian and Andorian** have male and female bodies with the same proportions controls as other humanoids. Their ridges, lobes and folds are **Face** sliders that any humanoid can use (see [Face](#face)). Andorians start with two antennae, sized and colored under Body.
- **Insectfolk** start with **Extra arms › Insect arms**: a second, full-sized pair of arms with their own joints that follows the main pair's motions.
- **Androids** start with **Mechanical parts › Android circuitry**: open service panels in the chest, forearms and shins, and a transparent cranial shell over a circuit brain. Hardware and light colors are editable.
- **Hydrata** has two horned dragon heads on two necks, green scales and a dragon tail. Both heads animate and export with their own bones. It can't wear single-head helmets, hats or face accessories. The paired head is also a **Head** choice under Shape.
- **Werewolf** starts furred all over.
- **Slimefolk** is shiny, see-through goo with large glossy eyes. Its Body tab sets **Shape** (from a slime mound to a goo person whose legs melt into a puddle), size, feelers, color, core color, translucency, glow, bubbles and eyes. It wears hats only. Switching to or from Slimefolk starts the other species fresh.

For non-humanoids, see [Creatures](#creatures).

### Shape

**Build** holds gender, age, height, weight, **Fat bounce**, muscle, **Proportions** (Average to Ideal, an idealized build with a refined face, 70% by default) and head size. Muscle past average adds bulk; weight and muscle combine.

Below Build are folded groups of finer sliders: **Proportions** (limb lengths, hand and foot size), **Torso**, **Bust** (size, firmness, **Bust bounce**) and **Arms and legs** (fat and muscle per limb, calves, toe length).

Then the body's parts:

- **Head:** the head type (human or another species' head) and its additions: horns, ears, antennae, fangs, beak, tusks, whiskers and alien eyes, each with its size and colors.
- **Tail** and **Wings.** A merfolk's tail and a centaur's horse body are set here too.
- **Body hair:** an amount, a **Pattern** (None, Light, Natural, Very hairy, Furry body, Werewolf, Custom) and a slider for each region (face, neck, chest, belly, back, shoulders, upper arms, forearms, hands, armpits, pubic, buttocks, thighs, lower legs, feet). Its color follows the hair unless you choose one. **Fur** adds a fur coat over the skin, with **Fur length**.

**Bounce.** **Bust bounce**, **Butt bounce** (under Torso) and **Fat bounce** (belly, side hips, thighs and calves) control soft-tissue movement on their own. Each defaults to 15%, a very slight response. 0% turns a region off, the normal range reaches 100%, and Extreme proportions extends it to 400%. Size, weight and muscle change the response. Fitted cloth moves with the skin; metal armor stays rigid. The movement is baked into the saved motion clips.

**Anatomy.** Anatomical detail is off unless **Anatomical detail** is checked beside Extreme proportions. Randomize leaves it as set. When checked:

- **Shown as** (By gender, Male or Female) chooses the anatomy.
- **Bust** gains **Areola size**, **Nipple size**, **Nipple projection** (Flat to Raised, up to 10× with Extreme proportions) and **Areola color**.
- **Genitals** shows **Length**, **Girth**, **Testicles**, **Foreskin** and **Paired male anatomy** (two shafts with a shared scrotum; Klingons default to it), or **Mons**, **Labia**, **Inner labia**, **Clitoris size** and **Fold depth**.

Clothing covers these areas. Four-legged creatures show the anatomy controls that fit their species and sex.

### Face

A human's head is modelled on real average faces, blended from female to male by **Gender**. The sliders below shape it from there, along with **Ancestry**, age and build; hair, brows, lashes, beards and worn items fit whatever shape it takes, and it blinks, talks and makes every expression with its own teeth and tongue.

- **Expression:** preview an expression, click **▶ Talk** to see the mouth move, and set **Expressiveness** (Subtle to Anime), **Blushing** and **Blush color**. Face sheets and the saved model's expressions follow these settings.
- **Ancestry:** a **Heritage** choice (European, Middle Eastern and North African, Sub-Saharan African, South, Central, East and Southeast Asian, Native American, Latin American, Pacific Islander, Aboriginal Australian, or Mixed) sets the face's blend; the skin color stays as you chose it (**Randomize › Colors** picks a tone from that people's range). The **African**, **Asian** and **European** sliders under it fine-tune the face.
- **Head and neck**, **Head shape**, **Forehead and brows**, **Eyes**, **Nose**, **Mouth and jaw** and **Ears**: groups of shape sliders. **Cheekbones** sets the upper ridge; **Cheeks** sets soft fullness.
- **Eye style:** Natural, Anime or Small, plus **Eye width** and **Eye tallness**.
- **Muzzle and face:** **Cranial ridges**, **Nose folds**, **Cranial lobes**, **Ear bowls**, **Forehead spoon**, **Facial ridges**, **Neck webbing**, **Snout**, **Muzzle narrow**, **Flat face** (for a beak) and **Hide ears** (with **Ear holes**). Combine these to make your own species.

### Hair

There are 54 hairstyles, among them Long curly and Very long curly, each with color, tip color, length, volume, curl, bangs, receding hairline, highlights and part. Strand-based styles also have density, frizz and lock thickness. The face-covering side fringe can cover an eye; **Bangs** removes or deepens it and **Part** chooses its side.

**Facial hair** has 20 choices including None. **Brows and lashes** grow along the brow ridge and the lids' edges, so they follow any face shape.

### Colors

- **Skin:** **Fantasy skin** (Stone, Marble, Volcanic, Frost, Moss) sets several skin settings at once and shows the one the character has; **None** takes it off. Then **Skin color**, **Markings** (freckles, scales, stripes, spots, fur, feathers, decay, panels, chitin plates, tribal marks, patches, moles, scars, veins, stone, marble, lava cracks) with their color, strength and scale (freckles, beauty marks and scars are here), and **Belly color**.
- **Skin surface:** **Finish** (Natural, Matte, Satin, Oily, Wet) with **Finish strength**, and **Texture** (Natural, Smooth, Fine pores, Pronounced pores, Weathered) with **Pore detail** and **Pore size**. These are saved in the model's materials.
- **Makeup:** lips, blush and eye shadow.
- **Eyes:** iris color and size, pupil shape (Round, Slit, Bar, None) and size, catchlights and the whites of the eyes.

Color fields open the editor's color picker. A creature's Colors tab holds its coat or surface pattern and colors.

### Body art

Tattoos (including a picture of your own), paint, scars, implant lines and piercings; cyber limbs (replaced or plated), a cyber eye and face implants; cyber tails, wings, horns and ears; and one-click looks.

### Clothing

Dress the character from a preset under **Dress as**, or add garments one by one under **Garments**. Presets come in ten groups: Basics, Everyday, Workwear, Swimwear, Formal, Fantasy, Armor, Sci-fi, Wasteland and Cyberpunk. The catalog holds 74 outfit presets and 152 garments.

Each garment has its colors, trim, pattern, material and its own settings, such as sleeves, length, neckline, looseness, flare, open front and bulk. There is one garment per slot. Underwear and hosiery have their own slots under outer clothes and footwear, and armor goes over clothes. Full gloves hide nails without removing them from the character.

- **Material:** Cloth, Silk, Leather, Metal, Gold, Plastic, Rubber, Denim, Knit, Wool, Canvas or Suede. Each has its own fabric surface at true scale; Cloth picks a fabric to suit the garment (denim for jeans, jersey for a T-shirt).
- **Wear:** grime and fading, worn cloth, frayed hems, torn holes, patches and duct tape. **Patches and tape** turns those last two off.
- **Emblem:** a built-in symbol or a project picture on a torso garment, with size, position (left or right chest, front, back), rotation and color. Patterns stay separate. See [wearable symbols and patterns](PROP-BUILDER.md#wearable-symbols-and-patterns).
- **Armor style:** plate pieces are Smooth, Fluted or Riveted, and a breastplate can also be Anatomical. Leather armor is Moulded, Studded or Lamellar.
- **Lights:** sci-fi outfits have editable light layout, color, brightness and width. Zero brightness switches the glow off.

**Edit as wearable prop** on a garment card opens that garment in **Props › Wearables** with its settings and the body's proportions. See [clothing equipment](PROP-BUILDER.md#clothing-equipment).

**+ From model…** takes an outfit from one of your project's humanoid 3D models. Choose which body, arm, leg, boot and glove regions to take; the outfit is fitted to the current body. **Keep outfit** saves it in `3d/Outfits/`, and **Discard** restores the previous outfit. **✕** or right-click on a saved imported outfit deletes it after asking; Undo restores it.

### Accessories

The catalog holds 84 accessories in these groups: Face, HUD eyewear, Hats, Jewelry, Back, Bags and tools, Masks, Body details, Weapons, Performance, Sports, Cyber faces, Cyber masks and Implants. Cyber pieces come in four styles: Sleek chrome, Military, Salvaged and Glowing tech. A cape or scarf can carry an **Emblem**.

- **Held items** (swords, bows, shields, tools, instruments and so on) save with the character and follow the selected hand. Each hand holds one item.
- The **Grappler** is a launcher fitted round the right forearm (Tactical, Brass or Salvaged). Its harpoon is a separate part, `Grapple spike`, which a battle's grapple fires.
- **Preview › Weapon** lists saved project models that have Blade or Gun grip markers (see [Rigging](RIGGING-MODELS.md#things-held-in-a-hand)) and fits the chosen one to the right palm so you can check poses such as **Thrust** and **Bow**. It is a preview only: equip the weapon separately in the game.

## Creatures

**Non-humanoid** has 47 presets in five groups:

| Group | Presets |
| --- | --- |
| Land animals | Cat, Lion, Tiger, Dog, Wolf, Fox, Deer, Horse, Bear, Boar, Pig, Armadillo, Rabbit, Bull, Ram, Chicken, Duck, Turkey |
| Flying animals | Drake, Bird, Bat |
| Aquatic | Shark, Fish, Dolphin, Whale, Octopus, Squid, Stingray, Jellyfish, Anglerfish |
| Arthropods and crawlers | Beetle, Tick, Bee, Wasp, Mosquito, Fly, Butterfly, Dragonfly, Lobster, Worm, Spider, Crab, Centipede |
| Reptiles and amphibians | Snake, Lizard, Gecko, Frog |

Many presets have a type choice under **Body** that sets anatomy and starting colors:

| Choice | Types |
| --- | --- |
| **Cat type** | Domestic shorthair, Ragamuffin, Ragdoll, Persian, Maine Coon, Siamese, British shorthair |
| **Bird type** | Eagle, Owl, Crow, Sparrow, Pigeon, Duck, Chicken, Turkey, Parrot, Flamingo, Hummingbird, Penguin |
| **Bat type** | Little brown bat, Flying fox, Vampire bat |
| **Shark type** | Great white, Tiger shark, Bull shark, Hammerhead, Shortfin mako, Thresher, Whale shark |
| **Whale type** | Humpback, Blue whale, Orca |
| **Fish type** | Reef fish, Yellowfin tuna, Salmon |
| **Beetle type** | Ground beetle, Stag beetle, Rhinoceros beetle, Ladybird |
| **Crab type** | Shore crab, Fiddler crab, Blue crab |
| **Lobster type** | American lobster, Spiny lobster |
| **Worm type** | Earthworm, Tapeworm, Leech, Roundworm, Bristleworm, Goa'uld |
| **Snake type** | Python, Viper, Coral snake, Green tree snake, Cobra |
| **Lizard type** | Green lizard, Monitor, Desert lizard |
| **Gecko type** | Tokay gecko, Leopard gecko, Day gecko |
| **Frog type** | Tree frog, Poison dart frog, Toad |

The Body tab shows the controls that fit the body: head (ears, muzzle, teeth, mane), tail, horns, wings, fins and legs for animals; fin size and fin pairs for swimmers; arm count and length for octopus, squid and jellyfish; leg pairs for arthropods; segments for worms. Eye count, horns, spines, surface patterns and bioluminescence let you make monsters and aliens. Counts such as an octopus's eight arms or a spider's eight legs are editable. **Jaw opening**, **Tooth size**, **Dorsal height**, **Wing size**, **Wing spread** and **Antenna length** appear where they apply.

Four-legged animals have a real mouth with a jaw, tongue and teeth. **Head › Mouth opening** sets how far it rests open, and **Talk** tries it out. See [Talking animals](3D-FACE-AND-SPEECH.md#talking-animals).

**Gear** dresses four-legged animals: Companion wear (bandana, weather coat), collars, tack (harness, saddle, bridle and reins), barding (caparison, plate barding), packs, leg wraps and horseshoes, and regalia (cape, crown, headdress). The presets are Pet, Travel companion, Mount, War beast, Royal and Pack animal.

Each creature poses and moves with its own skeleton: walking, swimming, gliding, flying, crawling, slithering or hopping as fits the body. See [Exporting a 3D model](#exporting-a-3d-model) for the clips each body saves.

## Poses and saved motions

The **Pose** list is searchable. Humanoid poses are grouped under **Move**, **Fight**, **Rest** and **Exercises**, 51 in all; a creature lists its own poses.

When you export a humanoid, these clips are saved in the model, each assigned to an action name:

| Clip | Action | Clip | Action |
| --- | --- | --- | --- |
| Walk | `walk` | Lie Back | `lieBack` |
| Run | `run` | Lie Side | `lieSide` |
| Jump | `jump` | Fall | `fall` |
| Crouch Walk | `crouchWalk` | Wave | `wave` |
| Climb | `climbLadder` | Hip Bridge | `hipBridge` |
| Swim | `swim` | Lie Back Knees Apart | `lieBackBentWide` |
| Tread Water | `tread` | Sit Legs Apart | `sitWide` |
| Fight Stance | `fight` | Sit Knees Up | `sitKneesUp` |
| Sword Swing | `sword` | Hands and Knees | `handsKnees` |
| Guard | `defend` | Crawl | `crawl` |
| Thrust | `swordThrust` | Kneeling Back Stretch | `kneelingBackStretch` |
| Bow | `bow` | Fast Kneeling Back Stretch | `fastKneelingBackStretch` |
| Hit | `hit` | Straddle | `straddle` |
| Death | `death` | Upright Straddle | `straddleUpright` |
| Cast Spell | `cast` | Squat | `squat` |
| Throw | `throw` | Jumping Jacks | `jumpingJacks` |
| Dodge | `dodge` | Hamstring Stretch | `hamstringStretch` |
| Pistol Aim | `pistol` | Sit Up | `sitUp` |
| Rifle Aim | `rifle` | Pull Up | `pullUp` |
| Victory | `armsUp` | Push Up | `pushUp` |
| Pistol Aim Two Hands | `pistolTwo` | Crouch | `crouch` |
| Kneel Aim | `kneelAim` | Kneel | `kneel` |
| Prone Aim | `proneAim` | Sit | `sit` |
| Roll | `roll` | Prone | `prone` |
| Front Flip | `frontFlip` | Climb Wall | `climbWall` |
| Back Flip | `backFlip` | | |

Walk, Run, Jump, Swim, Tread Water and Climb are assigned to the walking, dashing, jumping, swimming, treading-water and climbing states. The model also saves an Idle.

Pull-ups hold fixed overhead grip points: place a bar in the scene to match.

## Saving and opening

**Save Design** keeps the settings without making a model. It writes `forge/character_3d/characters/<name>.json` and a `<name>.png` picture, in the folder of the **Group** chosen beside it (No Group, an existing group or New Group). Saving the opened design again replaces it, and choosing another group moves it. Saving over any other design of the same name asks first.

**Open** shows the saved designs by group, then the exported models. Choose one to load it.

### Exporting a 3D model

**Export Model To Project** writes `3d/Characters/<name>/`, asking before it replaces a saved character of that name:

| File | Contents |
| --- | --- |
| `source/<name>.glb` | The model, skinned on a humanoid skeleton with Mixamo-style bone names (a tail adds `Tail` to `Tail5`). Its textures are embedded (`skin.png`, `eyes.png`, `outfit.png`, `hair.png`, `lashes.png`, `brows.png`, and `bodyhair.png` and `areola.png` when used), with shading baked into vertex colors and the motion clips. |
| `character.json` | The settings, which **Open** loads. |
| `thumbnail.png` | The picture **Open** shows. |
| `model.json` | A humanoid's rig and motion assignments, a creature's quadruped rig, or a Slimefolk's wet surface. A humanoid also gets `model.rig.bin`. Other settings you made on the 3D Models page are kept. |

The model then appears in **Database › 3D Models** like an imported one, and the **Rig** tool places every marker from its bones. The GLB keeps its normal, glow, roughness, metalness and occlusion maps; the game lights them with the map's own lights.

What each body saves:

- **Humanoids** use the same motion library in the builder and the game (see [Poses and saved motions](#poses-and-saved-motions)). Loose garments carry baked cloth movement in their clips. A model's own imported clips and motions made in the Motion editor take priority over the saved assignments.
- **Slimefolk** save `goo.png` and `goo-glow.png` and six clips: Idle, Walk (a hop or an ooze), Attack, Hit, Death (a melt into a puddle) and Talk.
- **Swimming and crawling creatures** keep their own skeleton and save Idle, Swim or Walk, Glide or Run, Turn and Attack clips. They do not get a four-legged rig.
- **Birds and bats** save Walk, Run, Fly and Glide where they apply, and Attack. Fly is assigned to the airborne state; Glide and Attack are named actions.

An export captures the design as it was when you clicked. Edits made while it runs apply to the next export. Closing the builder or switching projects stops an unfinished export.

To update a model after an editor update, open its design (or the exported model) and export it again. The same goes for designs and sprite sheets: re-save or re-export them to pick up improvements.

## Character Groups

**Forge › Character Groups** (or **Generate Group** in the builder's toolbar) makes many characters at once to one description: a town, an army, a people. Each character is random within your choices.

The left side is a form of cards:

- **Group:** the group's name and the number of characters (up to 200).
- **People:** tick the species that may appear (**Select all** or **Humans only**), and set the share of **Women**. With two or more species ticked, **How common each species is** gives each a slider. Slimefolk, centaurs and merfolk are not available here.
- **Body:** **Age** (18 to 90), **Height**, **Weight** and **Muscle** each have two handles, the lowest and the highest. Below them, every other Body slider of the builder is available as a range: it reads **Any** until you move its handles. **Extreme proportions** and **Anatomical detail** work as they do in the builder.
- **Face and head:** the builder's face sliders as ranges, **Any** by default.
- **Colouring:** up to six **Skin**, **Hair** and **Eyes** colors each. An empty row means natural colors.
- **Clothing:** opens the **Outfits**, **Clothing pieces** and **Accessories** catalogs on the right, and sets **Who wears them** (the share with accessories), **How many each** and the **Cyber limbs** share. **Clothing colours** (up to six) puts everyone in team colors. **Same outfit for everyone** and **Same accessories for everyone** use the open character's: design one soldier, then make forty different people in the uniform.
- **What to create:**
  - *To keep editing:* **Save each character as a design**, in a design group named after the group.
  - *3D:* **3D models**, one per character, written where Export Model To Project writes them. This is the slowest output.
  - *2D sprites:* **Walking sprites** (Directions, frame size, Walk frames, Camera angle), **Side-view battlers**, and **Faces**. Walking sprites and battlers each have their own Body style, Drawing style, Outline and Shadow. **Face files** are either shared (eight characters per file, `img/faces/<Group>_Faces.png`) or one file per character with eight expressions. **Animation** gives faces 2 to 8 frames; one-file-per-character faces can be Talking or Changing expression, as a [face sheet](#faces-with-frames) is.

The right side has tabs:

- **Preview** shows the first 24 characters. **Shuffle** rolls different characters with the same choices. Click a character to open it in the builder; the group page keeps its description for when you return.
- **Outfits:** each character wears one of the ticked outfits. One always stays ticked.
- **Clothing pieces:** optional. Of each kind with pieces ticked, a character wears one of them in place of its outfit's (a dress replaces a top and a bottom).
- **Accessories:** optional accessories and cyber limbs.

Each set of tiles has **All** and **None**.

**Create** builds each character in turn on the builder's view, and **Stop** ends after the current one. Members are named `<Group> 01`, `<Group> 02` and so on. The same description and roll always make the same people. `forge/character_3d/groups/<Group>.json` lists each member's files.

## Sprite sheets

**Export Sprite Sheet** (or **Sprite** over the view) draws the character into a sheet the game uses as it is, with transparent edges. The sheet is redrawn as you edit the character, and **Export to the project** writes it.

| Sheet | File | Cells |
| --- | --- | --- |
| 8 directions [8D] | `img/characters/$Name[8D].png` | 12 × 8 frames, default 100 px |
| 4 directions | `img/characters/$Name.png` | 3 × 4 frames, default 48 px |
| Side-view battler | `img/sv_actors/Name.png` | 9 × 6 cells, default 64 px |
| Face portraits | `img/faces/Name.png` | 4 × 2 portraits |

Every frame of a sheet uses one scale, the largest at which all frames fit, centered with the feet on one baseline.

### The Sprite view

The settings sit in three cards beside the sheet: **Sprite sheet**, **Look** (or **Faces** for portraits) and **Export**. **◂ 3D model** goes back to the model.

**Sprite sheet**

- **Sheet:** one of the four layouts above.
- **Frame size:** the cell in pixels, with quick sizes 32, 48, 64, 96 and 144 (144 is three tiles in the game).
- **Frames** (8D and 4-direction sheets): 1, 3, 4, 6, 8, 10 or 12 frames per row. See [Multi-frame sheets](#multi-frame-sheets).

**Look**

- **Style:** Realistic, or RPG chibi (a big head, short limbs, big hands and feet). Chibi changes only the sheet, not the character.
- **Camera angle:** how far the camera looks down, 30° by default (15° for a battler).
- **Look:** Smooth; Pixel art (hard edges, a 32-color palette); or Pixel art, drawn (flat areas of a few colors, each with its own shadow and light; **Colors** sets how many, 4 to 24).
- **Outline:** a soft rim in the Smooth look, a ring of solid dark pixels in the pixel art looks.
- **Shadow** (off by default) lays the figure's shape on the ground in every frame. **Shadow angle** is a dial pointing the way the shadow falls (30° by default; drag it, hold Shift for single degrees, or use the arrow keys). **Shadow distance** is 0 (under the feet) to 200, with 100 the usual length. A shadow that runs out of room fades before the frame edge.

**On the stage**

- **Animations** plays each animation at the game's pace, labeled by action and direction ("Walk · Down"). **Whole sheet** shows the picture as it will be saved.
- The ground behind the sprite is **Transparent** (checks), **Grass**, **Dark** or **Light**.
- **Zoom** runs from a quarter to twelve times (−, + and Fit, or Ctrl with the wheel).
- **Frame edges** draws a one-pixel line round every frame, in a color you choose, to show what the game will cut. It is never saved.

### Faces with frames

The face portrait sheet is head and shoulders, **Three-quarter** or **Front**, with the eyes on one line in every cell. **Expressions** picks eight from a preset (Everyday, Battle, Story) or one by one. **Background** is transparent or a solid color.

**Frames** runs from 1 (a still portrait) to 8. With more than one, the file name carries the count (`img/faces/Name[4F].png`) and each of the eight faces is set to **Talk** or **Sweep**:

- **Talk:** the first frame is the expression with its mouth at rest. Choose a mouth shape for each frame after it, least open first, for example "Lips closed (m, b, p)" to "Wide open (ah)".
- **Sweep:** the frames go from the neutral face to the expression. Play it with **Play once** in the Show Text command.

The Sprite view plays each face as the game will. How the game plays them is in [AUTHORING.md](AUTHORING.md#face-sets-with-frames).

### Sheet layouts

The [8D] sheet, in blocks of 3 frames × 4 rows (rows down, left, right, up; diagonal blocks down-left, down-right, up-left, up-right):

| | Columns 1–3 | 4–6 | 7–9 | 10–12 |
| --- | --- | --- | --- | --- |
| Rows 1–4 | walk | walk, diagonals | dash | dash, diagonals |
| Rows 5–8 | carry (arms up) | carry, diagonals | attack | jump, guard, cast, down (facing down) |

Each walk row is MZ's three frames: a step, standing, the other step. The side-view sheet holds MZ's 18 motions in order (walk, wait, chant, guard, damage, evade, thrust, swing, missile, skill, spell, item, escape, victory, dying, abnormal, sleep, dead), each from the closest pose the character has.

### Multi-frame sheets

With **Frames** set to anything but 3, the file name carries the count: `$Name[8D][8F].png` is eight directions and eight frames, a grid of 32 × 8 cells. These sheets play forward (`0…7, 0…7`), while MZ's three-frame sheets keep their `0, 1, 2, 1` stepping. Walk and carry cycles sample the walking clip at every column.

Multi-frame sheets are on by default. To slice every sheet as three frames instead, uncheck **Multi-frame Sheets ([NF])** in **Database › Reactor Features** (also under **Database › System 2 › Compatibility**). Exporting a sheet does not change this setting.

## Web editor

The web build of the editor includes everything the builder needs: the body pack, eye texture, clothing and expression packs, imported outfit data, the motion library and the picture workers. These stay available when **Pack files into archives** and **Don't bundle unused files** are on.

In the browser, exported models are stored in the browser project (IndexedDB), and the export reports success only after the files are written. After updating the editor, rebuild and replace an older web export to get the current files.

## In a game

**Database › Character Creation** lets players choose an actor or build their own character with the same modules, in single-player and online games. Its sliders, hairstyles, outfits and species come from the Forge's data, so additions here reach games at their next build. A finished character carries mouth shapes, so it talks in Show Text and with a player's voice. See [Online worlds](DESIGN-ONLINE.md#using-it-today).

## Where the body comes from

The base mesh, shape targets, skeleton, eyes and clothing helpers come from MakeHuman, released under CC0 (no credit needed, any use). Garments, hair, accessories, species features, creatures and painted skins are generated by the builder.

## Limits

- Clothes on bodies far past the natural range are not finished. Plate armor follows a heavy body to about 300% weight, and cloth breaks up at the top of the Extreme range. Extremely folded imported outfits can also need adjustment.
- Long hair clears bulky back armor, but sharp bends and small overlaps can remain on thick armor.
- Cloth and soft-tissue movement are baked into the saved clips, not simulated in the game. They don't react to collisions or impulses in the game world.
- Hair does not move on its own.
- Character Groups make adults only, up to 200 per group. Slimefolk, centaurs and merfolk are made one at a time in the builder.
- A group can't yet be placed on a map as events, and a saved character can't yet be bound to an actor from the builder.
- Creature models are visual models and animations. Flight, water navigation and encounter behavior are set in your project's gameplay systems.
- The game's lighting keeps color and normal detail but not every finish of the preview, such as a fish's iridescence.
- Opening the builder can stall briefly while the first character and the 3D view are set up.
