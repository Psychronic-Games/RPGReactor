# Voiceover Studio

**Forge › Voiceover Studio** makes lines of spoken dialogue for your game. Start from text to speech, your microphone or a sound file, then turn the line into another voice: higher, lower, bigger, smaller, older, robotic, ghostly and more. One person can voice a whole cast this way.

## Making a line

1. Open **Forge › Voiceover Studio**.
2. Choose where the line comes from:
   - **Text to Speech**: type the line, pick a voice and click **Generate**. **Voice model** chooses who reads it: **OmniVoice**, **IndexTTS 2.5**, or **Kokoro** (see below).
   - **Record**: pick a **Microphone**, click **Record**, say the line, click **Stop**. Every recording is saved in the compact **Folder** and searchable **Recordings** dropdown right below (most recent first), stored in real folders/subfolders on disk so you can search by name, spoken words or folder, rename, move between existing or new folders, open a recording's folder in your OS file manager, reopen any previous take to re-alter it, or delete old ones whenever you like.
   - **Sound File**: click **Open Sound File…** and pick a WAV, OGG, MP3 or other sound.
3. Pick a voice from the **Voices** list on the left, or shape your own (see below). The line plays as the new voice each time you change it.
4. Type a **Name**, pick the **Folder** (SE, ME, BGS or BGM) and the **Format**, and click **Save to Project**. The line is saved in the project's `audio` folder, ready for a **Play SE** or any other sound command.

### OmniVoice, IndexTTS 2.5 and Kokoro

All three run on your computer, offline, and none comes with the editor: pick one from the **Voice model** list at the top of **Text to Speech**. It only reads text: a recording or a sound file is changed by the studio's voices below, never by a model. A model not on your computer yet has a **Download** button beside it, used once; one you no longer want has **Delete**, which frees its space (it can be downloaded again any time). OmniVoice is the one we recommend.

**OmniVoice** sounds the most natural and reads the line in whatever language it is written in, more than 600 of them, Korean, German and Russian included. You describe the voice instead of picking one: choose a **Character** (Hero, Heroine, Elder Wizard, Villain, Queen, Narrator, Shopkeeper, Child, Teen Rogue, or the whispering Spy), or set **Gender**, **Age**, **Pitch**, **Accent** and **Whisper** yourself. **Voice number** picks which of the many people who fit that description speaks: change the number and click **Generate** to hear another, and keep it the same so a character sounds alike in every line. OmniVoice is a 1.3 GB download. It is the default on Linux, where a line takes about a second on a graphics card; on Windows and macOS it runs too, more slowly, until its faster engine for those systems is ready.

**IndexTTS 2.5** speaks your typed line in any of the **522 real named speakers across 30 accents** (American through Welsh, up to 10 distinct women and 10 distinct men per accent), using the same commercially clean 42 MB accent voice pack as the voice changer. Pick an **Accent**, **Gender**, and **Speaker** (or click **Random Speaker**), click **Hear the Voice** to preview the speaker, and click **Generate** again any time for a fresh variation. Speaks English, Chinese, Japanese, Spanish and Arabic (3.5 GB model download once, shared with the voice changer).

**Kokoro** is small (337 MB) and quick everywhere. Pick a **Speaker**: there are 54, each named beside the list with its language (Spanish · Female, say).

Kokoro speaks on the graphics card when the editor can reach it (WebGPU), a minute of speech in a few seconds; otherwise on the processor, several sentences at once on a computer with eight or more threads. It reads nine languages: American and British English, Spanish, French, Italian, Brazilian Portuguese, Hindi, Japanese and Mandarin Chinese. Any speaker reads any of them, in its own accent: an American speaker reading a Japanese line sounds like an American speaking Japanese, and a Japanese speaker can read English the same way. **Language** says which language the line is in. **Automatic** goes by the line: kana is Japanese, Chinese characters Mandarin (Japanese for a Japanese speaker), Devanagari Hindi, and the Latin alphabet the speaker's own language (English for a Japanese, Mandarin or Hindi speaker). Pick a language yourself when Automatic cannot tell, such as Spanish words for an English speaker. English words inside a Japanese or Mandarin line are read as English. Korean, German, Russian and other languages are not spoken: record those lines.

