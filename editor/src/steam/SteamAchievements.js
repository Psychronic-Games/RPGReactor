/**
 * RPG Reactor's own Steam achievements: the list (API names as set up in Steamworks > Stats & Achievements, with the
 * English name and description given there; docs/steam/ACHIEVEMENTS.md says how to set them up) and `earn(id)`,
 * which the editor calls where each one is earned. Without Steam (RRSteam unavailable) earn does nothing.
 * Steam shows the names, descriptions and icons itself, in the player's language, so nothing here is translated.
 */
(function(root) {
    'use strict';
    const LIST = [
        { id: 'NEW_PROJECT', name: 'A Blank Page', description: 'Create a new project.' },
        { id: 'FIRST_PLAYTEST', name: 'It Runs!', description: 'Playtest your game.' },
        { id: 'MAP_3D', name: 'A New Dimension', description: 'Open a map in 3D.' },
        { id: 'PROJECT_IMPORT', name: 'Welcome Home', description: 'Import a project made in another editor.' },
        { id: 'FORGE_CHARACTER', name: 'Character Smith', description: 'Add a character from the Forge to your project.' },
        { id: 'FORGE_PROP', name: 'Set Dresser', description: 'Add a prop from the Forge to your project.' },
        { id: 'FORGE_SOUND', name: 'Sound Designer', description: 'Save a sound effect made in the Forge.' },
        { id: 'BUILD_GAME', name: 'Ship It', description: 'Build your game for players.' },
        { id: 'WORKSHOP_SHARE', name: 'Show and Tell', description: 'Share a design on the Steam Workshop.' },
        { id: 'WORKSHOP_ADD', name: 'Borrowed Brilliance', description: 'Add a design from the Steam Workshop to a project.' },
        { id: 'RUNTIME_INSTALL', name: 'Reactor Online', description: 'Install the Reactor Runtime in an existing project.' },
        { id: 'FIRST_EVENT', name: 'Something Happens', description: 'Create an event on a map.' },
        { id: 'BUILD_PIECE', name: 'Groundbreaking', description: 'Place a building piece with the Builder.' },
        { id: 'SHAPE_TERRAIN', name: 'Earthmover', description: 'Reshape the land with the Builder.' },
        { id: 'PLACE_LIGHT', name: 'Let There Be Light', description: 'Place a light on a map.' },
        { id: 'MEDIA_SURFACE', name: 'Now Showing', description: 'Put a media surface on a map.' },
        { id: 'BLUEPRINT', name: 'Architect', description: 'Save a building as a blueprint.' },
        { id: 'FORGE_VOICE', name: 'Voice Actor', description: 'Save a voice line made in the Voiceover Studio.' },
        { id: 'VOICE_CHANGE', name: 'Many Voices', description: 'Change a recording into another voice.' },
        { id: 'FORGE_MUSIC', name: 'Composer', description: 'Save a song made in the Music Generator.' },
        { id: 'FORGE_ASSEMBLY', name: 'Some Assembly Required', description: 'Export a model from the Assembly Builder.' },
        { id: 'FORGE_ICON', name: 'Iconic', description: 'Add an icon from the Icon Generator to your icon set.' },
        { id: 'FORGE_ANIMATION', name: 'Frame by Frame', description: 'Save an animation made in the Animation Generator.' },
        { id: 'FORGE_EFFECT', name: 'Special Effects', description: 'Export an effect from the Effekseer Animation Generator.' },
        { id: 'PLACE_MODEL', name: 'Interior Decorator', description: 'Place a 3D model on a map.' },
        { id: 'GROW_FOLIAGE', name: 'Green Thumb', description: 'Grow plants with the Builder.' },
        { id: 'ADD_WATER', name: 'Make a Splash', description: 'Fill a basin or lay a river with the Builder.' },
        { id: 'JOIN_MAPS', name: 'Open World', description: 'Join two maps at their borders.' },
        { id: 'RIG_MODEL', name: 'No Bones About It', description: 'Give a 3D model a skeleton.' },
        { id: 'MODEL_MOTION', name: 'In Motion', description: 'Make a motion for a 3D model.' },
        { id: 'MAP_BATTLE', name: 'Battle Lines', description: 'Place a battle unit on a map.' },
        { id: 'VEHICLE_TYPE', name: 'Road Trip', description: 'Create a vehicle type in the Database.' },
        { id: 'QUEST_MADE', name: 'Call to Adventure', description: 'Write a quest in the Database.' },
        { id: 'DESIGN_UI', name: 'Looking Sharp', description: 'Design a user interface in the Database.' },
        { id: 'ONLINE_GAME', name: 'Better Together', description: 'Set your game to be played online.' },
        { id: 'WORKSHOP_PROJECT', name: 'Open House', description: 'Share a whole project on the Steam Workshop.' }
    ];
    const IDS = new Set(LIST.map(a => a.id));
    const earned = new Set();

    /** Unlock achievement `id` on Steam once per session. Answers whether Steam took it. */
    function earn(id) {
        if (!IDS.has(id) || earned.has(id)) return earned.has(id);
        const steam = root.RRSteam;
        if (!steam || !steam.available()) return false;
        if (steam.unlock(id)) earned.add(id);
        return earned.has(id);
    }

    const api = { LIST, earn };
    root.RRAchievements = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
