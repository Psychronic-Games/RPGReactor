# Icon Generator

**Forge › Icon Generator** draws pixel-art icons from a few words: potions, weapons, armor, gems, scrolls, status and skill symbols. Each icon is 32 × 32 pixels, the size of one cell of your project's `img/system/IconSet.png`, so it goes straight into the IconSet that items, skills and states use. The icons are drawn on your computer by an open model, not on a server.

## The model

Choose the model from the **Model** list at the top. **Solstice 62M**, a small model trained on pixel-art sprites, is the one there now; more may be added. No model comes with the editor: open the list and click **Download** beside it (160 MB, once). **Delete**, in the same place, takes it off your computer again; it can be downloaded again any time.

## Drawing icons

The left side of the tool is for drawing.

1. Type what to draw, in English, such as `red healing potion` or `steel longsword with blue gem`. The buttons under the box fill in common subjects. Short names work, and so do longer descriptions with colors and details.
2. Choose how many **Variations** to draw at once (4 to 16) and click **Generate** (or press Ctrl+Enter). Each variation is a different take on the same words.
3. The icons appear under **Icons drawn**, newest first. Click one to pick it: it shows at its own size and larger above the IconSet.

**Flip and turn.** The four buttons above the IconSet flip the icon you are working on across (a sword drawn pointing right then points left), flip it upside down, or turn it a quarter left or right. Click the same flip again, or turn the other way, to undo it.

**Seed** repeats a result: the same seed and words draw the same icons. Leave it empty to get new ones each time. **Follow the words** sets how closely the icons keep to what you typed: higher keeps closer, lower lets them wander.

Drawing runs on the processor. On a recent desktop, eight icons take about 12 seconds; a laptop takes longer. Your icons stay in the list while the tool is open.

## Putting an icon in the IconSet

The project's IconSet fills the rest of the tool, as large as fits. Change the size with **−** and **+**, or Ctrl and the mouse wheel over it; **Fit** goes back to the largest that fits. Point at a cell to see its icon number, the number the Database's icon fields use. The picked icon shows faintly in the cell under the pointer, so you can see it in place first.

There are three ways to put an icon in:

- **Drag** an icon from Icons drawn onto a cell.
- **Click** a cell, then **double-click** an icon (or double-click the cell).
- Pick an icon and a cell, then click **Put in IconSet**.

**First empty cell** picks the first cell with nothing in it. When every cell is used, the sheet grows by a row.

The icon is written into `IconSet.png` at once; every other icon in the file stays exactly as it was. If the cell already holds an icon, you are asked before it is replaced.

**Editing icons already in the IconSet.** Click any icon in the IconSet, whether or not it was drawn here, and it becomes the icon you are working on: it shows above the sheet, and the flip and turn buttons, **Save as PNG…** and **Save Icon** use it. A flip or turn is written into `IconSet.png` at once, and **Undo** puts it back. Click an icon on the left to work on that one again.

**Remove** (or the Delete key, with the IconSet clicked) clears the icon from the picked cell. The icons after it keep their numbers, so items, skills and states that use them don't change. Anything that used the removed icon shows an empty space until you put another icon there.

**Copy from IconSet** puts the picked cell's icon at the top of Icons drawn, so you can flip it, put a copy in another cell, save it as a PNG or keep it.

**Undo** puts back what the last Put in IconSet or Remove replaced.

## Saving an icon on its own

**Save as PNG…** saves the picked icon as a 32 × 32 picture wherever you choose, starting in the project's `img/pictures`.

## Keeping icons and sharing them

**Save Icon** keeps the picked icon in the Forge under a name you choose, with the words and seed it was drawn from. **Group** chooses the folder it goes in. **Open** shows the icons you have kept: click one to bring it back to the top of Icons drawn, ready to put in the IconSet again, in this project or after it is shared.

A kept icon can be shared on the **Steam Workshop** (Forge › Steam Workshop), like characters, props and music. Whoever subscribes clicks **Add to Project**, then opens it in the Icon Generator and puts it in their own IconSet.
