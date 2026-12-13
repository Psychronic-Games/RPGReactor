# Voiceover Studio

**Forge › Voiceover Studio** makes lines of spoken dialogue for your game. Start from text to speech, your microphone or a sound file, then turn the line into another voice: higher, lower, bigger, smaller, older, robotic, ghostly and more. One person can voice a whole cast this way.

## Making a line

1. Open **Forge › Voiceover Studio**.
2. Choose where the line comes from:
   - **Text to Speech**: type the line, pick a voice and click **Generate**. **Engine** chooses who reads it: **OmniVoice** or **Kokoro** (see below).
   - **Record**: pick a **Microphone**, click **Record**, say the line, click **Stop**.
   - **Sound File**: click **Open Sound File…** and pick a WAV, OGG, MP3 or other sound.
3. Pick a voice from the **Voices** list on the left, or shape your own (see below). The line plays as the new voice each time you change it.
4. Type a **Name**, pick the **Folder** (SE, ME, BGS or BGM) and the **Format**, and click **Save to Project**. The line is saved in the project's `audio` folder, ready for a **Play SE** or any other sound command.

### OmniVoice and Kokoro

Both engines run on your computer, offline.

**OmniVoice** sounds the most natural and reads the line in whatever language it is written in, more than 600 of them, Korean, German and Russian included. You describe the voice instead of picking one: choose a **Character** (Hero, Heroine, Elder Wizard, Villain, Queen, Narrator, Shopkeeper, Child, Teen Rogue, or the whispering Spy), or set **Gender**, **Age**, **Pitch**, **Accent** and **Whisper** yourself. **Variation** picks which of the many people who fit that description speaks: change the number and click **Generate** to hear another, and keep it the same so a character sounds alike in every line. OmniVoice is downloaded the first time you choose it (1.3 GB, once). It is the default on Linux, where a line takes about a second on a graphics card; on Windows and macOS it runs too, more slowly, until its faster engine for those systems is ready.

**Kokoro** comes with the editor and is quick everywhere. Pick a **Speaker**: there are 54, each named beside the list with its language (Spanish · Female, say).

Kokoro's speech model comes with the full editor download; a lighter package leaves it out, and the studio then offers to download it (337 MB, once) the first time you open it. It speaks on the graphics card when the editor can reach it (WebGPU), a minute of speech in a few seconds; otherwise on the processor, several sentences at once on a computer with eight or more threads. It reads nine languages: American and British English, Spanish, French, Italian, Brazilian Portuguese, Hindi, Japanese and Mandarin Chinese. Any speaker reads any of them, in its own accent: an American speaker reading a Japanese line sounds like an American speaking Japanese, and a Japanese speaker can read English the same way. **Language** says which language the line is in. **Automatic** goes by the line: kana is Japanese, Chinese characters Mandarin (Japanese for a Japanese speaker), Devanagari Hindi, and the Latin alphabet the speaker's own language (English for a Japanese, Mandarin or Hindi speaker). Pick a language yourself when Automatic cannot tell, such as Spanish words for an English speaker. English words inside a Japanese or Mandarin line are read as English. Korean, German, Russian and other languages are not spoken: record those lines.

## Playing and finding your place

The studio shows the line twice. **Take** is the line as it came: spoken, recorded or opened. **Voice** is the finished line, after the voice changes and the emotions; it is what gets saved. **Play** (or Space) plays the finished line, and **Play Original** plays the take as it came.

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

**Trim silence** cuts the quiet before and after the line. **Reset** goes back to the natural voice.

## Keeping and sharing voices

**Save Voice** keeps the voice in the Forge: its settings, the line's text and the speaker. No audio file is made. **Open** shows the voices you have kept; open one, then speak, record or open a new line in that voice. Voices can be shared on the Steam Workshop from **Forge › Steam Workshop**, like the other Forge designs.

**Save As…** saves the line to any folder on your computer, outside the project too.

## Saving to another folder from other Forge tools

The **3D Character Builder**, the **3D Prop Builder** and the **Effekseer Animation Generator** have **Export To Folder…** next to their export button. It writes the same files the project would get (a model's GLB, picture and design; an effect and its textures) into a folder you choose. The **Sound Effect Generator** and the **Animation Generator** already ask where to save.