### Changing your voice into another

A line you **Record** or open as a **Sound File** can become another voice and keep your timing, emotion and inflection: act the line yourself, and it comes out as the character.

At the top of Record and Sound File, **Voice changer** shows the model that does it, **MioCodec**: a 285 MB download the first time (with the audio engine if your computer does not have it yet), from its list or the **Download** under it. It runs on your computer, about a second for a line on a graphics card.

Then pick what your line becomes in **Change into**:

- **An OmniVoice voice**: describe it as you would in Text to Speech, with a **Character** or your own **Gender**, **Age**, **Pitch**, **Accent**, **Whisper** and **Voice number** (each number a different person who fits). OmniVoice speaks a short sample of that voice once, and your line takes the voice's sound from it. This needs OmniVoice downloaded.
- **A real accented voice**: 522 named real speakers across 30 alphabetically sorted accents (American through Welsh, including 100% studio-recorded British, Scottish, Irish, and Commonwealth voices alongside global accents), with up to 10 distinct women and 10 distinct men per accent spanning different ages and vocal pitches, plus a **Random Speaker** button. Curated from commercially clean open corpora (CSTR VCTK CC BY 4.0, GLOBE_V2 / Common Voice CC0, VoxPopuli CC0, and Google FLEURS CC BY 4.0) with strict acoustic gender verification, downloaded as a single 42 MB pack.
- **A voice from a sound file**: a few seconds of someone speaking clearly. The first ten seconds are used.

MioCodec keeps everything about how you said the line, your pronunciation included, and changes who is saying it: gender, age and the sound of the voice. That is why it works in any language and never adds or loses a word. It also means an accent comes from you: say the line in that accent yourself. **Hear the Voice** plays the voice your line becomes, to copy before you record.

#### Accents

For a line in another accent, pick **IndexTTS 2.5** in the Voice changer list (a 3.9 GB download the first time, with the speech-to-text model it uses and the 522 real accented voices). It says your line again in the chosen voice and its accent, and takes the feeling of the line from your recording. The accent comes from the voice it copies, so choose **A real accented voice**, or a sound file of a real speaker with the accent. OmniVoice voices offer every accent too, but beyond American, British, Australian and Canadian their accents are faint. IndexTTS softens the accent it copies, so expect it milder than the speaker's own. Each take also comes out a little differently, the accent included: press **Generate Voice** again to make a fresh take with the same settings, so you can keep the one that sounds most like the speaker.

Your recording is listened to first, and what you said appears in **Spoken words**, including any "um" or "uh". That is exactly what the new voice says: correct a word, take one out, or clear the box completely to re-listen to your recording automatically, then press **Generate Voice**. **Your delivery** sets how closely the new voice follows the way you said the line: **Half** (the start) keeps much of your feeling and lets the accent through; **Full** follows you more and pulls the accent toward your own; **A little** and **None** give the accent the most room. **Language** is found from the words; pick it yourself if a short line is taken for the wrong one. IndexTTS speaks English, Chinese, Japanese, Spanish and Arabic.

The new voice keeps your words and the feeling of the line, but paces the line in its own way, so its length can differ a little from yours. It takes several seconds a line on a graphics card. IndexTTS needs a recent audio engine, which the studio downloads on Windows, macOS and Linux. On an Intel Mac it runs on the processor and is slow.

Under **Your line** you record or open the line; under **New voice** you set the voice it becomes. A new recording comes out in the chosen voice at once. When you change a setting, the line beside **Generate Voice** says so, and **Generate Voice** makes the line again with the new settings and plays it. **Play Original** still plays it as you said it, and the **Voices** on the left, the emotions and every slider work on the changed voice as before. Pick **My own voice** to go back.

The voice changer needs the desktop editor's audio engine (the web editor does not have it).

## Playing and finding your place

