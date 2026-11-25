# Putting your game on Steam

RPG Reactor can connect your game to Steam under your own Steam app, so its achievements unlock on the player's Steam account and its saves can follow the player in Steam Cloud. This page covers setting up the app in Steamworks, the settings in RPG Reactor, building for Steam and Steam Cloud saves.

The Steam app is your game's, which you set up in Steamworks. It is separate from RPG Reactor's own Steam page.

## 1. Set up the app in Steamworks

1. Create your app in Steamworks and note its **App ID** (a number).
2. In **Stats & Achievements › Achievements**, create each achievement. Give each one an **API name** (letters, numbers and `_`, for example `FIRST_WIN`), a name, a description and two icons.
3. Publish your changes.

## 2. Turn on Steam in RPG Reactor

1. Open **Database › System 2 › Steam**.
2. Tick **This game uses Steam** and enter the **Steam App ID**.
3. Wherever an achievement is earned (a boss beaten, a quest done), add the event command **Reactor › Game Flow › Steam Achievement**. Give it the achievement's API name, exactly as in Steamworks.

The same card has two more options:

| Option | What it does |
|---|---|
| **Use Steam in playtests** | Achievements unlock on your own Steam account while you test. Steam must be running, with the game in your library. When it is off, a playtest only notes each achievement in the console (**F8**). |
| **Start through Steam** | A copy started outside Steam closes, and Steam starts it again. Leave it off until the game is on Steam. |

## 3. Build and upload

1. Build the game for Windows, macOS or Linux as usual (**Build**). A game that uses Steam gets the library Steam needs (`package.nw/node_modules/steamworks.js`) in its folder.
2. Upload that folder to your depot with SteamPipe.

A web build plays without Steam.

## 4. Steam Cloud saves

Steam can keep the player's saves in Steam Cloud, so they carry over to another computer. You don't need to change the game. Steam's Auto-Cloud copies the save files when the game starts and when it closes. A desktop game keeps its saves in a `save` folder beside its files: `package.nw/save` on Windows and Linux, `Game.app/Contents/Resources/app.nw/save` on macOS.

In Steamworks, open **Application › Steam Cloud**:

1. Set **Byte quota per user** and **Number of files allowed per user**. A save is usually under 1 MB, so 100,000,000 bytes and 100 files leave plenty of room.
2. Under **Steam Auto-Cloud Configuration › Root Paths**, add two rows. Both use Root **App Install Directory**, Subdirectory `package.nw/save`, OS **Cross-Platform**, and Recursive off. The first row's Pattern is `file*.rmmzsave` (the save slots and the autosave). The second row's Pattern is `global.rmmzsave` (the list shown on the save screen).
3. If the game is on macOS, add a row under **Root Overrides**: Original Root **App Install Directory**, OS **macOS**, New Root **App Install Directory**, Add/Replace Path `Game.app/Contents/Resources/app.nw/save`, and tick **Replace Path**.
4. Save, then publish the Steamworks settings.
5. In the store page's **Basic Info › Supported Features**, tick **Steam Cloud**.

Leave `config.rmmzsave` out. It holds the player's options and the graphics quality the game picked for that computer, which shouldn't follow the player to a different machine.

To try the setup before players see it, tick **Enable cloud support for developers only** on the same page. Then save on one computer, close the game, and load that save on another.

## For scripters

| Call | What it does |
|---|---|
| `ReactorSteam.available()` | Whether Steam is running for this game |
| `ReactorSteam.unlock(apiName)` | Unlocks an achievement |
| `ReactorSteam.clear(apiName)` | Locks it again, for testing |
| `ReactorSteam.isUnlocked(apiName)` | Whether an achievement is unlocked |
| `ReactorSteam.stat(name)` | An integer stat's value (stats are made in Steamworks) |
| `ReactorSteam.setStat(name, value)` | Sets an integer stat |

Every call does nothing when Steam is not connected.
