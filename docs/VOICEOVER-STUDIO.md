# Voiceover Studio

**Forge › Voiceover Studio** makes lines of spoken dialogue for your game. Start from text to speech, your microphone or a sound file, then turn the line into another voice: higher, lower, bigger, smaller, older, robotic, ghostly and more. One person can voice a whole cast this way.

## Making a line

1. Open **Forge › Voiceover Studio**.
2. Choose where the line comes from:
   - **Text to Speech**: type the line, pick a **Speaker** (28 English voices, American and British) and click **Speak**.
   - **Record**: pick a **Microphone**, click **Record**, say the line, click **Stop**.
   - **Sound File**: click **Open Sound File…** and pick a WAV, OGG, MP3 or other sound.
3. Pick a voice from the **Voices** list on the left, or shape your own (see below). The line plays as the new voice each time you change it. **Play Take** plays it as it was recorded or spoken.
4. Type a **Name**, pick the **Folder** (SE, ME, BGS or BGM) and the **Format**, and click **Save to Project**. The line is saved in the project's `audio` folder, ready for a **Play SE** or any other sound command.

Text to speech runs on your computer. The first time you click **Speak**, the speech model (about 90 MB) is downloaded and kept, and it works offline after that.

## Shaping a voice

- **Voice Map**: drag the dot. Across is pitch, from lower to higher. Up and down is size: a smaller voice (a child, a fairy) toward the top, a bigger one (a giant, an ogre) toward the bottom. The grey dots are the voices in the list. Arrow keys move the dot too.
- **Voice**: **Pitch** and **Size** as on the map, **Speed**, **Expression** (0 speaks on one note like a robot, 200% sings the line), and **Wobble** for a shaking voice.
- **Character**: **Breath** for a breathy or whispered sound, **Growl** for a rasp, **Grit** for a rough edge, **Metal** for a robot's ring.
- **Tone**: **Bass**, **Presence** and **Air**, and **Radio** for a walkie-talkie.
- **Space**: **Chorus** makes one speaker sound like several, **Echo**, and **Room** for a hall or a cave.
- **Output**: **Volume**. Every line is levelled first, so lines made at different times play at the same loudness.

**Trim silence** cuts the quiet before and after the line. **Reset** goes back to the natural voice.

## Keeping and sharing voices

**Save Voice** keeps the voice in the Forge: its settings, the line's text and the speaker. No audio file is made. **Open** shows the voices you have kept; open one, then speak, record or open a new line in that voice. Voices can be shared on the Steam Workshop from **Forge › Steam Workshop**, like the other Forge designs.

**Save As…** saves the line to any folder on your computer, outside the project too.

## Saving to another folder from other Forge tools

The **3D Character Builder**, the **3D Prop Builder** and the **Effekseer Animation Generator** have **Export To Folder…** next to their export button. It writes the same files the project would get (a model's GLB, picture and design; an effect and its textures) into a folder you choose. The **Sound Effect Generator** and the **Animation Generator** already ask where to save.
