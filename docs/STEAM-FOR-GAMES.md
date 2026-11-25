# Putting your game on Steam

RPG Reactor can connect your game to Steam under your own Steam app, so its achievements unlock on the player's Steam account. This page covers setting up the app in Steamworks, the settings in RPG Reactor, and building for Steam.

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
