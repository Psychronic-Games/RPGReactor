# Music Generator

**Forge › Music Generator** makes game music from a description: battle themes, towns, dungeons, title screens. The music is made on your computer by an open music model, not on a server, and is yours to use in your project.

## Making a track

1. Open **Forge › Music Generator**.
2. Pick a **Model** from the list at the top. Each model is a download of a few gigabytes, too large to come with the editor: one not on your computer yet has a **Download** button beside it in the list, used once. One you no longer want has **Delete**, which frees its space (it can be downloaded again any time).
   - **Stable Audio 3 Small** (1.6 GB): instrumentals and loops. Clean, and fast even on modest computers.
   - **Stable Audio 3 Medium** (3.6 GB), marked **Recommended**: instrumentals and loops, richer and more detailed than Small; about as fast on a graphics card. The best music for the time it takes, and the one to start with.
   - **ACE-Step 1.5** (5.8 GB): songs with vocals in more than 50 languages, or instrumentals.
   - **Magenta RealTime 2** (3.7 GB) and **Magenta RealTime 3** (3.6 GB), by Google: instrumentals from a short style such as "disco funk", in 48 kHz stereo.
   - **ACE-Music V1 Flash** (6.8 GB): songs from your lyrics, or instrumentals, from a description written as a sentence or two.
   - **HeartMuLa** (7.7 GB): songs from your lyrics and comma-separated style tags. It always sings, so it has no **Instrumental** box and needs lyrics; for an instrumental, choose another model.
   - **MiniMax Music 3** (8.5 GB): songs from your lyrics and a description, or instrumentals. The slowest: about 80 seconds for 30 seconds of music on a graphics card.
   - **YuE2 3B** (4.7 GB): whole songs with vocals, or with **Instrumental** ticked, music without them (through an add-on that comes in the same download; it plans the music first, so it takes a few times longer). Songs use your lyrics and the description as their style, as long as **Length** says: lyrics too long for it are cut off, and short ones leave the music to carry on. It needs about 6 GB of free graphics memory to run on the card; with less it runs on the processor, several times slower, and says so.
3. Pick a style from the list on the left (Battle, Town, Dungeon, Sci-Fi Battle…), or type in **Search styles** to find one by name or by what it describes. Or write your own description in **Describe the music**: the instruments, the mood, the genre.
4. Set the **Length**, and the **Tempo** if you want one. ACE-Step also takes a **Key** (D minor, say) and, with **Instrumental** unticked, lyrics to sing and a **Voice** (female, male, duet or choir).
5. Click **Generate**. The new take plays, and joins the **Takes** list, newest first.

**Prompt tips**, under the description, opens a few tips for the model chosen. All of them listen best to a list of sounds rather than a story: genre, instruments, mood, tempo, separated by commas. For YuE2 songs, start with the language of the lyrics and name the singer's voice.

Each Generate makes a different take of the same description. Generate a few and keep the best. To make the same take again, type its seed (shown under it) into **Seed**.

Takes are kept with the project: the last 12 are still there when you open the Music Generator again. Remove one with its **×**.

## Fine-tuning

- **Follow the description**, from Loosely to Closely: how strictly the music keeps to what you wrote. Lower gives the model room to surprise you; higher sticks to the instruments and mood you named. The middle of the range is safest: at the top, Stable Audio gets loud and harsh.
- **Style**, from Safe to Experimental (ACE-Step): safe makes conventional choices; experimental takes more chances, and misses more often.

Both run from 0% to 100% and start at 50%, the model's own setting. Double-click a slider to put it back to 50%; **Reset** puts both back.

## Your own styles

When a description works well, click **Save as Style** and name it. It appears under **My Styles** at the top of the list, with its tempo, length and key, and stays with the project. Hover over one of your styles and click its **×** to remove it.

## Listening

Click a take to hear it, or click anywhere on the waveform to play from there. **Repeat**, at the top, plays it over and over while you listen (a looping track goes round its loop); it changes nothing in the track you save.

**Loop**, beside Length and Tempo, sets what kind of track is made:

- **Seamless loop** (the default): the track is cut to a stretch, a whole number of bars long, where its end leads back into its start the way the music itself goes on. Played on repeat, a player never hears it restart: right for a map or a battle. To make room for it, the model writes a take half as long again as the **Length** you set (a little longer for the model's own opening and ending), and the loop is taken from inside it. The status line says how long the loop is and how many bars.
- **Seamless loop with intro**: the same loop, with the take's opening before it. The opening plays once, then the loop repeats; a green marker on the waveform shows where the loop begins. The game reads this loop point from OGG, FLAC and WAV files.
- **No loop**: the whole take as made, for a victory fanfare or a cutscene.

Setting a **Tempo** helps the loop land on the beat. A take with no steady stretch (very short, or all build-up) has its end blended into its start instead, and the status line says so.

## Saving

Type a **Name**, pick the **Folder** (BGM by default) and the **Format** (OGG is smallest; FLAC is lossless and about a third smaller than WAV; MP3 cannot hold an intro's loop point), and click **Save to Project**. The track goes into the project's `audio` folder, ready for **Play BGM** or a map's music. **Save As…** saves it anywhere on your computer. For OGG and MP3, **Quality** sets the bitrate (8 of 10 by default: OGG at 128 kbps); WAV and FLAC are lossless and need none.

**Album art:** click the picture square on a take (or drop a picture onto the take) to give it a cover: PNG, JPEG or WebP, kept at up to 1000 pixels on its longest side. Saved OGG, FLAC and MP3 files carry it, as music players show it; WAV has no place for one. Hover the cover and click its × to remove it.

## Keeping and sharing music

**Save Music** keeps the finished track in the Forge, exactly as Save to Project would make it (its seamless loop, loop points and album art), in lossless FLAC, with the settings that made it (model, description, lyrics, length, tempo, sliders), in the **Group** you pick. **Open** lists what you kept: opening one puts its settings back and its track first in Takes. A kept track is never remade or cut again: it plays and saves as it was, whatever the models or the loop finding become later.

A kept piece can be shared on the **Steam Workshop** (Forge › Steam Workshop) with its music. Whoever subscribes clicks **Add to Project**, then **Open in Music Generator**, and saves it into their project in any format (OGG, MP3, FLAC or WAV, at the quality they choose), the same track you made. Your description and settings come with it, filled in, so **Generate** makes them new music in the same vein (never the same track: each generation differs).

## Speed

On a computer with a graphics card, Stable Audio 3 Small makes 30 seconds of music in about a second once its model is loaded (the first take of a session takes a few seconds longer while it loads). The engine runs on the graphics card through Vulkan on Linux; on Windows and macOS it runs in the editor's browser engine through WebGPU, which takes several seconds per take. ACE-Step needs the Linux engine for now.

When the graphics card has too little free memory for a model (another program is using it, or the model is larger than the card), the engine keeps what fits on the card and the rest in the computer's memory, and the card still does the work. That is slower than a model that fits, but far faster than the processor alone: MiniMax Music 3 made 30 seconds of music in about 3 minutes this way on a card with 5 GB free, against 80 seconds with the room it needs and over 25 minutes on the processor. Closing programs that use the card gives it the room.
