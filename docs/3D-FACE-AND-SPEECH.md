# Model face points, speech and prop playback

Face points tell the game where a 3D model's eyes and mouth are. The eyes set the first-person camera; the mouth lets the model talk. This page also covers voiced dialogue, talking animals, and the playback speed of placed models on 3D and 2D maps.

## Setting face points

1. In **Database › 3D Models**, select a model and click the **eye icon** to open **Face points**.
2. Choose **Eyes / camera** or **Mouth** and place the markers (below).
3. **Follow** chooses the bone or part each point moves with.
4. Click **Save face points**. Both points are saved together.

Editing uses the model's rest pose and leaves its skeleton, weights, carved parts and other settings unchanged.

**Eyes** is one marker. Drag it, drag its axis arrows, or open **Advanced** to type X, Y and Z.

**Mouth** is a ring of eight markers around the lips, with the lip line drawn across it.

- Drag a marker onto the edge of the lip; it lands on the model's surface.
- Left and right mirror each other. Hold **Alt** to move one side alone.
- Drag the middle dot to move the whole mouth. **Shift**-drag a marker to resize the ring.
- Only what lies inside the ring moves, so the ring sets the mouth's size. The lower markers set how far the lower lip can drop.
- **Mouth opening** scales how far it opens. **Mouth interior** and its color fill the opening; **None** leaves it unfilled.
- **Preview mouth** shows the result with the same geometry the game uses.

A model whose mouth was saved as three points (no ring) shows a ring worked out from them. It is saved as a ring only when you click **Save face points**.

## First-person camera

A first-person camera sits at the player model's eye point and follows its height, scale, facing and animated bone. Without an eye point, the camera uses an estimate near the top front of the model. Without a model, it uses the standard character eye height. The player's body and followers stay visible, so looking down shows the body.

## Talking characters

A model talks in two ways:

- **During Show Text.** A model with mouth shapes (visemes), such as a Character Builder character, moves its mouth with the letters as the message prints. No voice clip is needed. The speaker is found from the speaker name's actor or event, otherwise the event running the message.
- **With a voice clip,** through **Speak 3D Dialogue**. The mouth opens with the clip's loudness.

### Speak 3D Dialogue

1. Add **Events › Reactor 3D › Speak 3D Dialogue**.
2. Choose the speaker: an event, the player or a follower.
3. Choose a voice clip from `audio/se`. Set its volume, pitch and pan in the voice picker.
4. To show the words, uncheck **Wait for voice to finish** and add a normal **Show Text** command after it with the speaker and message.

The command plays the voice and moves the mouth; it shows no text. With **Wait for voice to finish** checked, the next command runs after the audio ends. Closing a message does not stop the voice. **Stop** ends the speaker's voice and resets its mouth. Leaving the scene also stops speech.

Older versions of this command stored `speaker` and `text` arguments. The game ignores them, and the editor removes them when you edit and accept the command. Move that text into a Show Text command; existing events are not rewritten automatically.

### How the mouth moves

The game uses the first of these the model has:

1. A `mouthOpen`, `jawOpen`, `viseme_a` or `viseme_aa` morph target.
2. A bone named `Jaw` or `LowerJaw`.
3. The mouth ring from face points. The game splits the model's triangles along the lip line and makes a lip morph for that model instance: the lower lip drops, the upper lip rises a quarter as far, and nothing outside the ring moves. A dark, inset lining fills the opening. The source model is not changed. A model with three mouth points and no ring uses a simpler version.

With a voice, the movement follows the audio's loudness, closes during silence, and keeps pace with the playback pitch and the audio clock. It is not phoneme recognition.

Check the result with **Preview mouth**. A ring on the chin opens the chin, and a point in empty space finds no mouth surface.

### Talking animals

Four-legged creatures from the Character Builder have a real mouth. The muzzle is cut along a lip line, a `Jaw` bone carries the skin, fur and whiskers below it, and a lining, tongue and teeth sit behind the lips. In the builder, **Head › Mouth opening** sets how far it rests open, and **Talk** tries it out.

