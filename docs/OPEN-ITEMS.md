# Open items (2026-12-09)

The working list for 0.99.8.4. [STATUS.md](STATUS.md#open-work) holds the standing threads and [OWNER-QUESTIONS.md](OWNER-QUESTIONS.md) the questions for the owner. Each item is short; "(was N)" points to the item of that number in [the list as it stood on 2026-12-09](archive/sessions/OPEN-ITEMS-2026-12-09.md), which keeps the full history, measurements and probe names. An item leaves when it is done; the doing goes in the changelog.

## A. Steam launch (Thursday 21 January 2027)

1. **Build review.** The first build (0.99.8.3) failed on three points, each fixed in 0.99.8.4 ([STORE-PAGE.md](steam/STORE-PAGE.md)). Review takes up to 14 business days: upload the 0.99.8.4 build by mid-December. The Windows failure was only reachable by launching through Steam, so launch the new build through Steam on a Windows laptop before sending it.
2. **Store page:** public as Coming Soon by 7 January at the latest (owner, in Steamworks).
3. **The live demo** (demo.rpgreactor.org) runs runtime 20261115.12. Deploy a current Demo before pointing anyone at it, and clear the test leftovers there (sleepers, chat, characters); keep the `E2E…` accounts (was 14).
4. **The 0.99.8.3 itch devlog** is drafted (`docs/posts/itch-devlog-0.99.8.3.md`), waiting for the owner's yes.
5. **Two itch.io reports (2026-12-09),** replies drafted for the owner to post: 121542650's invisible event text (fixed: a 0.99.0 blank project's flat window skin is replaced on open; why their new project says 0.99.0 is unknown, ask for Help › About) and Opti_Prime's missing floors and walls (Cyclone Tile Priority, fixed in 20261210.3; their roof clipping is B5).
6. **A Voice tag in Steamworks › Workshop › Tags** before anyone shares a Voiceover Studio voice (owner, 2026-12-11).

## B. Bugs to fix

1. **The online Engine relay** delivers to any player a message names (capped), not only a battle's members. Held: limiting it to the sender's map may cut a shared battle across maps ([changelog](../editor/changelog/0.99.8.4.md), 2026-12-09). The rest of the 2026-11-06 audit's list is fixed (was 16).
2. **Database close and reopen froze both editor pages** once on the RTX 5070 (ANGLE OpenGL, 2026-10-29); not seen since, no fix (was 9).
3. **Online characters:** at standard quality, clothing shows white patches (jeans waist, coat pockets); a cause and a fix were found in the 2026-11-10 audit, not yet confirmed by making a character. Sleeping players sink into the floor (was 14, 19).
4. **NW.js smoke scripts** (was 17): five scripts still click in the main window while the Database has its own (switch to its window handle); a few lose inputs at the hidden display's low frame rate. Their pictures still go to `/tmp/rr-*`: small files, and the hand-run GUI workflow on GitHub collects them from there, so they stay.
5. **Opti_Prime's roofs cut at the screen's right and bottom edges** with Hendrix 3D Light and Shadow on (itch.io, 2026-12-10). Their black screen and missing floors and walls were Cyclone Tile Priority, fixed (runtime 20261210.3). Not reproduced on MZ Map Set: Hendrix's houses come from their own maps. Ask for the map file, `data/Tilesets.json` and the tileset pictures.
6. **Flat lighting at darkness 0:** on a 2D map the lights add a glow over black and never show the floor under them; the lit look needs the lights in the multiply layer (found 2026-12-09, not changed).
7. **A placed model on MZ Map Set's Bar** (2D map) was not drawn in the 2026-12-09 probe, with or without Hendrix; may be the probe's own prop record, not checked.
8. **Grazing roof contact** where a tilted verge board lies on a gable ramp (mostly the two-storey house at North Haven (21, 86)) and a chapel column (was 10).
9. **Two tests fail since 304b17d1** (2026-12-10, the Iris Xe batch; the same on a clean copy of that commit): `frame-waste.test.cjs` ("a sheet is watched as it is laid, and the mirrors pass by one out of sight": the mirror code it reads changed) and `border-crossing-frame.test.cjs` ("a program changed while out of sight waits for its compile…": `ShaderWarmup.hide` no longer holds it back). Decide whether the code or the test is right.

