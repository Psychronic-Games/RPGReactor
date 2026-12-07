# Custom user interfaces

**Database › User Interfaces** lets you build menus, HUDs and battle screens by placing boxes, images, text, buttons, gauges and lists on a canvas, then wiring them to game actions. An interface can open from an event, sit over the map as a HUD, replace a stock screen such as the Main Menu, or dress a battle. This page is a guide first, with a reference at the end.

Interfaces are drawn with the engine's own windows and sprites, not HTML. They share the game font, window skin, text codes, keyboard, gamepad and touch input, fullscreen scaling and screenshots, and they work with plugins that change windows.

## Making your first interface

1. Open **Database › User Interfaces** and select a record. Start from one of the [stock layouts](#stock-layouts), or add a record with **Change Maximum** as in any database list.
2. In the toolbar, enter a **Name** and choose a **Presentation**: **Focused scene** for a menu the player uses, or **Map overlay / HUD** for something that stays on screen over the map.
3. Click **Add Node** to add a Box, Text, Button or another node. Drag it on the canvas to place it and drag its handles to size it.
4. Select a Button and, in the Inspector, choose its **Action**, such as **Close this interface** or **Run common event**.
5. Click **Playtest** to try it.
6. Open it from an event with the **Call User Interface** command on the **Reactor** tab, or bind it to a stock screen with **Use As**.

## Presentations

The **Presentation** sets what kind of interface a record is.

| Presentation | What it is |
| --- | --- |
| **Focused scene** | An interactive screen. It pauses the map, takes input focus and supports Cancel |
| **Map overlay / HUD** | Drawn over the map only. It re-checks its visibility condition as the game runs, and takes no input: buttons and lists in it cannot be focused or run actions |
| **Battle HUD** | Drawn over Classic battles. See [Battle HUD](#battle-hud) |
| **Tactical Battle HUD** | Drawn over the map during Tactical battles. See [Tactical Battle HUD](#tactical-battle-hud) |
| **Action Battle HUD**, **First Person Battle HUD** | Drawn during battles of those modes. See [Action and First Person Battle HUDs](#action-and-first-person-battle-huds) |
| **Flight HUD** | Drawn over the map while the player flies a vehicle, in a battle or out of one. See [Flight HUD](#flight-hud) |
| **Victory** | Shown after a won battle. See [Victory](#victory) |

## Opening an interface

There are three ways to show an interface:

- **From an event:** the **Call User Interface** command on the **Reactor** tab opens the interface you choose. It does nothing during a battle.
- **From another interface:** a control's **Call another interface** action.
- **From a script or plugin:** `ReactorUI.call(id)`. It returns `false` if there is no record with that ID.

A focused scene called over another open interface brings that one back when it closes. Interfaces can be nested 16 deep. An overlay can only be called while the map is showing.

### Replacing a stock screen

**Use As** in the toolbar binds a record to a stock screen, so the game shows your interface in its place. It is a searchable list where you can tick more than one role.

- **Custom**, the default, means the record replaces nothing.
- Ticking a role binds the record to it; unticking clears the binding.
- Changing the presentation clears any role the new presentation cannot fill, such as a scene role on an overlay.
- A record laid out as a stock screen that no record replaces shows a note under the toolbar, with a **Use as** button that binds it.

Scene roles: **Title Screen**, **Main Menu**, **Status**, **Game End**, **Options**, **Save**, **Load**, **Items**, **Skills**, **Equipment**, **Shop** and **Name Input**. The **Battle**, **Tactical Battle**, **Action Battle**, **First Person Battle** and **Victory** roles bind a HUD or a Victory record without replacing a scene.

Shop Processing and Name Input Processing pass their goods or their actor to the bound interface, as they would to the stock scene.

The game shows the stock screen instead if the binding is not usable: no record, a missing or malformed one, an overlay, or a record whose presentation does not match the role. The swap happens after every plugin that wraps `SceneManager.goto` or `push` has seen the stock scene, so a plugin that steps in for a scene (such as a splash screen in place of `Scene_Title`) still runs first.

## The editor

The User Interfaces tab keeps the canvas in the middle.

- **Toolbar:** **Name**, **Presentation**, **Use As**, **Interface Settings** and **Playtest**.
- **Inspector:** the selected layer's settings, or, after **Interface Settings**, the interface's own: background, first focus, Cancel behavior, overlay visibility, transitions and duration (under **Behavior** and **Transitions**), and **Notes**. On a narrower window it is a drawer: select a layer or click **Interface Settings** to open it.
- **Layers:** listed back to front. A parent always draws before its children, and later rows draw on top.

Working with layers:

- Ctrl-click (Cmd-click) toggles a layer in the selection, Shift-click selects a range, and Ctrl+A selects all.
- Drag selected layers on the canvas, or nudge them with the arrow keys (Shift for larger steps). The Inspector shows the group's X and Y.
- Four buttons move a layer and everything inside it to the back, to the front, or one step either way.
- Drag a row in the Layers list to reorder it, or to put it inside a Box or Image. It keeps its place on screen.
- Duplicating a parent copies everything inside it.
- Reorder, reparent, duplicate and delete are one undo step each.
- The canvas has an optional grid with snapping.

Script and condition fields can be resized. **Expand Script** opens a larger editor with **Apply** and **Cancel**; Apply is undoable.

**Playtest** opens the interface on its own, over black, with no title screen or map, and closes when the interface closes. It is the most accurate preview, since it runs the game's own code.

## Stock layouts

A project with no `data/UserInterfaces.json` is offered eighteen ready-made records that copy the stock screens. They are built from the project's screen size, terms, title art, menu settings and starting party, and you can edit them like any other record.

| ID | Layout | Role |
| ---: | --- | --- |
| 1 | Title Screen | Title Screen |
| 2 | Main Menu | Main Menu |
| 3 | Game End | Game End |
| 4 | Status | Status |
| 5 | Options | Options |
| 6 | Save | Save |
| 7 | Load | Load |
| 8 | Items | Items |
| 9 | Skills | Skills |
| 10 | Equipment | Equipment |
| 11 | Shop | Shop |
| 12 | Name Input | Name Input |
| 13 | Battle | Battle (a Battle HUD) |
| 14 | Tactical Battle | Tactical Battle |
| 15 | Action Battle | Action Battle |
| 16 | First Person Battle | First Person Battle |
| 17 | Victory | Victory (the game shows it only once it is bound) |
| 18 | Flight HUD | Flight |

A project that already has `UserInterfaces.json` is not rewritten. **Stock Layout** in the Layers panel replaces any record's layers with one of these layouts, in one undo step.

## Starting from a captured screen

The **Game Reference** tray captures a stock screen from the running game with the project's plugins loaded: title, menu, item, skill, equip, status, options, save, load, shop, game end and battle. A capture holds a screenshot, the window positions, what was drawn, and an image of each window's contents.

You can then build layers from it:

- **Use as Starting Layout** replaces the layers with what was recognized.
- **Add All to Front**, or **Add to Front** on one captured layer, adds them on top.
- Content that was painted directly can be kept as a Picture. This copies a new PNG into `img/pictures` at once.

Recognized draws become Box, Text, Image, Button and Gauge nodes. A capture is a visual draft: it cannot tell what each command does, what a plugin changed, or how touch and highlighting behave. Check the commands and wire up any behavior yourself. Capturing changes nothing in the project until you import. The capture is shown as a locked layer behind your own.

## Nodes

A record holds a flat list of nodes, each with a parent, shown as a tree in the Layers list.

| Node | What it is |
| --- | --- |
| **Box** | A window-skin, solid, gradient, picture or transparent surface, with opacity, border and corner radius. Can hold other nodes |
| **Image** | A picture, System image, face, character, icon, party face or title layer, shown at actual size, stretched or fitted. Can be a sheet of frames or a drifting picture. Can hold other nodes |
| **Text** | Text with escape codes, actor and context tokens, alignment, wrapping, shrink to fit, and its own font settings |
| **Button** | A focusable surface and label with an action, an enabled condition, a sound, looks for each state and focus targets |
| **List** | Typed rows in a real `Window_Selectable`, with scrolling, disabled rows, a row template, selection styling and an action |
| **Gauge** | A bar for an actor's HP, MP, TP, EXP or a parameter, or for a game variable |
| **Text Input** | A field that edits a variable, or an actor's name or nickname |
| **Actor Panel** | A party List with a portrait, name, class, level and gauges in each row. See [The Actor Panel](#the-actor-panel) |
| **Battle Window** | In a Battle HUD: places and styles one stock battle window |
| **Target Cursor** | In a Battle HUD: an animated arrow or picture over the target being chosen |

The Tactical, Action, First Person and Victory presentations add their own nodes, described in their sections.

### Placing nodes

- **Anchors.** Every node has an anchor, to the screen or to its parent, and a pixel offset from it.
- **Parents.** Box and Image nodes can hold other nodes. A parent's opacity applies to everything inside it.
- **Angle.** Box, Image, Text, Button, Gauge and Text Input nodes take an **Angle** in degrees (-180 to 180) and turn about their center, highlight and click area included. A Box or Image with an Angle turns everything inside it as one piece; a child's own Angle adds to it.

## Screen sizes

A record stores the screen size it was designed for. On a different screen, the game scales it by one factor, the smaller of the width and height ratios.

- Layers that span the screen stretch, centered layers stay centered, and the rest keep their margin to the nearer edge.
- A focused scene keeps its layers together in the middle.
- Text shrinks with the layout, but not below 12 px on a 480-high screen to 14 px on 720 and up, as long as the layers still fit at that size.

Under **Interface Settings › Screen**:

- **Preview at** shows the result at common sizes and warns when text is hard to read.
- **Designed for** changes the design size without changing any numbers.
- **Refit to this size** rewrites the numbers for the project's screen in one undo step.

A record with no design size is shown exactly as written. Stock layouts carry the size they were made for, so they fit a later change of resolution.

## Text and actor data

Text, Button labels and List rows keep every escape code, including codes added by plugins, and add tokens in braces.

### Choosing the actor

Text, party-face Images, Gauges and actor-based Lists show one actor, chosen by **Actor source**:

| Actor source | The actor |
| --- | --- |
| **Fixed Party slot** | The party member in a slot |
| **Fixed Actor** | A database actor |
| **Main Menu: Actor** | The current menu actor |
| **Variable: Actor ID** | The actor whose ID is in a game variable |
| **List context: Actor** | The actor selected in a named List context |
| **Actor being named** | Name Input's actor; elsewhere, the menu actor |

### Actor tokens

| Token | Shows |
| --- | --- |
| `{actor.name}`, `{actor.nickname}`, `{actor.class}`, `{actor.level}`, `{actor.profile}` | Identity and profile |
| `{actor.hp}`, `{actor.mp}`, `{actor.tp}` | Current values |
| `{actor.mhp}` or `{actor.maxHp}`, `{actor.mmp}` or `{actor.maxMp}`, `{actor.maxTp}` | Maximums |
| `{actor.currentExp}`, `{actor.totalExp}`, `{actor.nextExp}`, `{actor.nextRequiredExp}` | Experience |
| `{actor.atk}`, `{actor.def}`, `{actor.mat}`, `{actor.mdf}`, `{actor.agi}`, `{actor.luk}` | Parameters |

The party escape codes by slot also work: `\GOLD`, `\PLV[n]`, `\PCLASS[n]`, `\PHP[n]`, `\PMHP[n]`, `\PMP[n]`, `\PMMP[n]` and `\PTP[n]`.

### Gauges

A Gauge shows HP, MP, TP, EXP within the current level, MHP, MMP, ATK, DEF, MAT, MDF, AGI, LUK or a game variable.

- Parameter gauges use a maximum you set. Variable gauges use a fixed maximum or a second variable.
- The value can show as current, current/maximum, percent, or not at all. The label is optional.
- The bar's two colors, its back color and its height can use the engine's defaults or your own.
- The bar and its back can be pictures: see [Pictures as fills](#pictures-as-fills).

## Lists

A List shows rows from one fixed, typed source.

| Source | Rows |
| --- | --- |
| **Party** (`party`) | Party members |
| **Inventory** (`inventory`) | All items, regular items, key items, weapons or armor |
| **Actor skills** (`skills`) | The bound actor's skills, optionally of one skill type |
| **Actor Parameters** (`actorParameters`) | MHP, MMP, ATK, DEF, MAT, MDF, AGI and LUK |
| **Actor Equipment** (`actorEquipment`) | One row per equipment slot, empty slots included |
| **Actor States** (`actorStates`) | The bound actor's active states. `{description}` is the state's Description, or its persist or afflicted message |
| **Options** (`options`) | The game's settings: Always Dash, Command Remember, Touch UI where supported, and BGM, BGS, ME and SE volume |
| **Save slots** (`saveSlots`) | Autosave and save slots, with their details |
| **Variable range** (`variableRange`) | A range of game variables |
| **Literal list** (`literal`) | Rows you write, each with an `id`, value, text and enabled state |
| **Item categories** (`itemCategories`) | Items, Weapons, Armors and Key Items, as **System** enables them |
| **Skill types** (`skillTypes`) | The bound actor's skill types |
| **Equipment candidates** (`equipCandidates`) | What the bound actor can equip in a slot, plus an empty row that removes it |
| **Shop goods** (`shopGoods`) | Shop Processing's goods at their price, enabled when affordable |
| **Items to sell** (`shopSell`) | Party items at half price, enabled when they have a price |

### Row templates

A **Row template** sets what each row shows. It can use these fields: `{kind}`, `{id}`, `{value}`, `{name}`, `{description}`, `{icon}`, `{count}`, `{paramName}`, `{paramValue}`, `{price}`, `{level}`, `{symbol}`, `{valueText}`, `{title}`, `{playtime}`, `{date}`, `{partyCharacters}`, `{partyFaces}`, `{existing}`, `{enabled}`, `{index}`, `{cost}` (a skill's TP or MP cost, in its color), `{slot}`, `{newValue}` and `{change}`.

### Contexts: lists that talk to each other

Each List publishes its selected row under a **context** name you choose, such as `selectedActor` or `selectedSave`. Other nodes read it:

- Text shows its fields with `{context.name}`, `{context.value}`, `{context.title}`, `{context.playtime}` and so on.
- Actor-based nodes and actions can use the actor selected in a context.
- On confirm, a List can also write the row's `id` or value to a game variable before its action runs.

Lists can follow one another:

- **Follows list** names another list's context. An inventory or sell list shows the category chosen there, a skill list the skill type, a candidate list the equipment slot. A list that follows nothing chosen shows no rows.
- **Compare with**, on a parameter list, names a candidate list. While that list has focus, rows show `{newValue}` (colored up or down) and `{change}`.
- **Columns** lays rows side by side.
- With **Can be focused** off, a list only displays.

## Actions

Buttons, Lists and Text Inputs run an **Action**.

| Action | What it does |
| --- | --- |
| **Close this interface**, **Close all interfaces** | |
| **Call another interface** | Opens another record over this one |
| **Run common event** | Reserves a common event |
| **Open scene** | Opens Title Screen, Main Menu, Items, Skills, Equipment, Status, Options, Save, Load or Game End. This opens the scene; it does not replace it |
| **Open plugin scene** | Opens a plugin's scene by its class name, with an optional array expression of arguments |
| **Plugin command** | Runs a plugin command |
| **Set switch**, **Change variable**, **Run script** | |
| **Set Actor**, **◀ Actor**, **Actor ▶** | Sets the menu actor, or steps to the previous or next one |
| **Skills (Actor)**, **Equipment (Actor)**, **Status (Actor)** | Opens that screen for an actor |
| **Formation** | See [Choosing an actor](#choosing-an-actor) |
| **Title Screen: New Game / Continue / Options**, **Game End: To Title** | The stock commands |
| **Exit Game** | Closes the game, as the title screen's Exit Game does. A game played in a web browser cannot close itself: there it plays the buzzer |
| **Open link** | Opens a web page or an email link in the player's browser: a Discord invite, a store page, a website. Only http, https and mailto links open; a link written without `https://` gets it. The game stays as it is. A button filled with a picture (its own pictures when focused and pressed) makes a logo button |
| **Play sound** | Plays a sound effect, a music effect, music (BGM) or a background sound (BGS), chosen with its volume, pitch and pan. Music and background sound go on playing after the interface closes, until something else changes them |
| **Show or hide a node** | Shows, hides or toggles a node of the interface and everything inside it: tabs, panels that open, a details box. It overrides the node's Visible condition until the interface is next opened. A focused control that is hidden passes the focus to the first one still shown |
| **Copy to clipboard** | Puts text on the player's clipboard: a friend code, an invite link. Text codes and tokens are read as in a label (`\V[1]`, `\N[1]`, `{actor.name}`); color and icon codes are left out |
| **Options: Value**, **Save: Slot**, **Load: Slot** | Act on Options and Save slot list rows |
| **Focus another control** | Moves focus to a node, selecting a list's first row |
| **Use item or skill**, **Equip**, **Optimize equipment**, **Remove all equipment**, **Buy**, **Sell** | The stock screens' workflows: see below |

### Stock screen workflows

These actions go on list rows and work as the stock screens do.

- **Use item or skill.** The user is the skill list's actor; for an item, the party member with the best PHA, as `Scene_Item` picks. An item or skill aimed at allies moves focus to a party List (an Actor Panel first) under the action's context, to choose one actor, the whole party or the user alone, by its scope. Confirm applies it as `Scene_ItemBase` does and stays for another use; Cancel goes back. Other scopes are used at once. A common event it reserves runs on the map. A panel with the visibility condition `scene.isSelectingTarget()` appears only while choosing a target.
- **Equip** puts the candidate in its slot (the empty row removes the item) and moves focus to the action's control, or else the list's **Back goes to** target. **Optimize equipment** and **Remove all equipment** act on the action's context actor, or else the menu actor.
- **Buy** and **Sell** ask how many in the stock `Window_ShopNumber` over the list, then trade gold and items with the shop sound.

### Focus

- Arrow keys move focus to the nearest control in that direction, wrapping around. **Up**, **Down**, **Left** and **Right** targets on a control override that, as long as the target is a visible control that can take focus.
- **Back goes to** makes Cancel on a control move focus to another control instead of running the interface's Cancel action, so a list screen can step back the way stock screens do.
- In the Skills, Equipment and Status roles, Q and W (page up and page down) change the menu actor.

### Conditions and scripts

Visibility and enabled conditions accept an expression (`$gameParty.exists()`) or a function body with an explicit `return`. Action scripts are run as statements.

A Button's **Label expression** gives it a text that changes; its Text field is the preview in the editor and the fallback in the game.

With **Select actor first** on, the action first asks the player to pick an actor (see below). Scripts receive `scene` and `actor`, and plugin command arguments can use `{actor.id}` and `{actor.name}`.

For example, to open the Demo's skill tree plugin for the chosen actor, use **Open plugin scene** with the class `Scene_SkillTree` and the arguments `[actor.actorId()]`.

When a script or plugin command opens another scene, the interface and its focus are restored when the player returns.

## The Main Menu and the Actor Panel

### The Actor Panel

An Actor Panel is a party List (`rowLayout: "actorPanel"`) whose rows each show an actor's portrait, name, class, level, gauges and states. The stock Main Menu uses one and publishes `selectedActor` through it. Add one from **Add Node**.

In the Inspector you set the row height, portrait size, which parts show (portrait, name, class, level, HP, MP, TP, EXP, states), text style and selection style.

**Panel elements › Edit element** selects one part: the portrait, name, class, level, or a gauge's bar, label or value. Each part has its own X, Y, width, height and visibility, measured within the actor's row, so one edit applies to every party member.

- Text parts have font size, alignment and color.
- Bars have gradient and back colors and a shape: Rectangle, Rounded, Cut Corners or Circular. Circular has a ring thickness; the others have a corner size where it applies.
- Values show current, current/maximum or percent.
- The first preview row outlines the selected part, and a larger style preview shows thin bars clearly.
- **Reset Element** removes only that part's changes.
- Padding and spacing set the automatic layout.

**States** shows the actor's active state and buff icons, with position, size, icon size and spacing. The editor shows example icons; the game shows only active ones.

**Custom Element**, **Custom Label**, **Custom Value** and **Custom Gauge** add parts of your own. A Custom Element is a decorative shape. Labels take actor tokens and text codes. Values and gauges show an actor stat or a game variable; a variable gauge uses a fixed maximum or a second variable. Game variables are the same for every actor. The editor previews variables with sample values; a playtest uses the real ones. **Remove** deletes a custom part, and **Reset Element** restores its layout and style but keeps what it shows.

The panel's rows refresh when states, stats or a variable they show change. The window-skin cursor covers the whole row. Portraits use 3D faces where the actor has one.

### Choosing an actor

The Main Menu's Item, Skill, Equip and Status commands move focus to the Actor Panel before opening their screen. Confirm sets the menu actor; Cancel returns to the commands. A custom party List bound to the action's context works too. Turn off **Select actor first** on the action to open the screen straight away for an actor already selected. Items then still choose who uses them, as the stock screen does.

**Formation** also uses the Actor Panel. Confirm one actor, then another, to swap them; the first is highlighted while you choose. Cancel clears the first choice, then returns to the commands. Party size, whether formation is enabled, and each actor's formation lock are respected. The stock Main Menu includes Formation when **System** enables it.

## Text Input and Name Input

A **Text Input** edits a game variable, or an actor's name or nickname.

- It starts editing on OK or a click, or at once if it has first focus and **Start typing when opened** is on.
- Typing goes through a hidden HTML input, so keyboard layouts, input methods and paste work, and the game never sees those keys.
- Enter stores the text and runs the node's action. Escape leaves the value as it was.
- It has a placeholder, a maximum length and an option to show password dots.
- **Character grid** also shows the stock `Window_NameInput` under the field, for gamepad and touch. The arrows, OK, Cancel and Shift then drive the grid as on the stock screen.

In the **Name Input** role, the interface reads Name Input Processing's actor and maximum length, and the actor source **Actor being named** is that actor.

## Options, Save and Load

The **Options** list changes real settings. Left and Right change volumes in the stock 20-point steps, confirm cycles values as MZ does, and on/off settings toggle. Labels update at once, and the settings are saved when the interface closes.

**Save slots** rows show the slot name, game title, playtime, date, party characters and faces, and whether the slot is used.

- A Save list leaves out the autosave and allows empty slots.
- A Load list can include the autosave and enables only used slots.
- While a save or load is running, the slot cannot be chosen again. A failure plays the buzzer.
- A save runs the stock before-save steps, then returns.
- A load enters the map and runs the stock after-load steps.

## Styling

Text, Button labels and List rows can set a font, chosen from the files in the project's `fonts` folder (Game font, the one set in System 2, is the default), size, bold, italic, text color, outline color and width, and letter spacing. Text can also wrap, or shrink to fit down to 8 px.

Buttons and Lists can change their fill, text, border and opacity when focused; their offset and opacity when pressed; and their fill, text and opacity when disabled. Blank values use the normal look.

**Nine-slice** drawing keeps an image's borders when it is stretched. It works for Picture and System image sources only, not faces, characters, icons, party faces or title layers. If a node is smaller than the borders, they shrink to fit.

## Pictures as fills

You can build an interface from your own art.

**Fill: Picture.** Box, Button, List and Text Input nodes take **Picture** as their **Fill**. Choose the file on the **Picture** card. A bare name is in `img/pictures` (add the extension if it is not a .png); `system/Name` is in `img/system`. **Draw** is **Stretch**, **Fit inside**, **Tile** or **Nine-slice**, using the same border settings as an Image node. Fill Opacity, Radius and Border apply as for a color fill. A picture fill has no window skin and no padding. Choosing Picture sets Fill Opacity to 255.

**Pictures for each state:**

- A **Button** or **Text Input** can name a picture for **Selected**, **Pressed** and **Disabled**. A blank one shows the normal picture, and Pressed falls back to Selected. With a picture fill, the state colors are not used, and a Selected picture replaces the window-skin cursor.
- A **List** can name a picture under every row, under the selected row and under a disabled row, whatever its own Fill. Row pictures stretch, keeping their slice borders. A Selected row picture replaces the highlight.
- A **Gauge** can name a picture for its bar, cut to the value, and for its back.

A missing picture draws nothing (a gauge draws its colored bar) and never stops the game. A scene waits up to a second for its pictures before it opens. **Don't bundle unused files** finds these pictures by name in `UserInterfaces.json`, as it does for other data.

## Motion

Box, Image, Text, Button, List, Gauge and Text Input nodes have a **Motion** card. Times are in game updates, 60 a second, counted from when the node appears, so motion runs at the same speed on every screen.

| Motion | Settings | What it does |
| --- | --- | --- |
| Frames (Image with a Picture, System or Title source) | `cols`, `rows`, `frameCount` (0 = all), `fps`, `frameMode` (`loop`, `once`, `pingpong`) | The picture is a sheet read left to right, top to bottom. One frame shows, placed by the node's fit |
| Drift (the same Images, without frames) | `driftX`, `driftY` (pixels a second) | The picture repeats across the node and scrolls |
| Float | `floatX`, `floatY` (pixels each way), `floatPeriod`, `floatOffset` | Moves back and forth |
| Pulse | `pulseFrom`, `pulseTo` (percent), `pulsePeriod`, `pulseOffset` | Grows and shrinks about its center |
| Turn | `spin` (degrees a second), `swayAngle`, `swayPeriod`, `swayOffset` | Spins, or swings each way, about its center, on top of its Angle |
| Fade | `fadeFrom`, `fadeTo` (0–255), `fadePeriod`, `fadeOffset` | Opacity between two values |
| Appear | `appearX`, `appearY`, `appearScale` (percent), `appearOpacity`, `appearDuration`, `appearDelay` | Starts at an offset, size and opacity and eases into place, each time the node becomes visible |
| Selected (Button, Text Input) | `focusScale` (percent), `focusX`, `focusY` | Eases to a size and offset over eight updates while focused |

Periods and offsets are in updates. Give several nodes different offsets to keep them out of step. A List has no size, turn or Angle of its own; it moves, fades and appears by offset and opacity.

When the interface closes with a transition, or an overlay fades out, Appear plays backward over that transition. With no closing transition, it does not play.

**Motion carries.** A node's motion and Angle apply to every node inside it, at any depth: children move with it, grow and turn about its center, and fade with its opacity. A child's own Angle and motion then apply on top, about its own center. A panel that slides in brings its title, buttons and gauges with it, and a box turned 15 degrees turns its contents as one piece. Lists are carried whole. Frames and drift happen inside their node and carry nothing. Clicks and touches land where a carried control is drawn.

On the canvas, a parent's Angle always carries its children, and its motion carries them while Motion is playing. A carried layer is selected and dragged where it is drawn, and snapping follows its turned grid. The **Motion** button over the canvas plays every layer from the moment the interface opens; with it off, layers stand where you edit them.

## Transitions

A focused scene can open and close with `none`, `fade`, `slideLeft` or `slideUp`, over a duration you set. Input waits until it has opened, and a close action finishes after its transition. An overlay can fade in or slide in by 96 px as its visibility changes.

## Battle HUD

A record with the **Battle HUD** presentation, bound as **Battle** in **Use As**, is drawn over every Classic battle. The battle stays `Scene_Battle`: its windows still run the commands, targeting and turn order, so battle plugins keep working. The HUD's nodes sit under those windows and never take focus. Its transition plays when the battle opens.

**Hide the stock battle status** (on by default) hides `Window_BattleStatus` unless a Battle Window node places it.

**Battle Window** nodes place, size and skin one stock battle window each: command, party, help, skill, item, actor and enemy windows. Each can have columns, slide in, a **Background picture**, **Follow the active actor**, or **Hide the window** while it keeps taking input. The Actor Command and Party Command windows also take an alignment and their own command list.

**Target Cursor** shows an animated, floating arrow or picture over the enemy or ally being chosen, with their name. In battle it points at the top center of the target as drawn (a 3D model's box, or the sprite's frame) and moves from there by the Enemy and Ally offsets. Its position on the canvas is only for editing.

### Battle commands

The Actor Command and Party Command windows list the stock commands until **Choose Commands** replaces them with your own ordered list.

- Actor Command: **Attack**, **Skill types** (one per type the actor has, as stock), **One skill type**, **Guard**, **Items**, **Escape** and **Use a skill**.
- Party Command: **Fight** and **Escape**.
- Both: **Common Event**. It runs the event at once while the battle waits (time stops, messages show), then the same window asks again. It is not the actor's action; for that, use a skill with a Common Event effect.

A blank label uses the name from Terms, Types or the skill. A skill or skill type can be limited to actors who have it. Escape is greyed out where the battle cannot be escaped. Chosen by an actor, Escape first drops the party's choices, so a failed escape starts the turn (turn-based) or leaves the party charging (time progress), as the Party Command's Escape does. In time progress battles the Party Command window only opens as the battle starts, so put an Escape the player can reach every turn in the Actor Command list.

**Align** sets left, center (stock) or right for both windows. **Columns** shows each window's own default: 1 for commands, 2 for skills and items.

The canvas draws the Actor Command window with the first battler's commands, and any other command, skill or item window with its rows while it is selected, laid out as the game lays them out.

### Coming from MOG_BattleHud

The **Battle** stock layout is the Demo's own HUD, rebuilt from its MOG settings: `BattleHud_*` panels, meters and numbers from `img/system`, the command window over the acting actor, and `BattleCursor_B` and `BattleCursor_A` for enemies and allies. New projects made from the Demo start with it. A project that still runs MOG_BattleHud draws both HUDs, and the game warns in the console.

| MOG_BattleHud / MOG_BattleCursor | Here |
| --- | --- |
| HUD per actor, position, spacing, vertical mode | An Actor Panel over the party, with **Columns** (1 for a vertical HUD) |
| Custom position per slot | Nodes bound to a fixed party slot |
| Face image, frame animation, shake, zoom, breath | Panel **Portrait**: a face or a picture per actor (`Face_{id}`), one image or five frames (normal, healed, acting, hurt or below 30% HP, fallen), **Face reactions** (shake for 60 frames when hit, zoom for 70 frames when healed or acting) and **Breathing**. A fallen actor's face turns grey |
| HP/MP/TP meters and numbers, max numbers | Panel gauges and values, with **Meter image** (a picture cut to the value) and **Number image** (a 0–9 digit sheet) |
| ATB meter | Panel **ATB** part, or a custom gauge with source ATB; empty outside time progress battles |
| States, cycle mode | Panel States, showing **One at a time** |
| Turn indicator | A part with **Only for the active actor** (the actor choosing or acting), **Behind other parts**, or a Custom Picture with a **Turn speed** |
| Layout images, screen layout | Image nodes, and a Battle Window's **Background picture** |
| Command, party, help, skill, item, actor and enemy windows: position, size, columns, slide | **Battle Window** nodes |
| Command window follows the HUD | **Follow the active actor**: X and Y are offsets from that actor's panel row. Between actors it stays where it last was |
| Command window over the battler | **Follow the active actor** with **Follows: The actor in the battle** (`followTarget: "model"`): centered over the actor's figure, its bottom edge on the head, X and Y offsets from there |
| Target window hidden, cursor over the target | **Hide the window** on the ally and enemy target windows, plus a **Target Cursor** (frames, speed, float, name, offsets). An ally is pointed at on their HUD row, and clicking the row picks them |
| `$gameSystem._bhud_visible` | The record's visibility condition |

MOG's meter flow animation and its face-priority switch are not carried over.

HUD pictures are named by reference: `system/BattleHud_HP_Meter` reads from `img/system`, and a bare name reads from `img/pictures`. A missing picture falls back to the drawn meter or number and does not stop the game. **Meter rows: Two** reads a two-row meter picture as MOG does: the meter above a damage trail that falls behind it.

## Tactical Battle HUD

A record with the **Tactical Battle HUD** presentation, bound as **Tactical Battle** in **Use As**, is drawn over the map while a Tactical battle runs. With none bound, the game shows the stock layout, sized for the screen. It works the same on 2D and 3D maps. Classic, Action and First Person battles never show it.

| Node | What it shows |
| --- | --- |
| **Unit Panel** | The unit whose turn it is, or the unit under the cursor with the aimed action's forecast |
| **Turn Order** | Who acts next |
| **Battle Text** | The objective, turn and phase, the phase banner, what to do next, and why a greyed-out command cannot be used |
| **Tactical Window** | Places the stock command, skill or item window |

- A unit's portrait is its face, else a portrait of its model, else its map sprite, else an enemy's battle picture, else its initials.
- A Unit Panel's **Gauges** are **Clipped corners** (the stock look: two corners cut, numbers on the bar's right end, lost HP draining away) or **Thin bar**.
- The command window is as wide as its longest row and as tall as the panel beside it.
- Mount, Dismount, Grapple, Overwatch, Auto, Wait and End Turn take their icons from the project's icon sheet through `\i[n]` codes, as the project's own command terms do. The Tactical Window node has an icon field for each.
- The panels and menus fade while the cinematic camera holds a shot.

The canvas draws the HUD with the same code as the game, so it shows what the game draws.

## Action and First Person Battle HUDs

A record with the **Action Battle HUD** or **First Person Battle HUD** presentation, bound as **Action Battle** or **First Person Battle** in **Use As**, is drawn over the map while a battle of that mode runs. With none bound, the game shows that mode's stock layout. Tactical and Classic battles never show them.

Nodes:

- **Crosshair**: four styles. The gap is the spread; it turns red over a target, shows a ring while reloading and ticks on a hit.
- **Weapon**: magazine, reload bar, combo pips, and the carried weapons after a switch.
- **Hotbar**: each slot's key, cost and cooldown.
- **Damage Marks**: an arc toward the hit, and a low-HP edge.
- **Vitals**, **Target**, **Enemy Bars** and **Action Text**.

The canvas draws these with the same code as the game.

## Flight HUD

A record with the **Flight HUD** presentation, bound as **Flight** in **Use As**, is drawn over the map while the player flies a vehicle freely, in an air battle or out of one. It takes the place of the Action HUD and of the flight's own sights. With none bound, the game shows the stock layout: the reticle in the middle, the hull lower left, the radar lower right with the weapons over it, and the target panel on top.

Nodes:

- **Reticle**: the nose mark in the middle of the screen, where the vehicle is heading, and the aim cursor the mouse moves. The guns aim at the cursor, and the further out it is, the faster the vehicle turns. The cursor works like the Action HUD's crosshair: it opens to the guns' spread, turns to **Over a target** color over an enemy craft, shows ticks on a hit and longer red ticks with a ring on a kill, and dims with a ring that fills while the guns reload. Each part has its own box. **Cursor reach** sets how far the cursor can go, as a share of the screen. The node's own position is not used: the marks are always at the middle.
- **Weapons**: a row for each weapon the guns fire, drawn like the Action HUD's Weapon node: its icon and name (with "×2" when two guns fire it), the rounds left in their magazines (round by round for a small magazine), and the reload. A weapon that is equipped but that no gun fires is shown dimmed.
- **Hull and Flight**: the vehicle's name and HP (its MP and TP where it has them), then its speed, throttle and height. Each part can be turned off, and the three labels can be reworded under **Words**.
- **Targets**: corners round each enemy craft in view with its HP bar and distance under them, arrows at the edge of the screen for those out of view, and the lead mark, where to aim for the shots to meet the target. The target is the enemy nearest the aim cursor; the node itself is the target panel with its name, HP and distance. **Mark craft that are not enemies** marks the other vehicles too.
- **Radar**: the craft round the vehicle in three dimensions. **Style**: a tilted disc with a line from each craft down to the disc's plane, a globe, or a flat scope seen from above, where a tick shows whether a craft is above or below. **Range** is in tiles. **Turns** sets whether the radar turns with the vehicle's heading or keeps north up. Each side has its own color (enemies, allies, other craft, props). **Props and scenery** shows the map's placed models, such as asteroids, on maps with no ground or on every map. **Map edges and the ways up and down** draws each map edge in range (in the exit color where it leads to another map) and a ring at the height where the map above or below begins. The radar is drawn in the largest square that fits the node.
- **Damage Marks** (the low-HP edge, from the vehicle's HP) and **Action Text** (the battle's objective, and who fell).

The canvas draws these with the same code as the game, round a sample vehicle with enemies near it.

## Victory

A record with the **Victory** presentation, bound as **Victory** in **Use As**, is shown after a won battle: over the battle scene of a Classic battle, or over the map for a battle fought on it. It has three pages:

1. The EXP each member gained, as a bar that fills from where it was and rolls over on a level-up.
2. The levels gained, with parameters and skills learned.
3. The gold and items found.

Nodes: **Party Experience**, **Level Up**, **Rewards** and **Victory Text** (page title, hint, page count, and the game's EXP and gold lines). Any other node can be set to show on one page only.

The game's own functions give the rewards, and each actor is read before and after, so what is shown is what was given. With no Victory record bound, the game keeps its message lines. A plugin that replaces the victory step, or words the rewards its own way, keeps its own.

## Reference

### Where the data lives

- **Records:** `data/UserInterfaces.json`, an MZ-style array with `null` at index 0. Stock RPG Maker does not load it.
- **Bindings:** `System.json`, one field per role.
- **Event command:** **Call User Interface** is stored as an ordinary plugin command, code 357, for plugin `RPGReactor`, command `CallUserInterface`, with the argument `interfaceId`.

| Role | `System.json` field |
| --- | --- |
| Title Screen | `reactorTitleInterfaceId` |
| Main Menu | `reactorMenuInterfaceId` |
| Status | `reactorStatusInterfaceId` |
| Game End | `reactorGameEndInterfaceId` |
| Options | `reactorOptionsInterfaceId` |
| Save | `reactorSaveInterfaceId` |
| Load | `reactorLoadInterfaceId` |
| Items | `reactorItemInterfaceId` |
| Skills | `reactorSkillInterfaceId` |
| Equipment | `reactorEquipInterfaceId` |
| Shop | `reactorShopInterfaceId` |
| Name Input | `reactorNameInterfaceId` |
| Battle | `reactorBattleInterfaceId` |
| Tactical Battle | `reactorTacticalInterfaceId` |
| Action Battle | `reactorActionInterfaceId` |
| First Person Battle | `reactorFirstPersonInterfaceId` |
| Flight | `reactorFlightInterfaceId` |
| Victory | `reactorVictoryInterfaceId` |

A record's presentation is its `mode`: `scene`, `overlay`, `battle`, `tactical`, `action`, `firstPerson`, `flight` or `victory`. Older data with `mode: "fight"` or `reactorFightInterfaceId` is read as Tactical. A record also stores `design: { width, height }`, the screen it was designed for.

Some node keys you may meet in the JSON:

| Key | Meaning |
| --- | --- |
| `filterContext` | **Follows list** |
| `compareContext` | **Compare with** |
| `backFocus` | **Back goes to** |
| `rowLayout: "actorPanel"` | An Actor Panel |
| `actorElements` | Actor Panel part settings by name, such as `hp`, `hpLabel`, `hpValue`; custom parts are `custom_N` |
| `commands`, `commandAlign` | A battle window's **Choose Commands** list and **Align** |
| `followTarget` | **Follows** for a battle window that follows the active actor |
| `fill: "picture"`, `fillImage`, `fillFit` | Picture fill, its file, and **Draw** (`contain` is Fit inside, `slice` is Nine-slice, with `sliceLeft`, `sliceTop`, `sliceRight`, `sliceBottom`) |
| `focusedImage`, `pressedImage`, `disabledImage`, `rowImage` | State and row pictures |
| `gaugeImage`, `gaugeBackImage` | Gauge bar and back pictures |
| `motion` | Motion settings, absent when nothing moves |

Settings are stored only where they are set, so a record that uses no pictures or motion has none of those keys. Projects made with older versions are upgraded automatically when opened; no manual JSON edits are needed.

### Compatibility

| Runs on | Result |
| --- | --- |
| RPG Reactor | Everything on this page |
| Stock RPG Maker MZ | Ignores `UserInterfaces.json`; **Call User Interface** does nothing |
| An RPG Maker MV project on RPG Reactor | Works through RPG Reactor's MV compatibility layer |

## Limits

- The battle's own flow and the message inputs (Input Number, Select Item) stay stock. A Battle HUD dresses the battle; it does not replace it.
- The Buy and Sell quantity window is the stock one, not a node you can lay out.
- There is no Container node, row or column flow layout, or alignment guides. Use Box and Image nodes to group.
- Overlays cannot take input.
- **Open scene** opens only the listed stock scenes. Plugin scenes open with **Open plugin scene**, but cannot be replaced with **Use As**.
- A screen capture records stock scene layers first and windows second, each back to front, so it may not match the true order of a plugin's mixed sprites and windows.