In the game, a creature talks as a person does. During Show Text its jaw follows the letters as they print; with Speak 3D Dialogue it opens with the voice's loudness. Any model with a bone named `Jaw` or `LowerJaw` talks the same way.

### Speech from a script

To drive the mouth from your own voiceover system, attach its WebAudio buffer:

```js
Reactor3D.Speech.attach(character, voiceBuffer);
Reactor3D.Speech.play(character, { name: "voices/hello", volume: 90, pitch: 100, pan: 0 });
Reactor3D.Speech.stop(character);
```

`attach` follows a buffer you already play; it does not take over its playback. `play` plays a clip from `audio/se` and moves the mouth. Other sound effects do not make characters talk.

## Model animation speed

A placed model's **Playback** card (**Build bar › Models**) has **Speed (%)**: 100 is normal, 50 half speed, 200 double, from 1 to 1000. The speed belongs to the placement, so it does not change the model's shared animation.

To change it during play, use the **Set Model Animation Speed** event command. It does not restart the current action, and it also applies to later animations on that model. From a script:

```js
Reactor3D.setModelAnimationSpeed(character, 175);
```

Placed models' animations and light effects survive a return to the main menu. Finished one-shot animations and explicit stops stay stopped.

## Models on 2D maps

On a 2D map, a 3D model is drawn as a sprite rendered with an orthographic camera, with the same actions, repeats and timed effects as in the 3D scene. Anchored effects and carried lights show too. Lights keep their color, direction, flicker and pulse, drawn as soft translucent overlays; spot and beam lights show their tapered cone. Raised model sprites are sorted by height, but normal tile and event priority layers still come first.

## Face points reference

Face points are saved in `model.json` as `landmarks`, in the followed bone's or part's own coordinates:

```json
"landmarks": {
  "eyes": { "part": "Head", "offset": [0, 0.1, 0.08] },
  "mouth": { "part": "Head", "offset": [0, 0, 0.1], "interior": "dark", "interiorColor": "#080808", "open": 1,
    "outline": { "cornerL": [0.03, 0, 0.09], "upperL": [0.015, 0.008, 0.1], "upperM": [0, 0.01, 0.1], "upperR": [-0.015, 0.008, 0.1],
                 "cornerR": [-0.03, 0, 0.09], "lowerR": [-0.015, -0.008, 0.1], "lowerM": [0, -0.01, 0.1], "lowerL": [0.015, -0.008, 0.1] } },
  "upperLip": { "part": "Head", "offset": [0, 0.01, 0.1] },
  "lowerLip": { "part": "Head", "offset": [0, -0.01, 0.1] }
}
```

| Field | Meaning |
| --- | --- |
| `part` | The bone or part the point follows. A missing bone is ignored. |
| `offset` | The point in that part's coordinates. For the mouth it is written from the ring. |
| `outline` | The eight ring points, in the mouth part's coordinates. Left and right are the character's own. Without it, the three points (`mouth`, `upperLip`, `lowerLip`) are used. |
| `open` | How far the mouth opens, 0 to 2. Optional. |
| `interior`, `interiorColor` | What fills the opening, and its color. |

The numbers above are an example. Bone units differ between imported models, so place the points in the editor.

## Limits

- The generated mouth is a stylized opening for ordinary front-facing character meshes. It has no teeth or tongue and does not read the gum line from a texture. For close-up human characters, give the model an open-mouth morph or a jaw rig with teeth, tongue and inner-mouth geometry; existing morphs and jaw rigs keep their own interiors.
- Speech animation works on models in the 3D map scene.
- Creature eyes don't blink, and birds, reptiles and other non-four-legged creatures don't have the jaw mouth.
- Lighting of models on 2D maps is a flat approximation, without the 3D renderer's surface lighting or shadows.
- A model sprite on a 2D map grows its drawing area as limbs move, up to 4096 pixels or the graphics card's limit; a model larger than that is scaled to fit.
