# RPG Reactor 0.99.8.2

## Highlights

Tactical battles get a facing step: turn each unit as its turn ends, with blows from the side and from behind hitting harder by an amount you set. Switches and variables get a page of their own in the Database, with search and every place each one is used. The Character Builder gains long curly hair and fuller lips for every heritage, and the map editor's zoom, Save As and Resize Map behave.

## Pictures

![Switches & Variables](../media/releases/0.99.8.2/01-switches-variables.jpg)

Name switches and variables on a page of their own, search them, and see every event, common event and troop that uses each one.

![Choose a facing](../media/releases/0.99.8.2/02-choose-facing.jpg)

At the end of a turn, turn the unit with the arrow keys or the mouse: the yellow tile marks the way it faces.

![Side and back damage](../media/releases/0.99.8.2/03-battle-settings.jpg)

Database › System 1 › Battles sets how much harder a blow from the side or from behind hits.

![Long curly hair](../media/releases/0.99.8.2/04-curly-hair.jpg)

Long curly and very long curly hair in the Character Builder, with fuller lips for every heritage.

![A battle aboard the Shuttle](../media/releases/0.99.8.2/05-shuttle-party.jpg)

Begin a Tactical battle aboard the Shuttle and your party stands beside it, ready to fight.

## New
- **Choose which way a unit faces:** in a Tactical battle, each of your units ends its turn with you turning it with the arrow keys or the mouse, since a blow from the side or from behind does more damage. How much more is set in **Database › System 1 › Battles** (120% and 150% unless you change them). A long vehicle that has no room to turn says so.
- **Moving a large unit:** point anywhere the Shuttle's body (or any unit covering several tiles) could go, and the cursor takes the nearest place it can stop.
- **Switches & Variables in the Database:** rename switches and variables on a page of their own, with a search by name or number, filters for named and unused ones, and every map event, common event and troop that uses the one you pick, each a click away. Names can hold emoji, and you can set how many there are. Edit Names in the switch and variable picker, a Global Search result, or Go to Switch / Go to Variable on an event command's right-click menu opens the page at that one (contributed by Xehanort88, refined since).
- **Long curly hair:** the 3D Character Builder has two new hair styles, Long curly and Very long curly, with round curls falling over the shoulders and down the back.

## Fixes
- **Character Builder looks:** dark hair no longer shows silver slivers along its locks; the long curly styles no longer have curls standing up from the crown; full lips no longer show grey notches where they meet.
- **Capes and the floor:** a long cape on a large body no longer dips through the floor as the character sits up from lying down.
- **Starting a Tactical battle aboard the Shuttle:** your party now stands beside the Shuttle and takes part, instead of standing unseen inside its hull, and the Shuttle no longer sinks into a building next to it or passes its nose through buildings as it moves.
- **Zooming a map with animated 3D props:** on a 2D map with animated 3D props (Deck Drill in the Demo), the map no longer stops redrawing, so zooming no longer cuts the map off and stretches it.
- **Random mode explains itself:** turning on Random mode with a single tile picked now shows a note: pick two or more tiles in the palette, and each painted cell takes one of them at random.
- **Heritage keeps your skin color:** in the 3D Character Builder, choosing a heritage for the face no longer changes the character's skin color. Randomize › Colors still picks a tone that suits the heritage.
- **No grey patches under the jaw:** in the 3D Character Builder, the underside of a character's jaw no longer shows grey patches when seen from below.
- **Lips in the 3D Character Builder:** Sub-Saharan African lips are full and clearly colored instead of sunk into a puffy upper lip, lips on dark skin stand out from it, an East Asian face no longer shows a band of lip color on the chin, and the line where the lips meet is smoother.
- **Expressions keep the body's shading:** in the 3D Character Builder, setting a facial expression no longer makes a full bust's shading turn lumpy.
- **Skin choices in the Character Builder:** Colors › Skin has Fantasy skin (Stone, Marble, Volcanic, Frost, Moss), which now shows the one your character has instead of always "Choose…", and None takes it off again. Freckles, beauty marks and scars are under Markings only, and each marking now comes in its own color without changing the skin color.
- **Space looks like space:** the sky of the map below shows only near the crossing into it, so a dogfight just above it in Orbit is no longer fought under a half-blue sky.
- **Moving an event keeps its number:** an event cut and pasted on the same map is moved, not copied, so the commands that name it (a movement route, a self switch) still find it.
- **Show Choices asks before deleting:** taking away a choice, or setting When Cancel to Disallow, asks first when that branch holds commands. A When Cancel or Default that names a choice with no text is pointed out, no longer quietly changed.
- **Map zoom stays where you put it:** making the editor window larger or smaller no longer changes the zoom of a small map, and you can zoom out past the whole map, with the background showing round it. A small map still opens fitted, and Fit shows the whole map again.
- **Save Project As leaves the original alone:** it asks for the name and place first, puts your unsaved changes in the copy and opens it. The original stays as it was last saved; before, it was saved first, even if you then cancelled.
- **Resizing a map can be undone:** Resize Map is now one step of Undo, and what you did before it can still be undone after it. Undo puts the map back at its old size with its tiles, events and 3D work. Only when the resize also updated commands in other maps does it still clear Undo, and the question says so.
- **The neck meets the shoulders cleanly:** in the 3D Character Builder, thin slivers of skin no longer stand out at the back of a human's neck, the pale band with a zigzag edge at the base of the neck is gone, a heavier or more muscular character's neck is as thick as their build and runs into the shoulders without a step, and a heavy chin no longer folds into a V.