The studio shows the line twice. **Take** is the line as it came: spoken, recorded or opened. **Voice** is the finished line, after the voice changes and the emotions; it is what gets saved. Each tab (**Text to Speech**, **Record**, **Sound File**) keeps its own take, and switching tabs stops playback cleanly. **Play** (or Space) and **Play Voice** play the finished line, **Loop** repeats it continuously while you tweak sliders in real time, **Play Original** plays the take as it came, and **Save Original…** saves the original take as a sound file before any voice changes.

Each waveform has a playhead and a time ruler, with the time and the length above it (0:01.2 / 0:03.4). Click anywhere on a waveform to play from there. **Stop** leaves the playhead where it got to, and **Play** goes on from there.

## Emotion

Parts of a line can carry an emotion: **Happy**, **Excited**, **Calm**, **Sad**, **Angry**, **Scared**, **Whisper** or **Shout**. Each changes the pitch, how much it moves, the pace and the loudness; some add breath, grit or a tremble.

- Drag across the **Voice** waveform, then click an emotion (with nothing dragged, it covers the whole line).
- Click a part's coloured bar to choose it. Drag its edges to resize it, drag its bar to move it, set its **Strength** (up to 200%), click another emotion to change it, or **Remove** it.
- Emotions can overlap: angry and sad over the same words sound like both.
- In a line to speak: `[sad] It's gone. [angry] Who did this?` (`[normal]` ends one).
- With **OmniVoice**, `[whisper]` in the line makes the voice itself whisper those words: a real whisper, unlike the Whisper effect laid over a part afterwards. OmniVoice also makes a few sounds written in the line: `[laughter]`, `[sigh]`, `[surprise-ah]`, `[surprise-oh]`, `[question-en]` and `[dissatisfaction-hnn]`. It has no other emotions of its own; the rest are the studio's effects over its voice.

Changing an emotion plays the line again from just before the part changed.

OmniVoice reads whole sentences best. A very short exclamation on its own ("Run!") sometimes comes out as silence; the studio asks again, and if it still fails it names the words, so you can reword them or join them to the next sentence.

## Shaping a voice

- **Voice Map**: drag the dot. Across is pitch, from lower to higher. Up and down is size: a smaller voice (a child, a fairy) toward the top, a bigger one (a giant, an ogre) toward the bottom. The grey dots are the voices in the list. Arrow keys move the dot too.
- **Voice**: **Pitch** and **Size** as on the map, **Speed**, **Expression** (0 speaks on one note like a robot, 200% sings the line), and **Wobble** for a shaking voice.
- **Character**: **Breath** blends in the voice's own whisper (a little is breathy, all of it a whisper), **Growl** for a rasp, **Grit** for a rough edge, **Metal** for a robot's ring.
- **Tone**: **Bass**, **Presence** and **Air**, and **Radio** for a walkie-talkie.
- **Space**: **Chorus** makes one speaker sound like several, **Echo**, and **Room** for a hall or a cave.
- **Output**: **Volume**. Every line is levelled first, so lines made at different times play at the same loudness.

**Trim silence** cuts the quiet before and after the line. **Randomize** in the **Voice Map** header picks a fresh voice combination while keeping your **Volume** unchanged, **Reset** goes back to the natural voice, and double-clicking any individual slider resets that slider alone. Adjusting the Voice Map or sliders while the finished voice is playing (or looping) smoothly morphs the audio in real time.

## Keeping and sharing voices

**Save Voice** keeps the voice in the Forge: its settings, the line's text and the speaker. No audio file is made. **Open** shows the voices you have kept; open one, then speak, record or open a new line in that voice. Voices can be shared on the Steam Workshop from **Forge › Steam Workshop**, like the other Forge designs.

**Save As…** saves the line to any folder on your computer, outside the project too.

## Saving to another folder from other Forge tools

The **3D Character Builder**, the **3D Prop Builder** and the **Effekseer Animation Generator** have **Export To Folder…** next to their export button. It writes the same files the project would get (a model's GLB, picture and design; an effect and its textures) into a folder you choose. The **Sound Effect Generator** and the **Animation Generator** already ask where to save.
