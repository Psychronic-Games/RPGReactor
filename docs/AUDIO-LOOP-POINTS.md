# Audio formats and loop points

This page covers which audio formats the game plays, how it finds a file, where each format stores the point a track loops back to, and how to make a looping Opus track. The editor's previews (the Audio Player, the audio file picker and the Resource Manager) read loop tags the same way as the game and, where Web Audio is available, loop the track the same way, so a preview loops where the game will.

## Which files the game finds

The database stores a sound by name only, without an extension. The game asks for `<name>.ogg`. On desktop it checks the disk before loading, trying the requested extension first and then, in order: `.ogg`, `.mp3`, `.wav`, `.flac`, `.m4a`, `.opus`. In a web build, a failed request tries the same list. (`Utils.AUDIO_EXTENSIONS` and `Utils.resolveAudioExtension` in `runtime/reactor_core.js`.) No other extension is found.

The editor's audio pickers list the same six extensions: in event commands, Database tabs, animation sounds, and plugin parameters and commands with an `@dir audio/...` folder.

An Opus file plays under either name, `.opus` or `.ogg`. A `.opus` file is already an Ogg file, and loop tags are read from its contents, not its name. Because `.opus` comes last, a folder holding both `Theme.ogg` and `Theme.opus` plays `Theme.ogg`.

Every sound the game plays goes through the same loader, so a format that works for one kind of sound works for all: BGM, BGS, ME and SE from events and the System tab, animation sound timings, Battle Room effects, and plugins that call `AudioManager`, such as voice-line plugins.

## Where each format keeps its loop

A loop is two numbers counted in samples: where the loop starts and how long it is. When playback reaches start + length, it jumps back to start. A track with no loop tags loops from its start to its end.

| Format | Where the loop is stored | Tag names | Sample rate the numbers count at |
| --- | --- | --- | --- |
| Ogg Vorbis | comment header | `LOOPSTART`/`LOOPLENGTH`, or `LOOP_START`/`LOOP_END`; any case | the identification header's |
| Ogg Opus | `OpusTags` comments | as Vorbis | the original sample rate recorded in `OpusHead`; 48000 when none is recorded, or when the loop only fits the track at 48000 (see [When an Opus loop is counted at 48 kHz](#when-an-opus-loop-is-counted-at-48-khz)) |
| FLAC | `VORBIS_COMMENT` block | as Vorbis | `STREAMINFO`'s |
| MP3 | ID3v2 `TXXX` frames | `LOOPSTART`, `LOOPLENGTH`; any case | the first MPEG frame header's |
| WAV | sampler (`smpl`) chunk, first loop | the loop's start and end | the format (`fmt `) chunk's |
| M4A | none; the whole track loops | | |

`LOOP_END` is the sample where the loop ends, not a length, so the loop's length is end − start. When a file has both pairs, `LOOPLENGTH` wins. Vorbis, Opus and FLAC share one comment reader, so these rules hold for all three, and comments are read in full even when a large embedded picture spreads them across several Ogg pages.

Only BGM and BGS loop. ME and SE play once and ignore loop tags. A track inside a [music sequence](../editor/README.md#audio-player) also plays once, because the sequence decides what comes next; a sequence of a single plain track is ordinary BGM and keeps its loop.

## Making a looping Opus track

1. Measure the loop, in samples, in the file you are about to encode. In Audacity, set the selection toolbar to samples. In a WAV editor that writes sampler loops, read the loop's start and end.
2. Encode with `opusenc` from [opus-tools](https://opus-codec.org/downloads/), writing the two tags:

   ```bash
   opusenc --comment LOOPSTART=264600 --comment LOOPLENGTH=1323000 theme.wav theme.opus
   ```

3. Check it with `opusinfo theme.opus`. The comments should list both tags, and `Original sample rate` should be the rate of the WAV you measured. `opusenc` records the source file's rate there, which keeps the numbers lined up.
4. Put `theme.opus` in `audio/bgm/` (or `audio/bgs/`) and choose it as usual.

Opus files exported from other games or tools usually work as they are, including those tagged `loop_start`/`loop_end`.

### When an Opus loop is counted at 48 kHz

Opus always decodes at 48 kHz, and some taggers count the loop in those samples whatever rate the header records. A loop finder working on the decoded audio does this. So an Opus file whose header says 44100 can hold numbers counted at either rate, and the file does not say which.

The game reads them at the recorded rate unless that is impossible. Once the track is decoded and its length is known, a loop that would end past the end of the track at the recorded rate, but within it at 48 kHz, is read at 48 kHz. For example, a 163.09-second track tagged `LOOPLENGTH=7828363` under a 44100 header would end at 177.5 seconds, so it is read at 48 kHz and ends at the track's end. The editor's Audio Player applies the same rule once it knows the track's length.

A loop that fits the track at both rates is read at the recorded rate. If it was counted at 48 kHz, it lands about 9% late; if a file counted at 44100 has a header recording 48000, it lands about 9% early. `opusinfo` shows both the tags and the recorded rate. When they disagree, encode again from the WAV with `opusenc`, which records the rate you measured in.

## Opus elsewhere in the engine

- **Desktop builds** decode Opus natively. A browser that cannot play Ogg at all uses the runtime's bundled fallback decoder, which decodes Vorbis only, so Opus does not play there.
- **The Forge's Sound Effect Generator** saves its `.ogg` exports as Opus.
- **Deploy Game's audio compression** leaves Opus files as they are, under either name. Re-encoding them to Vorbis would lose quality on a file that is already as small, and could move the loop: FFmpeg decodes Opus at 48 kHz but copies loop numbers counted at the original rate unchanged. Vorbis, MP3 and M4A are re-encoded; WAV and FLAC become Vorbis. A WAV's sampler loop, and a `LOOP_START`/`LOOP_END` pair on Vorbis or FLAC, are written into the output as `LOOPSTART`/`LOOPLENGTH`. If an encode would lose the loop, that file is left uncompressed.
- **Encrypted audio** is decrypted before its loop is read, so encryption changes nothing on this page.

## Compatibility with RPG Maker MZ

RPG Maker MZ (checked against corescript 1.9.0) and older RPG Reactor versions read loops more narrowly:

- They ask for `.ogg` only (`AudioManager.audioFileExt`). Older RPG Reactor versions do not look for `.opus` either.
- They read only `LOOPSTART` and `LOOPLENGTH`, in capitals, from Ogg Vorbis, and only from comments on the first Ogg page, so a large embedded picture ahead of them hides them.
- They read no loop from Opus.

A track tagged any other way loops from its start there. For a file that must loop the same everywhere, use Ogg Vorbis with `LOOPSTART` and `LOOPLENGTH` in capitals, ahead of any embedded picture. For an Opus file that must at least play there, name it `.ogg`.

RPG Reactor also still reads the layout that narrower scan accepted (a tag name with its number 16 bytes after it) when its comment reader finds no loop, so files tagged that way keep working.