## C. Built, waiting for the owner to see it

Each was checked by tests or on the hidden display only. None blocks anything; listed so they are not forgotten.

1. **Runtime 20261209.10:** fly the Shuttle across a border (the neighbouring map's rocks inside the map played, fixed in 20261209.9); MZ Map Set and Sang Hendrix - Lighting play as before with Hendrix on, its own three.js kept apart. Hendrix's flat shading is misplaced over a map made 3D (no 2D project meets it).
2. **This cycle:** custom openings and the Stargate Gun, the glow and sparks especially (the hidden display draws the Reactor room white); jumping onto a ladder and the party climbing a body length apart; the endless fall through two maps; Opening Gun's size and glow in the Database (was 32); Forge tools audit fixes, all 11 decisions, and high-res (>192×192) 5-column 2D animation sheets ([AUDIT-2026-12-09-FORGE.md](AUDIT-2026-12-09-FORGE.md)).
3. **Rigged models:** Jolt Eagle, Max Triton and Vay Drokan walking and running in a game; clothing on Carol and Vay walking, dashing and swimming, with wind on a map with foliage (was 30).
4. **The online server fixes of 2026-11-15:** weapons on the 2D drill map, the motorcycle over a border, a created character in battle, the admin page's Ban and Delete buttons (was 27). From the owner's 2026-11-04 play: whether "Connecting…" still stays in the corner, the light outline round characters in the first Reactor room, and the in-game creator's speed (was 15).
5. **0.99.6 presentation:** the Game Over picture and battle HUD art, the Battle Camera option, click-to-walk with the button held, a talking face in the message window (was 22). The audits of 2026-11-10 and 11-11 fixed over 440 findings covered by tests only ([AUDIT-2026-11-10.md](AUDIT-2026-11-10.md), [AUDIT-2026-11-11.md](AUDIT-2026-11-11.md)) (was 19, 20).
6. **Graphics backends on Windows:** a playtest from the editor on OpenGL and on Vulkan, F2's rows, the Graphics Backend settings (was 26); a pop-out panel window and the folder browser on a Windows laptop (NW.js 0.120, was 28).
7. **Battles and the camera:** how the Cinematic Cuts camera and slow motion feel (was 23); whether the party still looks choppy turning near the Reactor room's ladder, and the flickering shadow on the party's backs when riding (was 24 (k), (n)).
8. **Talking animals** in the real Builder or a game (was 4); faces' expressions on the new head: smile crease, teeth, tears (was 3, face session).
9. **Physical refresh:** a 180 Hz town walk, a vehicle ride and a sustained low-end check by eye (was 7).
10. **2026-12-11, runtime 20261211.14 and the editor:** the portal view and its Effekseer effect, vehicles and momentum through openings (the Shuttle to another map); vehicle crews in Classic and Tactical battles (Seats, Dismount, Mount, Drive, the vehicle boxes, the motorcycle cannons); trigger ranges in tiles with height on 3D maps; 8-direction turning and diagonal steps (the Mascot on map 8); a troop fought on the map the battle starts on, with the party and enemies placed per place in Troops, which now draws the whole forest map; the neighbouring-map band in the 3D editor; the Forge closing more than once.
11. **Forge › Voiceover Studio (2026-12-11):** listen to the voices: the changer was measured on a synthetic voice only, never heard. Recording was tried with the browser's fake microphone only; try a real one, on Windows too. Text to speech downloads its 92 MB model on first use.

## D. Unfinished features

1. **Maps above and below and custom openings** (was 24, 32): the other level's models, events and lights; an opening removed from a map leaves its other end; followers gathered, not walked through; a ladder's last stretch into a dark ceiling seen from below; the camera cuts at the change of map; the opening's lining takes only the room's walls or ceiling; a dragged line of stairs is a step a cell.
2. **Held-weapon poses** play unaimed on a skeleton read without fingers (pistol, rifle, sword, bow, cast, tread) (was 24 (f)).
3. **Clothing limits:** a fast kick can poke through for a moment; capes and clothing hung from the shoulders get no chains; flat plates with an open edge are left open by Fill holes (was 30).
4. **Clothes on extreme bodies:** plate armor holds to about 300% weight, cloth breaks up at 600% (was 21).
5. **Imported wearable art:** Carol, Jolt, Max and Vay have rough source panel cuts that need asset work (was 11).
6. **Demo models:** regenerate the Builder-made GLBs and sprite sheets before judging them or a release (was 5). Chibi style quality pass, later (was 6).
7. **Online worlds:** player-built structures are next; two real PCs over the internet, a real shared host, real microphones and crowds of custom models are untested (was 14).
8. **Voiceover Studio:** text to speech is English only (Kokoro's 28 voices); Piper would add other languages. It runs on one thread (7.9 s of speech took 9.8 s). The Character and Prop sprite sheets have no Export To Folder yet.
9. **Classic vehicle crews:** riders inside a large vehicle cannot use close-up attacks; Tactical lets them (offered 2026-12-11, no answer).

## E. Performance, measured and not done

1. **The weak-hardware batch of 2026-12-09** (runtime 20261209.8, made with another model): every switch is on for every machine, and the desktop was not benchmarked with `--toggle` for `Reactor3D.LayeredPieces` and the rest; the 512 px texture cut, Forest Road and the Reactor room were not measured. The owner sees better frame rates on both machines.
2. **Weak GPUs** (Iris Xe goal: 60 fps; was 18): a machine's first session still runs on Direct3D 11; a processor far too slow reaches 13-15 fps in North Haven's square; cold arrivals give frames of 0.7-0.8 s; an Options choice for the target frame rate; shimmer on fine textures at low Auto levels.
3. **Cold start** (was 26): a first start on Direct3D 11 compiles about 30 lit programs at 0.5-0.7 s each; a warm Direct3D start still builds 8 to 30; the first room takes 5 to 8 s to show on every backend.
4. **Battle start** (was 23): the first two seconds stop for 0.4 to 0.8 s; Classic battles have no warm-up of skills and animations like map battles (`ReactorFight.Stage.warm`). Effekseer effects now load with the battle (pull request 120).
5. **The party's seven models are 3.0 million triangles,** drawn every frame; stops of 30-59 ms while the camera turns at 600 fps in the Reactor room (was 24 (i), (l)).
6. **Very large pictures on the card** (runtime 20261210.2): only the squares of a picture over the texture limit that are near the screen are on the graphics card (79 to 91 MB of a 6500 x 17000 parallax at a dash, against 442). The tuned version is measured on the Iris Xe under OpenGL only: measure it under Direct3D 11 (`scratchpad/bigpar-laptop/README.md`), then remove its five switches.

## F. Elsewhere or parked

1. **Faces** belong to the owner's session with another model: visual acceptance, expressions, the under-chin shadow (OWNER-QUESTIONS C4), and removing the retired `FaceFieldData.js` once the face is accepted (was 2, 3, 13, 29).
2. **Hendrix 3D Light and Shadow:** two marked trees sharing a cell, parked by the owner (was 31).
3. **Splash pictures by the hundred** (owner, 2026-12-11): the editor shows every picture in `editor/images/splash/` as a deck. Two things for later: size (the six PNGs are 3.7 to 5 MB each, so 1,000 would be about 4.5 GB in the install; WebP at high quality is about a tenth of that, a choice for the owner), and the owner's idea of players making splash pictures on the Steam Workshop, the approved ones added to the folder in an update.
3. **Star Shift Rebellion** on its full plugin stack stops at `MOG_VariableHud.maxValue`; the Braver port has no full playthrough; detached editor windows' transparency on Linux; a long play with the unused-files record on (was 12, 25).
4. **CI leftovers:** exercise and floor poses go through `limitLegs`, which moves feet 1.7 to 6 cm in ten poses, not looked at by the owner; a real `nwbuild` has not run on the `glob` and `minimatch` overrides (was 1).
