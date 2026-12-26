/**
 * RRAssemblyBlocks - high-detail modular 3D building-block catalog for
 * Forge › 3D Assembly Builder (GalCiv III-style modular kitbashing).
 *
 * 214 detailed modular parts across 13 categories: Core Shapes, Buildings &
 * Architecture, Furniture & Interiors, Battle Bots & Mechs, Creatures & Organic,
 * Props, Fantasy & Nature, Hulls & Bulkheads, Wings & Fins, Vehicle & Drive,
 * Thrusters & Energy, Weapons & Tech, Connectors & Truss, and Details & Emblems.
 *
 * Every block builds clean, outward-facing closed geometry centered at the
 * local origin (nominal 1×1×1 footprint) split into main, trim, glass, and
 * glow sub-meshes with layered armor ribs, collars, louvers, actuators,
 * segmented deck lights, and recessed seams.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const CM = need('RRContainerMesh', '../Props/ContainerMesh.js');
    const VP = need('RRAssemblyVehicleParts', './AssemblyVehicleParts.js');
    const City = need('RRAssemblyCityParts', './AssemblyCityParts.js');
    const Cars = need('RRAssemblyCarParts', './AssemblyCarParts.js');
    const Finer = need('RRAssemblyFinerParts', './AssemblyFinerParts.js');
    const { add, sub, scale, norm, cross } = CM.vec;
    const TAU = Math.PI * 2;

    const CATEGORIES = [
        { id: 'shapes', label: 'Core Shapes' },
        { id: 'arch', label: 'Buildings & Architecture' },
        { id: 'furn', label: 'Furniture & Interiors' },
        { id: 'mechs', label: 'Battle Bots & Mechs' },
        { id: 'creatures', label: 'Creatures & Organic' },
        { id: 'props', label: 'Props, Fantasy & Nature' },
        { id: 'hulls', label: 'Hulls & Bulkheads' },
        { id: 'wings', label: 'Wings & Fins' },
        { id: 'vehicle', label: 'Vehicle & Drive' },
        { id: 'energy', label: 'Thrusters & Energy' },
        { id: 'tech', label: 'Weapons & Tech' },
        { id: 'truss', label: 'Connectors & Truss' },
        { id: 'details', label: 'Details & Emblems' }
    ];

    const MATERIALS = [
        ['titanium', 'Brushed titanium'],
        ['smooth', 'Painted matte'],
        ['gloss', 'Glossy car paint'],
        ['hex', 'Hex armor'],
        ['aircraft', 'Aircraft skin'],
        ['camo', 'Field camouflage'],
        ['industrial', 'Industrial steel'],
        ['concrete', 'Ribbed concrete'],
        ['stone', 'Carved stone'],
        ['brick', 'Laid brick'],
        ['wood', 'Timber planks'],
        ['chrome', 'Polished chrome'],
        ['rubber', 'Tread rubber'],
        ['glass', 'Tinted glass'],
        ['glow', 'Neon / Energy'],
        ['screen', 'Cyber display'],
        ['custom', 'Custom texture']
    ];

    /**
     * Finishes a part can use beside its own color, trim, glass and glow, the same whatever color the part is given:
     * a red car keeps clear windows, black tires and chrome.
     */
    const FINISHES = {
        pane: { color: '#1d272d', roughness: 0.05, metalness: 0.35, opacity: 0.46, doubleSided: true },
        clear: { color: '#e6eef3', roughness: 0.04, metalness: 0.1, opacity: 0.2, doubleSided: true },
        chrome: { color: '#d3d9de', roughness: 0.16, metalness: 0.92 },
        steel: { color: '#80878d', roughness: 0.38, metalness: 0.75 },
        rubber: { color: '#17181a', roughness: 0.88, metalness: 0.02 },
        dark: { color: '#111315', roughness: 0.42, metalness: 0.12 },
        brass: { color: '#b18a41', roughness: 0.3, metalness: 0.85 },
        linen: { color: '#e4ddcc', roughness: 0.92, metalness: 0 },
        leaf: { color: '#3f7738', roughness: 0.9, metalness: 0 },
        bark: { color: '#4d3a29', roughness: 0.95, metalness: 0 },
        cloth: { color: '#2d2f34', roughness: 0.9, metalness: 0 },
        lamp: { color: '#f4f7fb', roughness: 0.14, metalness: 0.1, emissive: '#eaf2ff', emissiveIntensity: 0.55 },
        red: { color: '#8f0d14', roughness: 0.14, metalness: 0.12, emissive: '#7a0a10', emissiveIntensity: 0.3 },
        redglow: { color: '#ff3a34', roughness: 0.2, metalness: 0.05, emissive: '#ff2a24', emissiveIntensity: 1.1 },
        amber: { color: '#ff9a2a', roughness: 0.2, metalness: 0.05, emissive: '#ff8412', emissiveIntensity: 0.6 },
        green: { color: '#3fe08a', roughness: 0.2, metalness: 0.05, emissive: '#2fd87c', emissiveIntensity: 1.1 }
    };
    const SLOTS = ['main', 'trim', 'glass', 'glow', ...Object.keys(FINISHES)];
    /**
     * Finishes drawn as one piece, each corner keeping its finish's color: a part's bolts, rods, seams and gaskets cost
     * the game one draw, not five (black takes next to no shine from the metal they share), its cloth and leaves another.
     */
    const FUSED = {
        metalwork: { of: ['chrome', 'steel', 'brass', 'dark', 'rubber'], roughness: 0.38, metalness: 0.6 },
        softwork: { of: ['cloth', 'linen', 'leaf', 'bark'], roughness: 0.9, metalness: 0 }
    };

    const BLOCKS = [
        // Core Shapes (11)
        { id: 'box', label: 'Beveled block', cat: 'shapes', icon: 'cube', defScale: [1, 1, 1], defColor: '#5c728a' },
        { id: 'wedge', label: 'Armor wedge', cat: 'shapes', icon: 'wedge', defScale: [1, 0.7, 1.4], defColor: '#5c728a' },
        { id: 'ramp', label: 'Curved hull ramp', cat: 'shapes', icon: 'ramp', defScale: [1, 0.65, 1.5], defColor: '#5c728a' },
        { id: 'cylinder', label: 'Cylinder', cat: 'shapes', icon: 'cyl', defScale: [0.9, 1.2, 0.9], defColor: '#697888' },
        { id: 'cone', label: 'Nose cone', cat: 'shapes', icon: 'cone', defScale: [0.9, 1.4, 0.9], defColor: '#697888' },
        { id: 'sphere', label: 'Sphere', cat: 'shapes', icon: 'sphere', defScale: [1, 1, 1], defColor: '#6c8096' },
        { id: 'dome', label: 'Dome cap', cat: 'shapes', icon: 'dome', defScale: [1.2, 0.75, 1.2], defColor: '#758fa8' },
        { id: 'torus', label: 'Torus ring', cat: 'shapes', icon: 'torus', defScale: [1.2, 0.35, 1.2], defColor: '#5b6c7d' },
        { id: 'capsule', label: 'Fuel capsule', cat: 'shapes', icon: 'capsule', defScale: [0.75, 1.4, 0.75], defColor: '#788896' },
        { id: 'hex', label: 'Hex hull', cat: 'shapes', icon: 'hex', defScale: [1.1, 1, 1.1], defColor: '#566b82' },
        { id: 'arch', label: 'Arch frame', cat: 'shapes', icon: 'arch', defScale: [1.4, 1.2, 0.5], defColor: '#6d7a88' },
        { id: 'half_cyl', label: 'Vault half-cylinder', cat: 'shapes', icon: 'vault', defScale: [1.4, 0.72, 1.6], defColor: '#6c7c8e' },
        { id: 'pyramid', label: 'Stepped pyramid', cat: 'shapes', icon: 'pyramid', defScale: [1.4, 1.2, 1.4], defMat: 'stone', defColor: '#8d877a' },
        { id: 'quarter_pipe', label: 'Concave fillet', cat: 'shapes', icon: 'fillet', defScale: [1.2, 0.85, 1.2], defColor: '#67788a' },
        { id: 'oct_ring', label: 'Open portal frame', cat: 'shapes', icon: 'portal', defScale: [1.4, 1.5, 0.36], defColor: '#627385' },

        // Hulls & Bulkheads (12)
        { id: 'saucer', label: 'Saucer disk', cat: 'hulls', icon: 'saucer', defScale: [2.2, 0.48, 2.2], defMat: 'titanium', defColor: '#8ea2b8' },
        { id: 'saucer_arc', label: 'Quarter saucer', cat: 'hulls', icon: 'arc', defScale: [1.6, 0.36, 1.6], defMat: 'titanium', defColor: '#7b92ab' },
        { id: 'bridge', label: 'Command bridge', cat: 'hulls', icon: 'bridge', defScale: [1.2, 0.72, 1.5], defMat: 'titanium', defColor: '#7389a1' },
        { id: 'stepped_hull', label: 'Stepped hull', cat: 'hulls', icon: 'stepped', defScale: [1.4, 0.72, 1.4], defMat: 'hex', defColor: '#5e748d' },
        { id: 'octa_pod', label: 'Octagonal pod', cat: 'hulls', icon: 'octa', defScale: [1.1, 0.95, 1.2], defMat: 'titanium', defColor: '#697f96' },
        { id: 'claw_hull', label: 'Twin-claw prow', cat: 'hulls', icon: 'claw', defScale: [1.3, 0.52, 1.8], defMat: 'hex', defColor: '#5a728a' },
        { id: 'u_rib', label: 'Curved hull rib', cat: 'hulls', icon: 'urib', defScale: [1.35, 1.05, 0.55], defMat: 'titanium', defColor: '#7b8fa6' },
        { id: 'fuselage', label: 'Tapered fuselage', cat: 'hulls', icon: 'fuselage', defScale: [1.05, 0.68, 2.4], defMat: 'titanium', defColor: '#8094aa' },
        { id: 'cargo_bay', label: 'Ribbed cargo bay', cat: 'hulls', icon: 'cargo', defScale: [1.15, 0.85, 1.85], defMat: 'industrial', defColor: '#647585' },
        { id: 'nose_cowl', label: 'Armored nose cowl', cat: 'hulls', icon: 'cowl', defScale: [1.05, 0.62, 1.65], defMat: 'titanium', defColor: '#7c90a6' },
        { id: 'chevron', label: 'Chevron hull', cat: 'hulls', icon: 'chevron', defScale: [1.9, 0.34, 1.4], defMat: 'hex', defColor: '#536c87' },
        { id: 'geodesic', label: 'Geodesic dome', cat: 'hulls', icon: 'geodesic', defScale: [1.35, 0.88, 1.35], defMat: 'glass', defColor: '#57c2f2' },

        // Wings & Fins (7)
        { id: 'wing', label: 'Swept wing', cat: 'wings', icon: 'wing', defScale: [1.8, 0.16, 1.2], defMat: 'titanium', defColor: '#5c728a' },
        { id: 'fin', label: 'Stabilizer fin', cat: 'wings', icon: 'fin', defScale: [0.16, 0.95, 1.0], defMat: 'titanium', defColor: '#4e6680' },
        { id: 'scythe_wing', label: 'Scythe wing', cat: 'wings', icon: 'scythe', defScale: [1.95, 0.15, 1.5], defMat: 'hex', defColor: '#4f6d8f' },
        { id: 'delta_wing', label: 'Delta blade', cat: 'wings', icon: 'delta', defScale: [1.75, 0.14, 1.55], defMat: 'titanium', defColor: '#6f859e' },
        { id: 'v_wing', label: 'V-fork wing', cat: 'wings', icon: 'vwing', defScale: [1.6, 0.95, 1.15], defMat: 'titanium', defColor: '#5b7694' },
        { id: 'crescent_wing', label: 'Crescent wing', cat: 'wings', icon: 'crescent', defScale: [1.85, 0.15, 1.35], defMat: 'chrome', defColor: '#9fb4c9' },
        { id: 'pylon', label: 'Armored pylon', cat: 'wings', icon: 'pylon', defScale: [1.25, 0.32, 0.85], defMat: 'industrial', defColor: '#52606e' },

        // Vehicle & Drive (8)
        { id: 'wheel', label: 'Treaded wheel', cat: 'vehicle', icon: 'wheel', defScale: [0.36, 0.85, 0.85], defMat: 'rubber', defColor: '#2a2e33' },
        { id: 'track', label: 'Tank track pod', cat: 'vehicle', icon: 'track', defScale: [0.46, 0.68, 2.0], defMat: 'rubber', defColor: '#2c3035' },
        { id: 'cockpit', label: 'Cockpit canopy', cat: 'vehicle', icon: 'cockpit', defScale: [0.95, 0.55, 1.45], defMat: 'glass', defColor: '#369cd4' },
        { id: 'armor', label: 'Armor plate', cat: 'vehicle', icon: 'armor', defScale: [1.1, 0.65, 0.18], defMat: 'hex', defColor: '#4e6073' },
        { id: 'strut', label: 'Hydraulic strut', cat: 'vehicle', icon: 'strut', defScale: [0.22, 1.1, 0.22], defMat: 'chrome', defColor: '#b8c4d0' },
        { id: 'exhaust', label: 'Exhaust stack', cat: 'vehicle', icon: 'exhaust', defScale: [0.24, 1.0, 0.45], defMat: 'industrial', defColor: '#4b5056' },
        { id: 'bumper', label: 'Heavy bumper', cat: 'vehicle', icon: 'bumper', defScale: [1.5, 0.36, 0.42], defMat: 'industrial', defColor: '#373e47' },
        { id: 'hover_pad', label: 'Hover repulsor', cat: 'vehicle', icon: 'hover', defScale: [0.95, 0.34, 1.05], defMat: 'titanium', defColor: '#4e5d6d' },
        { id: 'boat_hull', label: 'Ship / boat prow', cat: 'vehicle', icon: 'boat', defScale: [1.65, 0.85, 2.4], defMat: 'wood', defColor: '#765034' },
        { id: 'sail_mast', label: 'Rigged ship sail', cat: 'vehicle', icon: 'sail', defScale: [1.65, 2.2, 0.55], defMat: 'smooth', defColor: '#dfd6c3' },
        { id: 'propeller', label: 'Aero / sea propeller', cat: 'vehicle', icon: 'propeller', defScale: [1.15, 1.15, 0.36], defMat: 'chrome', defColor: '#bac6d4' },
        { id: 'handlebar', label: 'Bike fork & bars', cat: 'vehicle', icon: 'bike', defScale: [0.85, 1.05, 0.52], defMat: 'chrome', defColor: '#a8b6c4' },
        { id: 'spoiler_wing', label: 'Race rear spoiler', cat: 'vehicle', icon: 'spoiler', defScale: [1.55, 0.48, 0.58], defMat: 'hex', defColor: '#46586e' },

        // Thrusters & Energy (8)
        { id: 'thruster', label: 'Thruster nozzle', cat: 'energy', icon: 'thruster', defScale: [0.7, 0.7, 0.95], defMat: 'titanium', defColor: '#45515e' },
        { id: 'quad_thruster', label: 'Quad thruster', cat: 'energy', icon: 'quad', defScale: [1.1, 0.85, 0.9], defMat: 'industrial', defColor: '#45505c' },
        { id: 'ion_ring', label: 'Ion halo drive', cat: 'energy', icon: 'ionring', defScale: [1.3, 1.3, 0.42], defMat: 'titanium', defColor: '#4d5d70' },
        { id: 'warp_nacelle', label: 'Warp nacelle', cat: 'energy', icon: 'nacelle', defScale: [0.55, 0.58, 2.3], defMat: 'titanium', defColor: '#7a8ea3' },
        { id: 'core', label: 'Energy core', cat: 'energy', icon: 'core', defScale: [0.65, 1.1, 0.65], defMat: 'glow', defColor: '#3cf0ff' },
        { id: 'plasma_pad', label: 'Plasma disk', cat: 'energy', icon: 'plasma', defScale: [0.95, 0.26, 0.95], defMat: 'glow', defColor: '#4beeff' },
        { id: 'light_bar', label: 'Energy light bar', cat: 'energy', icon: 'lightbar', defScale: [0.16, 0.14, 1.5], defMat: 'glow', defColor: '#66f4ff' },
        { id: 'lamp', label: 'Headlight pod', cat: 'energy', icon: 'lamp', defScale: [0.34, 0.22, 0.28], defMat: 'glow', defColor: '#a8f4ff' },

        // Weapons & Tech (8)
        { id: 'turret', label: 'Twin gun turret', cat: 'tech', icon: 'turret', defScale: [0.72, 0.48, 1.35], defMat: 'titanium', defColor: '#485463' },
        { id: 'railgun', label: 'Heavy railgun', cat: 'tech', icon: 'railgun', defScale: [0.46, 0.44, 2.25], defMat: 'industrial', defColor: '#3c4754' },
        { id: 'panel', label: 'Computer panel', cat: 'tech', icon: 'panel', defScale: [0.95, 0.72, 0.32], defMat: 'titanium', defColor: '#3b4857' },
        { id: 'screen', label: 'Holo screen', cat: 'tech', icon: 'screen', defScale: [1.1, 0.68, 0.12], defMat: 'screen', defColor: '#3eeeff' },
        { id: 'monitor_arm', label: 'Monitor on arm', cat: 'tech', icon: 'monarm', defScale: [1.05, 0.96, 0.68], defMat: 'screen', defColor: '#3eeeff', defTrim: '#303946' },
        { id: 'desktop_monitor', label: 'Desktop monitor', cat: 'tech', icon: 'screen', defScale: [1.08, 0.78, 0.34], defMat: 'screen', defColor: '#48e6ff', defTrim: '#2f3742' },
        { id: 'crt_monitor', label: 'Retro CRT TV', cat: 'tech', icon: 'crt', defScale: [0.88, 0.80, 0.78], defMat: 'screen', defColor: '#56f5b0', defTrim: '#4c525c' },
        { id: 'keyboard_deck', label: 'Keyboard', cat: 'tech', icon: 'kbd', defScale: [0.82, 0.14, 0.36], defMat: 'titanium', defColor: '#3a4554', defTrim: '#7c8b9e' },
        { id: 'vent', label: 'Radiator vent', cat: 'tech', icon: 'vent', defScale: [0.85, 0.52, 0.24], defMat: 'industrial', defColor: '#48525d' },
        { id: 'antenna', label: 'Comms dish', cat: 'tech', icon: 'antenna', defScale: [0.75, 1.1, 0.75], defMat: 'titanium', defColor: '#98a6b5' },
        { id: 'radar_mast', label: 'Sensor mast', cat: 'tech', icon: 'radar', defScale: [0.85, 1.35, 0.45], defMat: 'titanium', defColor: '#778899' },
        { id: 'crate', label: 'Cargo pod', cat: 'tech', icon: 'crate', defScale: [0.95, 0.72, 0.95], defMat: 'industrial', defColor: '#5b6c5c' },

        // Connectors & Truss (6)
        { id: 'pipe', label: 'Flanged pipe', cat: 'truss', icon: 'pipe', defScale: [0.28, 0.28, 1.4], defMat: 'industrial', defColor: '#567892' },
        { id: 'elbow_pipe', label: '90° pipe elbow', cat: 'truss', icon: 'elbow', defScale: [0.75, 0.75, 0.34], defMat: 'industrial', defColor: '#5b7a94' },
        { id: 'l_bracket', label: 'L-joint bulkhead', cat: 'truss', icon: 'lbracket', defScale: [0.95, 0.95, 0.48], defMat: 'titanium', defColor: '#677b90' },
        { id: 'pillar', label: 'Support pillar', cat: 'truss', icon: 'pillar', defScale: [0.55, 2.2, 0.55], defMat: 'concrete', defColor: '#9aa4b0' },
        { id: 'truss', label: 'Steel truss', cat: 'truss', icon: 'truss', defScale: [0.42, 0.42, 2.0], defMat: 'industrial', defColor: '#505964' },
        { id: 'ring', label: 'Docking collar', cat: 'truss', icon: 'ring', defScale: [1.1, 0.35, 1.1], defMat: 'titanium', defColor: '#616f7e' },

        // Details & Emblems (5)
        { id: 'window', label: 'Framed viewport', cat: 'details', icon: 'window', defScale: [1.2, 0.85, 0.16], defMat: 'glass', defColor: '#4aa8db' },
        { id: 'solar_wing', label: 'Solar wing array', cat: 'details', icon: 'solar', defScale: [1.9, 0.10, 0.88], defMat: 'hex', defColor: '#1e385c' },
        { id: 'hex_frame', label: 'Hex energy ring', cat: 'details', icon: 'hexframe', defScale: [1.25, 0.22, 1.25], defMat: 'glow', defColor: '#6bf278' },
        { id: 'intake', label: 'Armored intake', cat: 'details', icon: 'intake', defScale: [0.75, 0.58, 1.1], defMat: 'titanium', defColor: '#546678' },
        { id: 'skull_crest', label: 'Skull emblem', cat: 'details', icon: 'skull', defScale: [0.82, 0.95, 0.28], defMat: 'smooth', defColor: '#e4e8ee' },

        // Buildings & Architecture (14)
        { id: 'wall_panel', label: 'Wall section', cat: 'arch', icon: 'wall', defScale: [2.2, 2.0, 0.36], defMat: 'stone', defColor: '#8d8a84' },
        { id: 'doorway', label: 'Doorway frame', cat: 'arch', icon: 'door', defScale: [1.5, 2.1, 0.42], defMat: 'wood', defColor: '#6e4c32' },
        { id: 'gable_roof', label: 'Pitched roof', cat: 'arch', icon: 'roof', defScale: [2.6, 1.2, 2.6], defMat: 'wood', defColor: '#6c3b2e' },
        { id: 'pagoda_roof', label: 'Flared spire roof', cat: 'arch', icon: 'pagoda', defScale: [2.5, 1.4, 2.5], defMat: 'stone', defColor: '#465a6e' },
        { id: 'stairs', label: 'Staircase', cat: 'arch', icon: 'stairs', defScale: [1.2, 1.2, 1.8], defMat: 'stone', defColor: '#8c8c88' },
        { id: 'balcony', label: 'Balcony & rail', cat: 'arch', icon: 'balcony', defScale: [1.9, 1.0, 0.95], defMat: 'stone', defColor: '#8f8c86' },
        { id: 'fence', label: 'Railing / fence', cat: 'arch', icon: 'fence', defScale: [1.8, 0.85, 0.16], defMat: 'wood', defColor: '#6f5136' },
        { id: 'column', label: 'Fluted column', cat: 'arch', icon: 'column', defScale: [0.62, 2.4, 0.62], defMat: 'stone', defColor: '#aba69c' },
        { id: 'battlement', label: 'Castle parapet', cat: 'arch', icon: 'castle', defScale: [2.2, 0.95, 0.45], defMat: 'stone', defColor: '#84827d' },
        { id: 'awning', label: 'Shop awning', cat: 'arch', icon: 'awning', defScale: [1.8, 0.65, 0.95], defMat: 'smooth', defColor: '#a63434' },
        { id: 'chimney', label: 'Chimney stack', cat: 'arch', icon: 'chimney', defScale: [0.68, 1.8, 0.68], defMat: 'stone', defColor: '#7a5248' },
        { id: 'signboard', label: 'Hanging sign', cat: 'arch', icon: 'sign', defScale: [1.35, 0.95, 0.18], defMat: 'wood', defColor: '#7b5838' },
        { id: 'spire', label: 'Tower spire', cat: 'arch', icon: 'spire', defScale: [0.75, 2.6, 0.75], defMat: 'titanium', defColor: '#6d7e92' },
        { id: 'bay_window', label: 'Bay window', cat: 'arch', icon: 'baywin', defScale: [1.45, 1.25, 0.58], defMat: 'glass', defColor: '#56a8d6' },
        { id: 'arch_bridge', label: 'Arched bridge span', cat: 'arch', icon: 'bridge_arch', defScale: [1.65, 1.15, 2.8], defMat: 'stone', defColor: '#8f8b83' },
        { id: 'gate_portcullis', label: 'Fortress portcullis', cat: 'arch', icon: 'gate', defScale: [1.8, 2.2, 0.44], defMat: 'stone', defColor: '#7a7872' },
        { id: 'dome_cupola', label: 'Temple cupola dome', cat: 'arch', icon: 'cupola', defScale: [2.1, 1.65, 2.1], defMat: 'stone', defColor: '#8d969e' },
        { id: 'roof_dormer', label: 'Roof dormer window', cat: 'arch', icon: 'dormer', defScale: [0.95, 0.95, 1.15], defMat: 'wood', defColor: '#7a5438' },
        { id: 'pillar_buttress', label: 'Flying buttress', cat: 'arch', icon: 'buttress', defScale: [0.46, 2.1, 1.35], defMat: 'stone', defColor: '#918d85' },
        { id: 'ac_unit', label: 'Rooftop HVAC unit', cat: 'arch', icon: 'hvac', defScale: [1.05, 0.72, 0.72], defMat: 'industrial', defColor: '#7c858e' },

        // Furniture & Interiors (18)
        { id: 'chair', label: 'Chair / throne', cat: 'furn', icon: 'chair', defScale: [0.72, 1.15, 0.72], defMat: 'wood', defColor: '#784e30' },
        { id: 'table', label: 'Table / bench', cat: 'furn', icon: 'table', defScale: [1.6, 0.82, 0.95], defMat: 'wood', defColor: '#7c5536' },
        { id: 'sofa', label: 'Sofa / couch', cat: 'furn', icon: 'sofa', defScale: [1.85, 0.88, 0.88], defMat: 'smooth', defColor: '#5e3c46', defRough: 0.82, defMetal: 0.02 },
        { id: 'bed', label: 'Bed / bunk', cat: 'furn', icon: 'bed', defScale: [1.35, 0.92, 2.1], defMat: 'wood', defColor: '#6e492e' },
        { id: 'bookshelf', label: 'Bookshelf', cat: 'furn', icon: 'shelf', defScale: [1.25, 1.95, 0.44], defMat: 'wood', defColor: '#6b472d' },
        { id: 'cabinet', label: 'Cabinet / locker', cat: 'furn', icon: 'cabinet', defScale: [0.95, 1.85, 0.54], defMat: 'industrial', defColor: '#4c5c6c' },
        { id: 'desk', label: 'Work desk', cat: 'furn', icon: 'desk', defScale: [1.65, 0.85, 0.88], defMat: 'wood', defColor: '#6d4b32' },
        { id: 'lamp_post', label: 'Lantern / lamp', cat: 'furn', icon: 'lamppost', defScale: [0.46, 2.2, 0.46], defMat: 'industrial', defColor: '#343b44' },
        { id: 'chest', label: 'Storage chest', cat: 'furn', icon: 'chest', defScale: [1.05, 0.72, 0.68], defMat: 'wood', defColor: '#754c2c' },
        { id: 'barrel', label: 'Barrel / drum', cat: 'furn', icon: 'barrel', defScale: [0.72, 0.98, 0.72], defMat: 'wood', defColor: '#7c5231' },
        { id: 'planter', label: 'Planter / urn', cat: 'furn', icon: 'planter', defScale: [0.92, 0.95, 0.92], defMat: 'stone', defColor: '#8d7d6c' },
        { id: 'hearth', label: 'Hearth / forge', cat: 'furn', icon: 'hearth', defScale: [1.55, 1.55, 0.78], defMat: 'stone', defColor: '#726d68' },
        { id: 'counter_bar', label: 'Shop / bar counter', cat: 'furn', icon: 'counter', defScale: [2.0, 1.05, 0.76], defMat: 'wood', defColor: '#764e31' },
        { id: 'stool', label: 'Bar stool', cat: 'furn', icon: 'stool', defScale: [0.52, 0.82, 0.52], defMat: 'wood', defColor: '#7d5436' },
        { id: 'chandelier', label: 'Chandelier', cat: 'furn', icon: 'chandelier', defScale: [1.35, 1.05, 1.35], defMat: 'chrome', defColor: '#c9a659' },
        { id: 'pedestal', label: 'Display pedestal', cat: 'furn', icon: 'pedestal', defScale: [0.85, 1.15, 0.85], defMat: 'stone', defColor: '#9c968b' },
        { id: 'cauldron', label: 'Alchemy cauldron', cat: 'furn', icon: 'cauldron', defScale: [0.95, 0.85, 0.95], defMat: 'industrial', defColor: '#3f454d' },
        { id: 'cryo_pod', label: 'Stasis / cryo pod', cat: 'furn', icon: 'cryo', defScale: [0.92, 2.25, 0.92], defMat: 'titanium', defColor: '#6b8096' },

        // Battle Bots & Mechs (33)
        { id: 'mech_arm', label: 'Articulated arm', cat: 'mechs', icon: 'mecharm', defScale: [0.38, 0.72, 1.45], defMat: 'industrial', defColor: '#6a7480' },
        { id: 'upper_limb', label: 'Hydraulic limb', cat: 'mechs', icon: 'limb', defScale: [0.42, 1.05, 0.42], defMat: 'titanium', defColor: '#5c6e80' },
        { id: 'forearm_gauntlet', label: 'Forearm gauntlet', cat: 'mechs', icon: 'gauntlet', defScale: [0.42, 0.46, 1.05], defMat: 'hex', defColor: '#4e6378' },
        { id: 'robot_hand', label: 'Mech grabber hand', cat: 'mechs', icon: 'hand', defScale: [0.48, 0.34, 0.68], defMat: 'titanium', defColor: '#66788a' },
        { id: 'pincer_jaw', label: 'Pinching claw jaw', cat: 'mechs', icon: 'pincer', defScale: [0.52, 0.26, 0.96], defMat: 'industrial', defColor: '#606d7a' },
        { id: 'claw_gripper', label: 'Triple claw hand', cat: 'mechs', icon: 'gripper', defScale: [0.68, 0.68, 0.95], defMat: 'titanium', defColor: '#586778' },
        { id: 'mech_leg', label: 'Armored mech leg', cat: 'mechs', icon: 'mechleg', defScale: [0.56, 1.65, 0.85], defMat: 'titanium', defColor: '#556677' },
        { id: 'mech_shin_greave', label: 'Flared mecha greave', cat: 'mechs', icon: 'greave', defScale: [0.58, 1.35, 0.76], defMat: 'titanium', defColor: '#dde4ec' },
        { id: 'mech_foot', label: 'Heavy walker foot', cat: 'mechs', icon: 'foot', defScale: [0.68, 0.36, 1.05], defMat: 'industrial', defColor: '#434f5c' },
        { id: 'spider_leg', label: 'Walker spider leg', cat: 'mechs', icon: 'spiderleg', defScale: [0.36, 1.25, 1.35], defMat: 'industrial', defColor: '#485462' },
        { id: 'ball_joint', label: 'Mech ball joint', cat: 'mechs', icon: 'joint', defScale: [0.46, 0.46, 0.46], defMat: 'chrome', defColor: '#98a6b5' },
        { id: 'mech_torso', label: 'Mech torso', cat: 'mechs', icon: 'torso', defScale: [1.35, 1.15, 0.95], defMat: 'hex', defColor: '#4e6378' },
        { id: 'mech_chest_vent', label: 'Mecha cockpit chest', cat: 'mechs', icon: 'mchest', defScale: [1.38, 1.05, 0.96], defMat: 'titanium', defColor: '#2d579a' },
        { id: 'mech_skirt', label: 'Armored waist skirt', cat: 'mechs', icon: 'mskirt', defScale: [1.35, 0.66, 0.92], defMat: 'titanium', defColor: '#dde4ec' },
        { id: 'mech_head', label: 'Bot visor head', cat: 'mechs', icon: 'bothead', defScale: [0.64, 0.56, 0.68], defMat: 'titanium', defColor: '#687d92' },
        { id: 'gundam_head', label: 'Mecha V-fin helmet', cat: 'mechs', icon: 'vfin', defScale: [0.68, 0.64, 0.72], defMat: 'titanium', defColor: '#e4eaf2' },
        { id: 'pauldron', label: 'Shoulder pauldron', cat: 'mechs', icon: 'pauldron', defScale: [0.78, 0.72, 0.82], defMat: 'hex', defColor: '#4c627a' },
        { id: 'mech_backpack', label: 'Mecha thruster pack', cat: 'mechs', icon: 'mpack', defScale: [1.18, 1.05, 0.74], defMat: 'industrial', defColor: '#3a4659' },
        { id: 'wing_binder', label: 'Mecha wing binder', cat: 'mechs', icon: 'binder', defScale: [2.15, 1.35, 0.34], defMat: 'titanium', defColor: '#e0e7f0' },
        { id: 'vernier_thruster', label: 'Vernier bell cluster', cat: 'mechs', icon: 'vernier', defScale: [0.64, 0.52, 0.82], defMat: 'industrial', defColor: '#485669' },
        { id: 'funnel_pod', label: 'Remote funnel pod', cat: 'mechs', icon: 'funnel', defScale: [0.34, 1.05, 0.42], defMat: 'titanium', defColor: '#dde4ec' },
        { id: 'beam_saber', label: 'Energy beam blade', cat: 'mechs', icon: 'saber', defScale: [0.22, 2.15, 0.22], defMat: 'glow', defColor: '#ff4298' },
        { id: 'mech_rifle', label: 'Mecha beam rifle', cat: 'mechs', icon: 'mrifle', defScale: [0.36, 0.58, 1.95], defMat: 'industrial', defColor: '#455162' },
        { id: 'mech_shield', label: 'Mecha kite shield', cat: 'mechs', icon: 'mshield', defScale: [0.95, 1.75, 0.28], defMat: 'titanium', defColor: '#b83238' },
        { id: 'shoulder_cannon', label: 'Shoulder beam cannon', cat: 'mechs', icon: 'scannon', defScale: [0.46, 0.52, 1.85], defMat: 'industrial', defColor: '#4d5c6e' },
        { id: 'saw_blade', label: 'Combat buzzsaw', cat: 'mechs', icon: 'saw', defScale: [1.1, 0.14, 1.1], defMat: 'chrome', defColor: '#c2cdd8' },
        { id: 'drill_cone', label: 'Spiral drill', cat: 'mechs', icon: 'drill', defScale: [0.62, 0.62, 1.45], defMat: 'chrome', defColor: '#aeb9c6' },
        { id: 'bot_flipper', label: 'Battle wedge flipper', cat: 'mechs', icon: 'flipper', defScale: [1.25, 0.42, 1.35], defMat: 'industrial', defColor: '#c4892a' },
        { id: 'gear_cog', label: 'Mechanical gear', cat: 'mechs', icon: 'gear', defScale: [1.05, 0.22, 1.05], defMat: 'industrial', defColor: '#7a8490' },
        { id: 'rotary_cannon', label: 'Gatling minigun', cat: 'mechs', icon: 'gatling', defScale: [0.48, 0.48, 1.85], defMat: 'industrial', defColor: '#56616e' },
        { id: 'missile_pod', label: '6-tube missile pod', cat: 'mechs', icon: 'missile', defScale: [0.82, 0.64, 0.88], defMat: 'hex', defColor: '#596b59' },
        { id: 'shield_emitter', label: 'Energy shield wall', cat: 'mechs', icon: 'eshield', defScale: [1.25, 1.25, 0.36], defMat: 'glass', defColor: '#3ee8ff' },
        { id: 'rotor_blades', label: 'Drone / heli rotor', cat: 'mechs', icon: 'rotor', defScale: [2.2, 0.24, 2.2], defMat: 'industrial', defColor: '#4d5866' },

        // Creatures & Organic (8)
        { id: 'horn_curved', label: 'Curved beast horn', cat: 'creatures', icon: 'horn', defScale: [0.44, 0.92, 0.82], defMat: 'smooth', defColor: '#cfc2a8' },
        { id: 'dragon_wing', label: 'Dragon / bat wing', cat: 'creatures', icon: 'dwing', defScale: [2.1, 1.25, 0.36], defMat: 'smooth', defColor: '#69343b' },
        { id: 'beast_claw', label: 'Beast talon foot', cat: 'creatures', icon: 'talon', defScale: [0.64, 0.44, 0.92], defMat: 'smooth', defColor: '#6e584a' },
        { id: 'spiked_tail', label: 'Segmented tail', cat: 'creatures', icon: 'tail', defScale: [0.44, 0.56, 2.1], defMat: 'smooth', defColor: '#5a6b54' },
        { id: 'fang_jaw', label: 'Dragon / beast head', cat: 'creatures', icon: 'beasthead', defScale: [0.82, 0.72, 1.25], defMat: 'smooth', defColor: '#6b4842' },
        { id: 'tentacle', label: 'Curled tentacle', cat: 'creatures', icon: 'tentacle', defScale: [0.48, 1.35, 1.15], defMat: 'smooth', defColor: '#6d4878' },
        { id: 'dorsal_fin', label: 'Spiked ridge crest', cat: 'creatures', icon: 'crest', defScale: [0.24, 0.68, 1.45], defMat: 'smooth', defColor: '#8c4444' },
        { id: 'shell_carapace', label: 'Segmented carapace', cat: 'creatures', icon: 'carapace', defScale: [1.35, 0.72, 1.65], defMat: 'hex', defColor: '#5a7355' },

        // Props, Fantasy & Nature (20)
        { id: 'sword_blade', label: 'Broad blade', cat: 'props', icon: 'sword', defScale: [0.42, 1.95, 0.16], defMat: 'chrome', defColor: '#c8d6e5' },
        { id: 'axe_head', label: 'Battle axe', cat: 'props', icon: 'axe', defScale: [0.78, 1.85, 0.18], defMat: 'chrome', defColor: '#b9c6d4' },
        { id: 'tower_shield', label: 'Armored shield', cat: 'props', icon: 'shield', defScale: [0.95, 1.35, 0.28], defMat: 'titanium', defColor: '#4d6580' },
        { id: 'crystal', label: 'Crystal cluster', cat: 'props', icon: 'crystal', defScale: [0.95, 1.35, 0.95], defMat: 'glow', defColor: '#5ee8ff' },
        { id: 'boulder', label: 'Faceted rock', cat: 'props', icon: 'rock', defScale: [1.35, 0.95, 1.2], defMat: 'stone', defColor: '#787773', defRough: 0.92, defMetal: 0.02 },
        { id: 'tree_canopy', label: 'Foliage cluster', cat: 'props', icon: 'foliage', defScale: [1.65, 1.35, 1.65], defMat: 'smooth', defColor: '#3f7344', defRough: 0.92, defMetal: 0.02 },
        { id: 'tree_trunk', label: 'Tree trunk', cat: 'props', icon: 'trunk', defScale: [0.75, 2.0, 0.75], defMat: 'wood', defColor: '#664830' },
        { id: 'pine_tree', label: 'Pine conifer tree', cat: 'props', icon: 'pine', defScale: [1.45, 2.6, 1.45], defMat: 'smooth', defColor: '#32633e', defRough: 0.94, defMetal: 0.02 },
        { id: 'mushroom', label: 'Giant mushroom', cat: 'props', icon: 'shroom', defScale: [1.1, 1.25, 1.1], defMat: 'smooth', defColor: '#b8424a', defRough: 0.6, defMetal: 0.02 },
        { id: 'brazier', label: 'Flame brazier', cat: 'props', icon: 'brazier', defScale: [0.85, 1.1, 0.85], defMat: 'industrial', defColor: '#42474e' },
        { id: 'campfire', label: 'Stone campfire', cat: 'props', icon: 'fire', defScale: [1.15, 0.65, 1.15], defMat: 'stone', defColor: '#7d7a74' },
        { id: 'well_frame', label: 'Wishing well', cat: 'props', icon: 'well', defScale: [1.35, 1.95, 1.35], defMat: 'stone', defColor: '#8c887f' },
        { id: 'tombstone', label: 'Gravestone / stele', cat: 'props', icon: 'grave', defScale: [0.82, 1.35, 0.34], defMat: 'stone', defColor: '#828488' },
        { id: 'potion_flask', label: 'Alchemy flask', cat: 'props', icon: 'flask', defScale: [0.56, 0.82, 0.56], defMat: 'glass', defColor: '#52e0ff' },
        { id: 'banner', label: 'Wall banner', cat: 'props', icon: 'banner', defScale: [0.88, 1.75, 0.18], defMat: 'smooth', defColor: '#9c2d3b' },
        { id: 'ladder', label: 'Access ladder', cat: 'props', icon: 'ladder', defScale: [0.68, 2.2, 0.18], defMat: 'industrial', defColor: '#6b7480' },
        { id: 'chain_link', label: 'Heavy iron chain', cat: 'props', icon: 'chain', defScale: [0.34, 1.45, 0.24], defMat: 'industrial', defColor: '#666f7a' },
        { id: 'anvil_block', label: 'Crusher hammer', cat: 'props', icon: 'hammer', defScale: [0.68, 0.72, 1.25], defMat: 'industrial', defColor: '#525b66' },
        { id: 'street_hydrant', label: 'Street hydrant', cat: 'props', icon: 'hydrant', defScale: [0.46, 0.88, 0.46], defMat: 'smooth', defColor: '#b83834', defRough: 0.38, defMetal: 0.02 },
        { id: 'dumpster', label: 'City dumpster', cat: 'props', icon: 'dumpster', defScale: [1.75, 1.15, 1.15], defMat: 'industrial', defColor: '#3f6b52' }
    ];
    if (VP) BLOCKS.push(...VP.BLOCKS);
    if (City) BLOCKS.push(...City.BLOCKS);
    if (Cars) BLOCKS.push(...Cars.BLOCKS);
    const BLOCK_MAP = new Map(BLOCKS.map(b => [b.id, b]));

    const ICONS = {
        cube: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12L4 7.5"/>',
        wedge: '<path d="M4 18h16L12 6zM4 18l4-3h12"/>',
        ramp: '<path d="M3 18h18V7c-5 0-12 4-18 11z"/>',
        cyl: '<ellipse cx="12" cy="6" rx="6" ry="2.5"/><path d="M6 6v12c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V6"/>',
        cone: '<path d="M12 3l7 15c0 1.4-3.1 2.5-7 2.5S5 19.4 5 18z"/>',
        sphere: '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4c2.5 2.5 2.5 13.5 0 16"/>',
        dome: '<path d="M4 17a8 8 0 0 1 16 0zM4 17h16"/>',
        torus: '<ellipse cx="12" cy="12" rx="9" ry="5"/><ellipse cx="12" cy="12" rx="4" ry="2"/>',
        capsule: '<rect x="7" y="3" width="10" height="18" rx="5"/><path d="M7 9h10M7 15h10"/>',
        hex: '<polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5"/>',
        arch: '<path d="M4 20V11a8 8 0 0 1 16 0v9h-4v-9a4 4 0 0 0-8 0v9z"/>',
        saucer: '<ellipse cx="12" cy="13" rx="9.5" ry="4"/><path d="M7 12c1-3 9-3 10 0"/>',
        arc: '<path d="M5 19V5a14 14 0 0 1 14 14H5z"/><path d="M5 13a6 6 0 0 1 6 6"/>',
        bridge: '<path d="M4 17l3-7h10l3 7zM8 10l2-4h4l2 4M7 14h10"/>',
        stepped: '<path d="M3 18h18l-2-4H5zm3-4h12l-2-4H8zm3-4h6l-1.5-3h-3z"/>',
        octa: '<polygon points="8,3 16,3 21,8 21,16 16,21 8,21 3,16 3,8"/>',
        claw: '<path d="M5 20V5l4 4v5h6V9l4-4v15z"/>',
        urib: '<path d="M5 20V9a7 7 0 0 1 14 0v11h-3.5V9a3.5 3.5 0 0 0-7 0v11z"/>',
        fuselage: '<path d="M12 3l6 6v10l-6 2-6-2V9zM12 3v18"/>',
        cargo: '<rect x="4" y="6" width="16" height="12" rx="2"/><path d="M9 6v12M15 6v12M4 12h16"/>',
        cowl: '<path d="M5 18l3-12h8l3 12zM8 14h8"/>',
        chevron: '<path d="M3 16L12 5l9 11-4 2-5-6-5 6z"/>',
        geodesic: '<path d="M4 17a8 8 0 0 1 16 0z"/><path d="M12 9l-5 8m5-8l5 8M6 13h12"/>',
        wing: '<path d="M3 14l14-6 4 2-6 8H3z"/>',
        fin: '<path d="M8 20L12 4l4 16zM8 15h8"/>',
        scythe: '<path d="M4 19c4-6 9-12 16-14-3 5-5 10-4 14l-5-3-7 3z"/>',
        delta: '<path d="M3 18L19 5l2 13zM9 14l8-4"/>',
        vwing: '<path d="M4 5l8 14 8-14-4 1-4 7-4-7z"/>',
        crescent: '<path d="M4 18C7 8 15 5 20 7c-5 2-8 6-9 11z"/>',
        pylon: '<path d="M4 8h16l-3 8H7zM9 8v8m6-8v8"/>',
        car: '<path d="M3 16v-3.5l3-1L8.5 7h7l3 4.5 2.5 1V16h-2M8 16h8M3 16h1M7 11.5h11"/><circle cx="6" cy="16.5" r="2"/><circle cx="18" cy="16.5" r="2"/>',
        wheel: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><path d="M12 4v4.5M12 15.5V20M4 12h4.5M15.5 12H20"/>',
        track: '<rect x="3" y="8" width="18" height="8" rx="4"/><circle cx="7.5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="16.5" cy="12" r="1.8"/>',
        cockpit: '<path d="M4 16c1-6 5-9 10-9h4l2 9zM10 7l2 9"/>',
        armor: '<path d="M4 7l3-2h10l3 2v10l-3 2H7l-3-2zM8 12h8"/>',
        strut: '<path d="M9 3h6v7H9zM11 10v11m2-11v11M8 21h8"/>',
        exhaust: '<path d="M7 20V9a4 4 0 0 1 4-4h6v3h-5a1 1 0 0 0-1 1v11z"/>',
        bumper: '<path d="M3 10h18v5H3zM6 10V7m12 3V7M8 15v3m8-3v3"/>',
        hover: '<ellipse cx="12" cy="13" rx="8" ry="4"/><path d="M6 10l2-3h8l2 3M8 18h8"/>',
        thruster: '<path d="M7 6h10l3 10H4zM8 16v3m4-3v4m4-4v3"/>',
        quad: '<circle cx="8" cy="8" r="3"/><circle cx="16" cy="8" r="3"/><circle cx="8" cy="16" r="3"/><circle cx="16" cy="16" r="3"/>',
        ionring: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="5"/><path d="M12 3.5V7m0 10v3.5M3.5 12H7m10 0h3.5"/>',
        nacelle: '<rect x="5" y="7" width="14" height="10" rx="5"/><path d="M9 12h8M6 9v6"/>',
        core: '<circle cx="12" cy="12" r="4"/><path d="M12 3v3m0 12v3M5 7l2.5 1.5M16.5 15.5L19 17M19 7l-2.5 1.5M7.5 15.5L5 17"/>',
        plasma: '<ellipse cx="12" cy="13" rx="8.5" ry="5"/><ellipse cx="12" cy="12" rx="4.5" ry="2.5"/>',
        lightbar: '<rect x="3" y="9" width="18" height="6" rx="3"/><path d="M7 12h10"/>',
        lamp: '<rect x="5" y="7" width="14" height="10" rx="2"/><circle cx="12" cy="12" r="2.5"/>',
        turret: '<rect x="4" y="10" width="10" height="7" rx="1"/><path d="M14 12h7m-7 3h7M6 17v3m6-3v3"/>',
        railgun: '<rect x="3" y="9" width="8" height="6" rx="1"/><path d="M11 10h10M11 14h10M14 12h6"/>',
        panel: '<rect x="4" y="4" width="16" height="16" rx="1"/><rect x="7" y="7" width="10" height="5"/><path d="M7 15h3m4 0h3"/>',
        screen: '<rect x="3" y="5" width="18" height="12" rx="1"/><path d="M8 20h8M12 17v3"/>',
        monarm: '<rect x="4" y="4" width="14" height="9" rx="1"/><path d="M11 13v2l5 2v3m-3 0h6"/>',
        crt: '<rect x="3" y="5" width="18" height="13" rx="2"/><rect x="5.5" y="7.5" width="10" height="8" rx="1"/><circle cx="18" cy="10" r="1"/><circle cx="18" cy="13.5" r="1"/><path d="M7 18l-1 2m11-2l1 2"/>',
        kbd: '<rect x="3" y="8" width="18" height="9" rx="1.5"/><path d="M6 11h2m2 0h2m2 0h4M6 14h12"/>',
        vent: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M7 9h10M7 12h10M7 15h10"/>',
        antenna: '<path d="M12 20v-7M7 8a7 7 0 0 0 10 0zM12 8l3-4"/>',
        radar: '<path d="M12 20V6M6 7h12M8 11h8M9 20h6"/>',
        crate: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M4 10h16M9 5v14m6-14v14"/>',
        pipe: '<path d="M3 9h18v6H3zM7 7v10M17 7v10"/>',
        elbow: '<path d="M6 19V11a5 5 0 0 1 5-5h8v4h-8a1 1 0 0 0-1 1v8z"/>',
        lbracket: '<path d="M5 4h5v11h9v5H5z"/>',
        pillar: '<path d="M6 4h12v3H6zm2 3h8v10H8zm-2 10h12v3H6z"/>',
        truss: '<path d="M3 7h18v10H3zM3 7l6 10 6-10 6 10"/>',
        ring: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4.5"/>',
        window: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M12 5v14M4 12h16"/>',
        solar: '<rect x="3" y="6" width="18" height="12" rx="1"/><path d="M9 6v12M15 6v12M3 12h18"/>',
        hexframe: '<polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5"/><polygon points="12,7 16.5,9.5 16.5,14.5 12,17 7.5,14.5 7.5,9.5"/>',
        intake: '<path d="M4 16l3-9h10l3 9zM8 10h8M7 13h10"/>',
        mecharm: '<path d="M5 19l4-8 6-4 4 2m-4-2l2-4"/>',
        skull: '<path d="M6 14a6 6 0 1 1 12 0v3h-2v3H8v-3H6z"/><circle cx="9.5" cy="12" r="1.4"/><circle cx="14.5" cy="12" r="1.4"/>',
        wall: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M3 9h18M3 15h18M9 4v5m6 0v6M9 15v5"/>',
        door: '<path d="M5 20V5h14v15M8 20V8a4 4 0 0 1 8 0v12"/><circle cx="14" cy="14" r="0.9"/>',
        roof: '<path d="M2 13L12 4l10 9M5 11v9h14v-9"/>',
        pagoda: '<path d="M3 16c4-2 6-6 9-12 3 6 5 10 9 12H3zM6 20h12"/>',
        stairs: '<path d="M4 20h16V5h-4v4h-4v4H8v4H4z"/>',
        balcony: '<path d="M3 14h18v4H3zM5 14V7h14v7M9 7v7m6-7v7"/>',
        fence: '<path d="M4 6v14M10 6v14M14 6v14M20 6v14M3 10h18M3 16h18"/>',
        column: '<path d="M6 4h12v3H6zM8 7v10m4-10v10m4-10v10M6 17h12v3H6z"/>',
        castle: '<path d="M4 20V6h4v4h3V6h2v4h3V6h4v14z"/>',
        awning: '<path d="M3 8h18l-2 7H5zM7 8l-1 7m6-7v7m5-7l1 7"/>',
        chimney: '<path d="M7 20l1-13h8l1 13zM6 7h12V4H6z"/>',
        sign: '<path d="M4 4v16M4 6h15v9H7V6"/>',
        spire: '<path d="M12 2l4 18H8zM7 15h10"/>',
        baywin: '<path d="M4 7l3-2h10l3 2v10l-3 2H7l-3-2zM9 5v14m6-14v14"/>',
        chair: '<path d="M7 4v9h10v7M7 13v7M7 8h10"/>',
        table: '<path d="M3 8h18v3H3zM6 11v9m12-9v9"/>',
        sofa: '<path d="M4 11V8h16v3m-16 0h16v6H4zm2 6v3m12-3v3"/>',
        bed: '<path d="M3 18V7h3v5h15v6M3 15h18"/>',
        shelf: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M5 9h14M5 15h14"/>',
        cabinet: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M12 3v18M9 11v2m6-2v2"/>',
        desk: '<path d="M3 7h18v3H3zM4 10v10h5V10m6 0v10h5V10"/>',
        lamppost: '<path d="M12 20V8M8 20h8M9 8h6l1-4H8z"/>',
        chest: '<rect x="4" y="8" width="16" height="11" rx="2"/><path d="M4 12h16M11 11h2v3h-2z"/>',
        barrel: '<ellipse cx="12" cy="5" rx="6" ry="2"/><path d="M6 5c-1.5 5-1.5 9 0 14 0 1.1 2.7 2 6 2s6-.9 6-2c1.5-5 1.5-9 0-14M5.3 10h13.4M5.3 15h13.4"/>',
        planter: '<path d="M6 13h12l-2 7H8zM12 13V6m0 3c-2-2-4-1-4 1m4-2c2-2 4-1 4 1"/>',
        hearth: '<path d="M4 20V6h16v14H4zM8 20v-7a4 4 0 0 1 8 0v7M3 6h18"/>',
        pincer: '<path d="M5 18c2-6 6-12 14-14-3 5-4 9-2 13l-5-3-7 4z"/>',
        limb: '<rect x="8" y="3" width="8" height="18" rx="3"/><path d="M6 7h12M6 17h12M12 7v10"/>',
        gauntlet: '<path d="M4 9l12-3 4 4v4l-4 4-12-3zM14 7v10"/>',
        hand: '<path d="M6 15V8a1.5 1.5 0 0 1 3 0v4m0-5a1.5 1.5 0 0 1 3 0v5m0-4a1.5 1.5 0 0 1 3 0v5m0-3a1.5 1.5 0 0 1 3 0v6a5 5 0 0 1-5 5H9a4 4 0 0 1-4-4v-2"/>',
        foot: '<path d="M8 4h8v7l5 4v4H3v-4l5-4zM8 15h8"/>',
        gripper: '<path d="M8 20v-4h8v4M7 16L4 9l3-4m10 11l3-7-3-4M12 16V6"/>',
        saw: '<circle cx="12" cy="12" r="5"/><path d="M12 3l2 4m6-1l-3 4m5 4l-4 1m1 6l-4-3m-4 5l-1-4m-6 1l3-4m-5-4l4-1m-1-6l4 3"/>',
        drill: '<path d="M4 12l16-6v12zM9 9.5v5m4-6.5v8"/>',
        joint: '<circle cx="12" cy="12" r="5"/><path d="M3 9h5m8 0h5M3 15h5m8 0h5"/>',
        torso: '<path d="M5 5h14l-2 9-5 5-5-5zM9 10h6"/>',
        bothead: '<rect x="5" y="6" width="14" height="12" rx="3"/><path d="M8 11h8M12 6V3"/>',
        mechleg: '<path d="M8 4h6l2 7-4 5h5v4H7v-4l4-5-3-7z"/>',
        pauldron: '<path d="M4 16C4 8 10 4 19 6l1 10-8 4z"/>',
        flipper: '<path d="M3 17L19 7v10zM15 17v3"/>',
        spiderleg: '<path d="M4 11l6-6 6 5 4 10"/>',
        gear: '<circle cx="12" cy="12" r="4"/><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
        sword: '<path d="M12 3l2 12h-4zM7 15h10M12 15v6"/>',
        shield: '<path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/>',
        crystal: '<path d="M12 3l4 8-2 9H10l-2-9zm-6 8l3 9H5l-2-6zm12 0l3 3-2 6h-4z"/>',
        rock: '<path d="M4 17l3-9 6-3 6 4 1 8-8 2z"/>',
        foliage: '<path d="M7 17a4 4 0 0 1 0-8 5 5 0 0 1 9.5-1A4 4 0 0 1 17 17z"/>',
        trunk: '<path d="M8 20l2-8-3-6m9 14l-2-8 3-6M10 12h4"/>',
        brazier: '<path d="M5 10h14l-3 5H8zM9 15l-2 5m8-5l2 5M12 4c2 2 2 4 0 6-2-2-2-4 0-6z"/>',
        banner: '<path d="M4 4h16M6 4v16l6-4 6 4V4"/>',
        ladder: '<path d="M8 3v18M16 3v18M8 7h8M8 12h8M8 17h8"/>',
        hammer: '<rect x="4" y="6" width="16" height="9" rx="2"/><path d="M12 15v6"/>',
        vault: '<path d="M4 17a8 8 0 0 1 16 0zM4 17h16"/>',
        pyramid: '<path d="M3 19h18l-2-4H5zm3-4h12l-2-4H8zm3-4h6l-3-6z"/>',
        fillet: '<path d="M4 4h4a12 12 0 0 0 12 12v4H4z"/>',
        portal: '<rect x="4" y="3" width="16" height="18" rx="1"/><rect x="8" y="7" width="8" height="14"/>',
        boat: '<path d="M3 13l3 6h12l3-6H3zM12 5v8"/>',
        sail: '<path d="M6 20V4m0 2c6 1 11 4 12 9H6"/>',
        propeller: '<circle cx="12" cy="12" r="2.5"/><path d="M12 9.5V3m2 10.5l5.5 3M10 13.5l-5.5 3"/>',
        bike: '<path d="M5 7h14M9 7l-2 13m8-13l2 13M8 12h8"/>',
        spoiler: '<path d="M3 8h18l-2 4H5zM7 12v7m10-7v7"/>',
        bridge_arch: '<path d="M3 10h18v9h-4v-3a5 5 0 0 0-10 0v3H3z"/>',
        gate: '<path d="M4 20V8a8 8 0 0 1 16 0v12M8 5v15m4-16v16m4-15v15M4 12h16M4 16h16"/>',
        cupola: '<path d="M5 14a7 7 0 0 1 14 0v5H5zM12 4v3"/>',
        dormer: '<path d="M5 10l7-6 7 6v9H5zM9 12h6v5H9z"/>',
        buttress: '<path d="M5 20V4h4v16zm4-10c4 0 8 4 10 10h-4c-1.5-4-3.5-6-6-6z"/>',
        hvac: '<rect x="3" y="6" width="18" height="12" rx="1"/><circle cx="9" cy="12" r="3.5"/><path d="M15 9h3m-3 3h3m-3 3h3"/>',
        counter: '<path d="M3 8h18v3H3zm1 3h16v9H4zM6 17h12"/>',
        stool: '<ellipse cx="12" cy="7" rx="6" ry="2.5"/><path d="M8 9l-2 11m10-11l2 11M7 16h10"/>',
        chandelier: '<path d="M12 3v7M5 14h14M7 14v-3m5 3v-3m5 3v-3M6 17h12"/>',
        pedestal: '<path d="M6 5h12v3H6zm2 3h8v9H8zm-3 9h14v3H5z"/>',
        cauldron: '<path d="M6 10h12c1 6-2 9-6 9s-7-3-6-9zM8 19l-1 2m9-2l1 2"/>',
        cryo: '<rect x="7" y="4" width="10" height="16" rx="2"/><path d="M5 6h14M5 18h14M12 8v8"/>',
        gatling: '<rect x="3" y="8" width="6" height="8" rx="1"/><path d="M9 9h12M9 12h12M9 15h12"/>',
        missile: '<rect x="4" y="6" width="16" height="12" rx="1"/><circle cx="8" cy="10" r="1.3"/><circle cx="12" cy="10" r="1.3"/><circle cx="16" cy="10" r="1.3"/><circle cx="8" cy="14" r="1.3"/><circle cx="12" cy="14" r="1.3"/><circle cx="16" cy="14" r="1.3"/>',
        eshield: '<path d="M6 5c4-1 8-1 12 0v14c-4 1-8 1-12 0zM9 9h6m-6 6h6"/>',
        rotor: '<circle cx="12" cy="12" r="2.5"/><path d="M3 12h18M12 3v18"/>',
        horn: '<path d="M5 19c1-8 6-14 14-14-3 3-5 7-4 12z"/>',
        dwing: '<path d="M3 16L9 6l12 2-4 10-5-3-4 4z"/>',
        talon: '<path d="M6 16l2-7h8l2 7M6 16l-2 4m8-4v4m6-4l2 4"/>',
        tail: '<path d="M4 16c4 0 5-6 9-6s4 4 7 2l-2 4"/>',
        beasthead: '<path d="M4 14l4-7h8l4 5-2 6H6zM9 11h2m4 0h2"/>',
        tentacle: '<path d="M8 20c-2-5 4-8 6-12 1-2-1-4-3-3"/>',
        crest: '<path d="M4 18l3-10 3 6 4-9 3 7 3-4v10z"/>',
        carapace: '<path d="M4 16a8 8 0 0 1 16 0zM6 12h12M8 9h8"/>',
        axe: '<path d="M12 3v18M6 6c3 1 3 5 0 6h12c-3-1-3-5 0-6z"/>',
        pine: '<path d="M12 3l6 7h-3l4 6H5l4-6H6zm0 13v5"/>',
        shroom: '<path d="M4 12a8 7 0 0 1 16 0zM9 12v8h6v-8"/>',
        fire: '<path d="M12 5c3 3 3 7 0 10-3-3-3-7 0-10zM5 19h14"/>',
        well: '<path d="M5 13h14v7H5zM7 13V7l5-4 5 4v6"/>',
        grave: '<path d="M6 20V9a6 6 0 0 1 12 0v11zM4 20h16"/>',
        flask: '<path d="M9 3h6v4l4 8a4 4 0 0 1-3.5 5h-7A4 4 0 0 1 5 15l4-8z"/>',
        chain: '<ellipse cx="12" cy="7" rx="3" ry="4"/><ellipse cx="12" cy="13" rx="3" ry="4"/><ellipse cx="12" cy="17" rx="3" ry="4"/>',
        hydrant: '<path d="M8 8h8v11H8zM6 12h2m8 0h2M7 8a5 4 0 0 1 10 0M6 19h12"/>',
        dumpster: '<path d="M4 9h16l-1 10H5zM3 9l2-4h14l2 4M7 19v2m10-2v2"/>',
        vfin: '<path d="M3 6l9 5 9-5-4 6H7zm3 6h12l-2 7H8z"/>',
        mpack: '<rect x="5" y="7" width="14" height="10" rx="1"/><path d="M7 7V3m10 4V3M7 17l-1 4m11-4l1 4"/>',
        mskirt: '<path d="M4 6h16l2 10-6 2-4-2-4 2-6-2zM12 6v10"/>',
        saber: '<path d="M12 2v12M10 14h4v7h-4zM8 14h8"/>',
        mrifle: '<path d="M3 12h18M7 9h6v3H7zm4 3v5m-5-5l-2 5"/>',
        binder: '<path d="M4 18L10 4l10 2-6 12-5-2zM9 11l6-2"/>',
        funnel: '<polygon points="12,3 17,9 15,20 9,20 7,9"/><path d="M12 7v9"/>',
        mshield: '<path d="M6 4h12l1 10-7 7-7-7zM12 4v17M8 9h8"/>',
        scannon: '<rect x="4" y="8" width="8" height="8" rx="1"/><path d="M12 10h9v4h-9zM7 16v4"/>',
        vernier: '<path d="M6 6h12v5H6zm-1 5l-2 7h6l-1-7m9 0l-1 7h6l-2-7"/>',
        mchest: '<path d="M4 6h16l-2 12H6zm3 3h4v4H7zm6 0h4v4h-4z"/>',
        greave: '<path d="M8 4h8l2 9 2 7H4l2-7zM8 11h8"/>'
    };

    function iconSvg(name, size) {
        const s = size || 16, body = ICONS[name] || ICONS.cube;
        return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    }

    /**
     * Build local high-detail unit geometry for a block id.
     * Returns `{ main: Mesh[], trim: Mesh[], glass: Mesh[], glow: Mesh[] }`.
     */
    const CACHE = new Map();
    /**
     * A mesh whose corners are shared where place and normal agree: a third of the points, a smaller file, and a surface
     * the game can draw with fewer triangles from afar (points of its own at every triangle hold it as it is).
     */
    function shared(mesh) {
        const P = mesh.positions, N = mesh.normals, n = P.length / 3, seen = new Map(), to = new Uint32Array(n), keep = [], T = mesh.uvs && mesh.uvs.length === n * 2 ? mesh.uvs : null;
        for (let i = 0; i < n; i++) {
            const q = i * 3, key = Math.round(P[q] * 1e5) + ',' + Math.round(P[q + 1] * 1e5) + ',' + Math.round(P[q + 2] * 1e5) + ',' + Math.round(N[q] * 200) + ',' + Math.round(N[q + 1] * 200) + ',' + Math.round(N[q + 2] * 200);
            let at = seen.get(key); if (at === undefined) { at = keep.length; seen.set(key, at); keep.push(i); } to[i] = at;
        }
        if (keep.length > n * 0.9) return mesh;
        const positions = new Float32Array(keep.length * 3), normals = new Float32Array(keep.length * 3), uvs = new Float32Array(keep.length * 2), index = [];
        keep.forEach((i, k) => { for (let c = 0; c < 3; c++) { positions[k * 3 + c] = P[i * 3 + c]; normals[k * 3 + c] = N[i * 3 + c]; } if (T) { uvs[k * 2] = T[i * 2]; uvs[k * 2 + 1] = T[i * 2 + 1]; } });
        for (let t = 0; t < mesh.index.length; t += 3) { const a = to[mesh.index[t]], b = to[mesh.index[t + 1]], c = to[mesh.index[t + 2]]; if (a !== b && b !== c && a !== c) index.push(a, b, c); }
        return Object.assign({}, mesh, { positions, normals, uvs, index: Uint32Array.from(index) });
    }

    function buildUnit(id) {
        if (CACHE.has(id)) return CACHE.get(id);
        const out = { main: [], trim: [], glass: [], glow: [] };
        const addM = (slot, m) => { if (m && m.index && m.index.length) (out[slot] || (out[slot] = [])).push(shared(m)); };

        // The high-detail aircraft and armored-vehicle parts are drawn in their own file.
        if (VP && VP.has(id)) { VP.build(id, addM); CACHE.set(id, out); return out; }
        if (Finer && Finer.has(id)) { const spec = BLOCKS.find(b => b.id === id); Finer.build(id, addM, spec && spec.defScale); if (Finer.glow(id)) out.glowColor = Finer.glow(id); CACHE.set(id, out); return out; }
        if (Cars && Cars.has(id)) { Cars.build(id, addM); CACHE.set(id, out); return out; }
        if (City && City.has(id)) { City.build(id, addM); CACHE.set(id, out); return out; }

        // (A design naming a part this version does not know shows a plain block in its place.)
        addM('main', CM.chamferBox([0, 0, 0], [1, 1, 1], 0.07));
        CACHE.set(id, out);
        return out;
    }

    // ── Starter Assembly Templates (15 Rich Mid-Poly Showcases + Blank) ─────
    const TEMPLATES = [
        {
            id: 'cruiser',
            label: 'Galactic Cruiser (GalCiv Style)',
            parts: [
                { name: 'Primary Saucer', block: 'saucer', pos: [0, 1.15, 0.90], rot: [0, 0, 0], scale: [2.75, 0.46, 2.75], material: 'titanium', color: '#b4c8de', trim: '#36475c' },
                { name: 'Upper Saucer Deck', block: 'stepped_hull', pos: [0, 1.44, 0.85], rot: [0, 0, 0], scale: [1.68, 0.28, 1.68], material: 'titanium', color: '#c8d8e8', trim: '#3a4c63' },
                { name: 'Command Bridge', block: 'bridge', pos: [0, 1.70, 0.72], rot: [0, 0, 0], scale: [0.88, 0.38, 1.08], material: 'titanium', color: '#d4e1ee', trim: '#36475c' },
                { name: 'Bridge Sensor Spire', block: 'radar_mast', pos: [0, 1.98, 0.52], rot: [0, 0, 0], scale: [0.36, 0.40, 0.26], material: 'chrome', color: '#b8c8da', motion: 'spin_y', motionSpeed: 1.2 },
                { name: 'Ventral Sensor Dome', block: 'dome', pos: [0, 0.92, 0.90], rot: [180, 0, 0], scale: [0.96, 0.24, 0.96], material: 'titanium', color: '#8ea6bf' },
                { name: 'Saucer Rim Ring', block: 'ion_ring', pos: [0, 1.15, 0.90], rot: [90, 0, 0], scale: [2.62, 2.62, 0.16], material: 'hex', color: '#617c99', trim: '#2e3c4d' },
                { name: 'Saucer Wing Strakes', block: 'chevron', pos: [0, 1.14, 0.14], rot: [0, 0, 0], scale: [2.36, 0.24, 1.24], material: 'hex', color: '#6983a0', trim: '#304054' },
                { name: 'Dorsal Neck', block: 'wedge', pos: [0, 1.02, -0.35], rot: [0, 180, 0], scale: [0.68, 0.48, 1.02], material: 'titanium', color: '#94abc4', trim: '#36475c' },
                { name: 'Torpedo Pod', block: 'missile_pod', pos: [0, 1.32, -0.05], rot: [0, 0, 0], scale: [0.56, 0.26, 0.62], material: 'industrial', color: '#53687e' },
                { name: 'Engineering Hull', block: 'fuselage', pos: [0, 0.78, -1.05], rot: [0, 0, 0], scale: [1.14, 0.70, 2.55], material: 'hex', color: '#7f98b3', trim: '#324254' },
                { name: 'Deflector Dish', block: 'plasma_pad', pos: [0, 0.76, 0.18], rot: [90, 0, 0], scale: [0.54, 0.20, 0.54], material: 'glow', color: '#46f0ff', emissive: 1.8 },
                { name: 'Deflector Collar', block: 'ring', pos: [0, 0.76, 0.12], rot: [90, 0, 0], scale: [0.66, 0.22, 0.66], material: 'industrial', color: '#4c5f75' },
                { name: 'Lower Cargo Spine', block: 'cargo_bay', pos: [0, 0.46, -1.10], rot: [0, 0, 0], scale: [0.72, 0.34, 1.68], material: 'industrial', color: '#60748a' },
                { name: 'Shuttle Bay Hatch', block: 'oct_ring', pos: [0, 0.80, -2.26], rot: [0, 0, 0], scale: [0.64, 0.46, 0.28], material: 'industrial', color: '#4a5d72' },
                { name: 'Nacelle Pylons', block: 'pylon', pos: [0.98, 1.04, -1.15], rot: [0, 0, 24], scale: [1.28, 0.22, 0.82], mirrorX: true, material: 'industrial', color: '#5f768f' },
                { name: 'Pylon Radiator Vents', block: 'vent', pos: [0.96, 1.14, -1.15], rot: [-66, 0, 24], scale: [0.78, 0.38, 0.12], mirrorX: true, material: 'industrial', color: '#475769' },
                { name: 'Warp Nacelles', block: 'warp_nacelle', pos: [1.62, 1.38, -1.35], rot: [0, 0, 0], scale: [0.50, 0.50, 2.70], mirrorX: true, material: 'titanium', color: '#a8bdd4', trim: '#334459' },
                { name: 'Bussard Ramscoops', block: 'dome', pos: [1.62, 1.38, -0.02], rot: [90, 0, 0], scale: [0.42, 0.34, 0.42], mirrorX: true, material: 'glow', color: '#ff6438', emissive: 1.7 },
                { name: 'Nacelle Plasma Coils', block: 'light_bar', pos: [1.62, 1.38, -1.35], rot: [0, 0, 0], scale: [0.52, 0.12, 1.78], mirrorX: true, material: 'glow', color: '#4beeff', emissive: 1.5 },
                { name: 'Nacelle Stabilizer Fins', block: 'fin', pos: [1.74, 1.56, -2.28], rot: [0, 0, -24], scale: [0.12, 0.58, 0.80], mirrorX: true, material: 'titanium', color: '#758fa8' },
                { name: 'Nacelle Vernier Pods', block: 'vernier_thruster', pos: [1.62, 1.38, -2.62], rot: [0, 0, 0], scale: [0.36, 0.36, 0.42], mirrorX: true, material: 'industrial', color: '#4c5c70' },
                { name: 'Ion Halo Drive', block: 'ion_ring', pos: [0, 0.78, -2.36], rot: [0, 0, 0], scale: [0.90, 0.90, 0.34], material: 'titanium', color: '#627c96', trim: '#2e3c4d', motion: 'spin_z', motionSpeed: 0.8 },
                { name: 'Impulse Thrusters', block: 'quad_thruster', pos: [0, 1.18, -0.58], rot: [0, 0, 0], scale: [0.62, 0.28, 0.46], material: 'industrial', color: '#4e5f73' },
                { name: 'Defense Turrets', block: 'turret', pos: [0.80, 1.38, 0.82], rot: [0, 0, 0], scale: [0.30, 0.20, 0.50], mirrorX: true, material: 'industrial', color: '#5b6e82', motion: 'sway', motionSpeed: 0.7 },
                { name: 'Forward Phaser Turret', block: 'turret', pos: [0, 1.38, 1.84], rot: [0, 0, 0], scale: [0.28, 0.18, 0.48], material: 'industrial', color: '#5b6e82', motion: 'sway', motionSpeed: 0.9 },
                { name: 'Navigation Beacons', block: 'lamp', pos: [1.26, 1.16, 1.04], rot: [0, 0, 0], scale: [0.16, 0.12, 0.16], mirrorX: true, material: 'glow', color: '#66f4ff', emissive: 1.6 }
            ]
        },
        {
            id: 'rover',
            label: 'Cyber Rover (Starter)',
            parts: [
                { name: 'Main Armored Hull', block: 'stepped_hull', pos: [0, 0.78, 0], rot: [0, 0, 0], scale: [1.56, 0.64, 2.92], material: 'titanium', color: '#617e9c', trim: '#2e3b4a' },
                { name: 'Lower Skid Chassis', block: 'box', pos: [0, 0.48, 0], rot: [0, 0, 0], scale: [1.28, 0.26, 2.62], material: 'industrial', color: '#425060' },
                { name: 'Sloped Armored Nose', block: 'nose_cowl', pos: [0, 0.76, 1.76], rot: [0, 0, 0], scale: [1.46, 0.56, 0.96], material: 'titanium', color: '#6b8aa8', trim: '#2e3b4a' },
                { name: 'Hood Cooling Vents', block: 'vent', pos: [0, 1.04, 1.56], rot: [-78, 0, 0], scale: [0.84, 0.42, 0.10], material: 'industrial', color: '#455464' },
                { name: 'Cockpit Canopy', block: 'cockpit', pos: [0, 1.22, 0.48], rot: [0, 0, 0], scale: [1.22, 0.52, 1.42], material: 'glass', color: '#45c0f5', opacity: 0.55 },
                { name: 'Front Wheels', block: 'wheel', pos: [0.96, 0.44, 1.06], rot: [0, 0, 0], scale: [0.42, 0.88, 0.88], mirrorX: true, material: 'rubber', color: '#2b3036', motion: 'spin_x', motionSpeed: 1.5 },
                { name: 'Mid Wheels', block: 'wheel', pos: [0.96, 0.44, 0], rot: [0, 0, 0], scale: [0.42, 0.88, 0.88], mirrorX: true, material: 'rubber', color: '#2b3036', motion: 'spin_x', motionSpeed: 1.5 },
                { name: 'Rear Wheels', block: 'wheel', pos: [0.96, 0.44, -1.06], rot: [0, 0, 0], scale: [0.42, 0.88, 0.88], mirrorX: true, material: 'rubber', color: '#2b3036', motion: 'spin_x', motionSpeed: 1.5 },
                { name: 'Front Struts', block: 'strut', pos: [0.74, 0.56, 1.06], rot: [0, 0, -24], scale: [0.16, 0.48, 0.16], mirrorX: true, material: 'chrome', color: '#c4d0dc' },
                { name: 'Mid Struts', block: 'strut', pos: [0.74, 0.56, 0], rot: [0, 0, -24], scale: [0.16, 0.48, 0.16], mirrorX: true, material: 'chrome', color: '#c4d0dc' },
                { name: 'Rear Struts', block: 'strut', pos: [0.74, 0.56, -1.06], rot: [0, 0, -24], scale: [0.16, 0.48, 0.16], mirrorX: true, material: 'chrome', color: '#c4d0dc' },
                { name: 'Wheel Arch Fenders', block: 'armor', pos: [0.85, 0.90, 0], rot: [0, 90, 0], scale: [2.62, 0.24, 0.24], mirrorX: true, material: 'hex', color: '#4f6882' },
                { name: 'Side Boarding Steps', block: 'l_bracket', pos: [0.78, 0.42, 0.54], rot: [0, 90, 0], scale: [0.44, 0.18, 0.24], mirrorX: true, material: 'industrial', color: '#465463' },
                { name: 'Heavy Winch Bullbar', block: 'bumper', pos: [0, 0.54, 2.14], rot: [0, 0, 0], scale: [1.58, 0.36, 0.40], material: 'industrial', color: '#3f4954' },
                { name: 'Headlight Pods', block: 'lamp', pos: [0.50, 0.76, 2.16], rot: [0, 0, 0], scale: [0.30, 0.16, 0.18], mirrorX: true, material: 'glow', color: '#9cf8ff', emissive: 1.7 },
                { name: 'Roof Lightbar', block: 'light_bar', pos: [0, 1.44, 0.72], rot: [0, 90, 0], scale: [0.14, 0.11, 0.88], material: 'glow', color: '#ffe58f', emissive: 1.6 },
                { name: 'Roof Roll Truss', block: 'truss', pos: [0.58, 1.20, -0.56], rot: [0, 0, 0], scale: [0.16, 0.16, 1.34], mirrorX: true, material: 'industrial', color: '#4d5b6b' },
                { name: 'Turret Mount Ring', block: 'ring', pos: [0, 1.14, -0.68], rot: [0, 0, 0], scale: [0.80, 0.22, 0.80], material: 'industrial', color: '#4b5a69', motion: 'sway', motionSpeed: 0.7 },
                { name: 'Roof Defense Turret', block: 'turret', pos: [0, 1.34, -0.55], rot: [0, 0, 0], scale: [0.64, 0.38, 1.05], material: 'titanium', color: '#61778f', parentId: 'p18' },
                { name: 'Turret Missile Rack', block: 'missile_pod', pos: [0.42, 1.44, -0.68], rot: [0, 0, 0], scale: [0.28, 0.24, 0.38], material: 'hex', color: '#586c5c', parentId: 'p18' },
                { name: 'Comms Dish', block: 'antenna', pos: [-0.48, 1.42, -1.16], rot: [0, 0, 0], scale: [0.42, 0.56, 0.42], material: 'titanium', color: '#a8b8c8', motion: 'spin_y', motionSpeed: 1.2 },
                { name: 'Side Cargo Pods', block: 'crate', pos: [0.76, 0.98, -0.78], rot: [0, 0, 0], scale: [0.34, 0.38, 0.78], mirrorX: true, material: 'industrial', color: '#6a7d6c' },
                { name: 'Rear Aero Spoiler', block: 'spoiler_wing', pos: [0, 1.26, -1.36], rot: [0, 0, 0], scale: [1.38, 0.44, 0.42], material: 'hex', color: '#4a627a' },
                { name: 'Rear Boost Thrusters', block: 'thruster', pos: [0.44, 0.78, -1.60], rot: [0, 0, 0], scale: [0.40, 0.40, 0.56], mirrorX: true, material: 'titanium', color: '#536273' },
                { name: 'Rear Brake Lights', block: 'lamp', pos: [0.62, 0.86, -1.48], rot: [0, 180, 0], scale: [0.22, 0.12, 0.12], mirrorX: true, material: 'glow', color: '#ff3d4a', emissive: 1.7 },
                { name: 'Exhaust Stacks', block: 'exhaust', pos: [0.64, 1.14, -1.34], rot: [0, 0, 0], scale: [0.16, 0.58, 0.28], mirrorX: true, material: 'industrial', color: '#5d6570' }
            ]
        },
        {
            id: 'starfighter',
            label: 'Scythe Starfighter',
            parts: [
                { name: 'Fuselage Core', block: 'fuselage', pos: [0, 0.88, 0], rot: [0, 0, 0], scale: [1.10, 0.70, 3.20], material: 'titanium', color: '#ccd9e8', trim: '#354559' },
                { name: 'Twin-Claw Prow', block: 'claw_hull', pos: [0, 0.82, 1.54], rot: [0, 0, 0], scale: [1.10, 0.38, 1.54], material: 'hex', color: '#567ea8' },
                { name: 'Forward Nose Cone', block: 'cone', pos: [0, 0.84, 2.00], rot: [90, 0, 0], scale: [0.40, 0.80, 0.40], material: 'chrome', color: '#b8c8da' },
                { name: 'Forward Canard Fins', block: 'delta_wing', pos: [0.62, 0.84, 1.22], rot: [0, 0, 8], scale: [0.56, 0.10, 0.58], mirrorX: true, material: 'titanium', color: '#9ab4cf' },
                { name: 'Armored Air Intakes', block: 'intake', pos: [0.62, 0.84, 0.52], rot: [0, 0, 0], scale: [0.44, 0.48, 1.00], mirrorX: true, material: 'hex', color: '#4d6f94' },
                { name: 'Glass Canopy', block: 'cockpit', pos: [0, 1.22, 0.45], rot: [0, 0, 0], scale: [0.72, 0.42, 1.46], material: 'glass', color: '#40c2f7', opacity: 0.54 },
                { name: 'Dorsal Spine Fairing', block: 'wedge', pos: [0, 1.20, -0.72], rot: [0, 180, 0], scale: [0.56, 0.36, 1.28], material: 'titanium', color: '#a8bdd4' },
                { name: 'Dorsal Sensor Pod', block: 'radar_mast', pos: [0, 1.38, -0.34], rot: [0, 0, 0], scale: [0.22, 0.28, 0.24], material: 'chrome', color: '#b8c8da' },
                { name: 'Inner Delta Roots', block: 'delta_wing', pos: [0.96, 0.82, -0.10], rot: [0, 0, 0], scale: [1.20, 0.18, 1.62], mirrorX: true, material: 'titanium', color: '#8ea8c2' },
                { name: 'Scythe Outer Wings', block: 'scythe_wing', pos: [1.74, 0.76, -0.26], rot: [0, 0, -7], scale: [1.98, 0.15, 1.66], mirrorX: true, material: 'hex', color: '#527aa6' },
                { name: 'Wingtip Blades', block: 'crescent_wing', pos: [2.22, 0.68, -0.34], rot: [0, 0, -14], scale: [0.84, 0.13, 0.98], mirrorX: true, material: 'chrome', color: '#c4d4e6' },
                { name: 'Wing Energy Strips', block: 'light_bar', pos: [1.46, 0.81, -0.22], rot: [0, 20, -6], scale: [0.11, 0.07, 1.08], mirrorX: true, material: 'glow', color: '#4beeff', emissive: 1.7 },
                { name: 'Twin Tail Fins', block: 'fin', pos: [0.64, 1.38, -1.16], rot: [0, 0, -16], scale: [0.14, 0.98, 1.04], mirrorX: true, material: 'titanium', color: '#5a80ab' },
                { name: 'Ventral Stabilizers', block: 'fin', pos: [0.54, 0.50, -1.14], rot: [0, 0, 156], scale: [0.11, 0.48, 0.80], mirrorX: true, material: 'industrial', color: '#4d6075' },
                { name: 'Wing Railguns', block: 'railgun', pos: [1.22, 0.66, 0.46], rot: [0, 0, 0], scale: [0.25, 0.25, 1.68], mirrorX: true, material: 'industrial', color: '#586778', motion: 'recoil', motionSpeed: 1.2, motionAmp: 0.7 },
                { name: 'Underwing Missile Pods', block: 'missile_pod', pos: [1.66, 0.62, 0.02], rot: [0, 0, 0], scale: [0.34, 0.28, 0.62], mirrorX: true, material: 'hex', color: '#5d7185' },
                { name: 'Ventral Gatling Cannon', block: 'rotary_cannon', pos: [0, 0.56, 1.26], rot: [0, 0, 0], scale: [0.24, 0.24, 1.05], material: 'industrial', color: '#4e5c6b', motion: 'spin_z', motionSpeed: 3.5 },
                { name: 'Quad Thrusters', block: 'quad_thruster', pos: [0, 0.86, -1.72], rot: [0, 0, 0], scale: [1.00, 0.68, 0.76], material: 'industrial', color: '#4e5c6b' },
                { name: 'Side Vernier Thrusters', block: 'vernier_thruster', pos: [0.76, 0.82, -1.50], rot: [0, 0, 0], scale: [0.36, 0.34, 0.64], mirrorX: true, material: 'industrial', color: '#536478' },
                { name: 'Afterburner Halos', block: 'ion_ring', pos: [0.34, 0.86, -2.06], rot: [0, 0, 0], scale: [0.42, 0.42, 0.18], mirrorX: true, material: 'glow', color: '#46e8ff', emissive: 1.8, motion: 'spin_z', motionSpeed: 2.0 },
                { name: 'Engine Cooling Vents', block: 'vent', pos: [0.52, 1.06, -0.96], rot: [-35, 90, 0], scale: [0.50, 0.26, 0.14], mirrorX: true, material: 'industrial', color: '#4e5b69' },
                { name: 'Target Sensor Pod', block: 'lamp', pos: [0, 0.60, 0.74], rot: [0, 0, 0], scale: [0.24, 0.16, 0.34], material: 'glow', color: '#5ef0ff', emissive: 1.6 }
            ]
        },
        {
            id: 'tank',
            label: 'Heavy Hover/Track Tank',
            parts: [
                { name: 'Lower Armored Hull', block: 'stepped_hull', pos: [0, 0.56, 0], rot: [0, 0, 0], scale: [1.94, 0.62, 3.00], material: 'hex', color: '#62755b', trim: '#2e382c' },
                { name: 'Armored Tracks', block: 'track', pos: [1.15, 0.40, 0], rot: [0, 0, 0], scale: [0.56, 0.80, 2.96], mirrorX: true, material: 'rubber', color: '#2b3034' },
                { name: 'Track Side Skirts', block: 'armor', pos: [1.36, 0.66, 0], rot: [0, 90, 0], scale: [2.80, 0.36, 0.16], mirrorX: true, material: 'hex', color: '#586b52' },
                { name: 'Turret Dome', block: 'octa_pod', pos: [0, 1.10, -0.10], rot: [0, 0, 0], scale: [1.46, 0.58, 1.62], material: 'titanium', color: '#6e8068', trim: '#323d30', motion: 'sway', motionSpeed: 0.6 },
                { name: 'Heavy Railgun', block: 'railgun', pos: [0, 1.12, 1.18], rot: [0, 0, 0], scale: [0.54, 0.38, 2.28], material: 'industrial', color: '#4f5951', parentId: 'p4', motion: 'recoil', motionSpeed: 1.0, motionAmp: 1.0 },
                { name: 'Glacis Slope Plate', block: 'wedge', pos: [0, 0.60, 1.76], rot: [0, 0, 0], scale: [1.86, 0.54, 0.80], material: 'hex', color: '#62755b' },
                { name: 'Glacis Reactive Tiles', block: 'armor', pos: [0, 0.72, 1.78], rot: [-56, 0, 0], scale: [1.46, 0.54, 0.14], material: 'hex', color: '#566950' },
                { name: 'Sensor Mast', block: 'radar_mast', pos: [-0.46, 1.62, -0.58], rot: [0, 25, 0], scale: [0.50, 0.68, 0.36], material: 'titanium', color: '#9aa8b5', parentId: 'p4', motion: 'spin_y', motionSpeed: 1.5 },
                { name: 'Muzzle Brake Collar', block: 'ring', pos: [0, 1.12, 2.12], rot: [90, 0, 0], scale: [0.38, 0.24, 0.38], material: 'chrome', color: '#9ea8ad', parentId: 'p5' },
                { name: 'Turret Mantle Armor', block: 'nose_cowl', pos: [0, 1.12, 0.60], rot: [0, 0, 0], scale: [0.90, 0.48, 0.66], material: 'hex', color: '#5f7059', parentId: 'p4' },
                { name: 'Turret Cheek Plates', block: 'armor', pos: [0.76, 1.12, -0.02], rot: [0, 82, 0], scale: [1.14, 0.44, 0.18], mirrorX: true, material: 'hex', color: '#576951', parentId: 'p4' },
                { name: 'Turret Smoke Launchers', block: 'missile_pod', pos: [0.84, 1.20, 0.22], rot: [-14, 24, 0], scale: [0.32, 0.26, 0.36], mirrorX: true, material: 'industrial', color: '#4a5649', parentId: 'p4' },
                { name: 'Commander Cupola', block: 'dome', pos: [0.34, 1.40, -0.32], rot: [0, 0, 0], scale: [0.54, 0.26, 0.54], material: 'titanium', color: '#788a72', parentId: 'p4' },
                { name: 'Coaxial Rotary Gun', block: 'rotary_cannon', pos: [0.40, 1.52, -0.08], rot: [0, 0, 0], scale: [0.22, 0.22, 0.72], material: 'industrial', color: '#47504a', parentId: 'p4', motion: 'spin_z', motionSpeed: 2.8 },
                { name: 'Turret Bustle Rack', block: 'crate', pos: [0, 1.14, -1.04], rot: [0, 0, 0], scale: [1.10, 0.40, 0.48], material: 'industrial', color: '#5f6b59', parentId: 'p4' },
                { name: 'Turret Ring Collar', block: 'ring', pos: [0, 0.86, -0.10], rot: [0, 0, 0], scale: [1.50, 0.16, 1.50], material: 'industrial', color: '#444d47' },
                { name: 'Front Dozer Bumper', block: 'bumper', pos: [0, 0.40, 2.14], rot: [0, 0, 0], scale: [1.94, 0.34, 0.36], material: 'industrial', color: '#424a50' },
                { name: 'Front Headlights', block: 'lamp', pos: [0.66, 0.72, 2.02], rot: [0, 0, 0], scale: [0.24, 0.14, 0.18], mirrorX: true, material: 'glow', color: '#ffe89c', emissive: 1.7 },
                { name: 'Engine Deck Vents', block: 'vent', pos: [0, 0.86, -1.16], rot: [-90, 0, 0], scale: [1.30, 0.70, 0.16], material: 'industrial', color: '#434c52' },
                { name: 'Rear Exhaust Stacks', block: 'exhaust', pos: [0.78, 0.84, -1.48], rot: [0, 0, 0], scale: [0.22, 0.64, 0.34], mirrorX: true, material: 'industrial', color: '#565e63' },
                { name: 'Rear Fuel Drums', block: 'barrel', pos: [0.46, 0.68, -1.64], rot: [0, 0, 90], scale: [0.34, 0.68, 0.34], mirrorX: true, material: 'industrial', color: '#616e5a' },
                { name: 'Rear Tow Bumper', block: 'bumper', pos: [0, 0.44, -1.58], rot: [0, 180, 0], scale: [1.74, 0.28, 0.28], material: 'industrial', color: '#40484d' }
            ]
        },
        {
            id: 'terminal',
            label: 'Cyber Command Console',
            parts: [
                { name: 'Command Floor Deck', block: 'stepped_hull', pos: [0, 0.08, 0.34], rot: [0, 0, 0], scale: [3.65, 0.16, 2.55], material: 'industrial', color: '#495666', trim: '#2a3340' },
                { name: 'Base Pedestal', block: 'stepped_hull', pos: [0, 0.42, 0], rot: [0, 0, 0], scale: [2.20, 0.68, 1.08], material: 'titanium', color: '#5b6d80', trim: '#303b48' },
                { name: 'Main Work Desk', block: 'desk', pos: [0, 0.78, 0.14], rot: [0, 0, 0], scale: [2.10, 0.52, 0.84], material: 'titanium', color: '#536578' },
                { name: 'Center Control Deck', block: 'panel', pos: [0, 1.10, 0.24], rot: [-32, 0, 0], scale: [1.12, 0.56, 0.28], material: 'titanium', color: '#4c5e70' },
                { name: 'Side Control Panels', block: 'panel', pos: [0.84, 1.10, 0.16], rot: [-28, -22, 0], scale: [0.60, 0.48, 0.24], mirrorX: true, material: 'titanium', color: '#55687d' },
                { name: 'Main Holo Display', block: 'screen', pos: [0, 1.76, -0.24], rot: [0, 0, 0], scale: [1.66, 0.90, 0.14], material: 'screen', color: '#38f0ff', emissive: 1.5 },
                { name: 'Wing Telemetry Screens', block: 'screen', pos: [1.14, 1.70, -0.06], rot: [0, -24, 0], scale: [0.78, 0.68, 0.12], mirrorX: true, material: 'screen', color: '#5ef29e', emissive: 1.35 },
                { name: 'Frame Side Pillars', block: 'pillar', pos: [1.06, 1.24, -0.24], rot: [0, 0, 0], scale: [0.26, 2.36, 0.36], mirrorX: true, material: 'industrial', color: '#4c5b6e' },
                { name: 'Overhead Gantry Truss', block: 'truss', pos: [0, 2.38, -0.18], rot: [0, 90, 0], scale: [0.24, 0.24, 2.40], material: 'industrial', color: '#586a7d' },
                { name: 'Overhead Task Light', block: 'light_bar', pos: [0, 2.26, -0.12], rot: [0, 90, 0], scale: [0.14, 0.10, 1.60], material: 'glow', color: '#7cf4ff', emissive: 1.7 },
                { name: 'Ceiling Radar Scanner', block: 'radar_mast', pos: [0, 2.66, -0.18], rot: [0, 0, 0], scale: [0.42, 0.42, 0.34], material: 'chrome', color: '#b4c2d0', motion: 'spin_y', motionSpeed: 1.4 },
                { name: 'Rear Reactor Core', block: 'core', pos: [0, 0.80, -0.58], rot: [0, 0, 0], scale: [0.48, 0.94, 0.48], material: 'glow', color: '#38f0ff', emissive: 1.8, motion: 'spin_y', motionSpeed: 1.0 },
                { name: 'Core Containment Ring', block: 'ring', pos: [0, 0.80, -0.58], rot: [0, 0, 0], scale: [0.66, 0.24, 0.66], material: 'titanium', color: '#667a8f' },
                { name: 'Coolant Conduits', block: 'pipe', pos: [0.56, 0.90, -0.46], rot: [90, 0, 0], scale: [0.16, 0.16, 0.80], mirrorX: true, material: 'industrial', color: '#6b92b0' },
                { name: 'Conduit Elbows', block: 'elbow_pipe', pos: [0.56, 1.30, -0.34], rot: [0, -90, 180], scale: [0.30, 0.30, 0.16], mirrorX: true, material: 'industrial', color: '#6b92b0' },
                { name: 'Cooling Radiator Vents', block: 'vent', pos: [0.66, 0.48, -0.50], rot: [0, 180, 0], scale: [0.52, 0.48, 0.18], mirrorX: true, material: 'industrial', color: '#506073' },
                { name: 'Side Server Cabinets', block: 'cabinet', pos: [1.38, 0.96, -0.22], rot: [0, 0, 0], scale: [0.50, 1.74, 0.58], mirrorX: true, material: 'industrial', color: '#56697d' },
                { name: 'Side Stasis Data Pod', block: 'cryo_pod', pos: [-1.46, 0.98, 0.44], rot: [0, 26, 0], scale: [0.58, 1.66, 0.58], material: 'titanium', color: '#68829c' },
                { name: 'Aux HVAC Chiller', block: 'ac_unit', pos: [1.46, 0.48, 0.44], rot: [0, -24, 0], scale: [0.66, 0.64, 0.56], material: 'industrial', color: '#5b6c7e' },
                { name: 'Floor Cable Crate', block: 'crate', pos: [1.46, 0.96, 0.44], rot: [0, -24, 0], scale: [0.46, 0.38, 0.42], material: 'industrial', color: '#677c70' },
                { name: 'Operator Chair', block: 'chair', pos: [0, 0.66, 1.06], rot: [0, 180, 0], scale: [0.68, 1.08, 0.68], material: 'smooth', color: '#425366' },
                { name: 'Tech Stool', block: 'stool', pos: [-0.88, 0.52, 1.00], rot: [0, 0, 0], scale: [0.44, 0.72, 0.44], material: 'industrial', color: '#5a6b7d' }
            ]
        },
        {
            id: 'battle_bot',
            label: 'Combat Battle Bot',
            parts: [
                { name: 'Armored Torso', block: 'mech_torso', pos: [0, 0.84, 0], rot: [0, 0, 0], scale: [1.48, 0.86, 1.42], material: 'hex', color: '#5a7087', trim: '#2c3745' },
                { name: 'Lower Drive Frame', block: 'stepped_hull', pos: [0, 0.46, 0], rot: [0, 0, 0], scale: [1.50, 0.36, 1.76], material: 'industrial', color: '#455160' },
                { name: 'Rear Drive Wheels', block: 'wheel', pos: [0.92, 0.44, -0.45], rot: [0, 0, 0], scale: [0.38, 0.88, 0.88], mirrorX: true, material: 'rubber', color: '#2b3036', motion: 'spin_x', motionSpeed: 1.5 },
                { name: 'Front Caster Wheels', block: 'wheel', pos: [0.85, 0.34, 0.56], rot: [0, 0, 0], scale: [0.32, 0.68, 0.68], mirrorX: true, material: 'rubber', color: '#2b3036', motion: 'spin_x', motionSpeed: 1.8 },
                { name: 'Left Claw Mount', block: 'ball_joint', pos: [-0.84, 1.02, 0.34], rot: [0, 0, 0], scale: [0.40, 0.40, 0.40], material: 'chrome', color: '#b5c3d1' },
                { name: 'Upper Pincer Jaw', block: 'pincer_jaw', pos: [-0.92, 1.02, 0.68], rot: [0, 14, 0], scale: [0.44, 0.24, 1.04], material: 'industrial', color: '#b03c3c', parentId: 'p5', motion: 'sway', motionSpeed: 1.6, motionAmp: 0.42 },
                { name: 'Lower Pincer Jaw', block: 'pincer_jaw', pos: [-0.76, 1.02, 0.68], rot: [0, -14, 180], scale: [0.44, 0.24, 1.04], material: 'industrial', color: '#b03c3c', parentId: 'p5', motion: 'sway', motionSpeed: -1.6, motionAmp: 0.42 },
                { name: 'Saw Arm', block: 'mech_arm', pos: [0.86, 1.06, 0.54], rot: [0, 0, 0], scale: [0.36, 0.56, 1.10], material: 'industrial', color: '#6b7c8f' },
                { name: 'Combat Buzzsaw', block: 'saw_blade', pos: [0.86, 1.06, 1.20], rot: [0, 0, 0], scale: [1.04, 0.14, 1.04], material: 'chrome', color: '#d8e3ee', parentId: 'p8', motion: 'spin_y', motionSpeed: 3.2 },
                { name: 'Shoulder Pauldrons', block: 'pauldron', pos: [0.82, 1.26, 0.02], rot: [0, 0, 0], scale: [0.60, 0.54, 0.68], mirrorX: true, material: 'hex', color: '#5d7794' },
                { name: 'Shoulder Rocket Pod', block: 'missile_pod', pos: [-0.72, 1.44, -0.06], rot: [0, 0, 0], scale: [0.40, 0.30, 0.44], material: 'hex', color: '#596b59' },
                { name: 'Shoulder Gatling', block: 'rotary_cannon', pos: [0.68, 1.52, 0.08], rot: [0, 0, 0], scale: [0.24, 0.24, 0.86], material: 'industrial', color: '#4d5b6b', motion: 'spin_z', motionSpeed: 3.0 },
                { name: 'Front Wedge Flipper', block: 'bot_flipper', pos: [0, 0.34, 1.08], rot: [0, 0, 0], scale: [1.46, 0.46, 1.00], material: 'industrial', color: '#dba032', uvScale: 2.0, motion: 'tilt', motionSpeed: 0.9, motionAmp: 0.5 },
                { name: 'Sensor Head', block: 'mech_head', pos: [0, 1.46, 0.08], rot: [0, 0, 0], scale: [0.68, 0.54, 0.70], material: 'titanium', color: '#8297ad', motion: 'sway', motionSpeed: 0.7 },
                { name: 'Comms Mast', block: 'radar_mast', pos: [0, 1.80, -0.22], rot: [0, 0, 0], scale: [0.30, 0.36, 0.24], material: 'chrome', color: '#b4c2d0', motion: 'spin_y', motionSpeed: 1.5 },
                { name: 'Claw Wrist Collar', block: 'forearm_gauntlet', pos: [-0.84, 1.02, 0.46], rot: [0, 0, 0], scale: [0.34, 0.32, 0.48], material: 'titanium', color: '#687b8f', parentId: 'p5' },
                { name: 'Side Armor Plates', block: 'armor', pos: [0.80, 0.76, -0.05], rot: [0, 90, 0], scale: [1.14, 0.44, 0.16], mirrorX: true, material: 'hex', color: '#5c728a' },
                { name: 'Dorsal Gear Drive', block: 'gear_cog', pos: [0, 1.22, -0.56], rot: [90, 0, 0], scale: [0.58, 0.16, 0.58], material: 'industrial', color: '#9aa6b5', motion: 'spin_z', motionSpeed: 1.8 },
                { name: 'Rear Exhaust Stacks', block: 'exhaust', pos: [0.50, 1.20, -0.68], rot: [0, 0, 0], scale: [0.18, 0.60, 0.30], mirrorX: true, material: 'industrial', color: '#59616b' },
                { name: 'Rear Thruster Boost', block: 'thruster', pos: [0, 0.66, -0.92], rot: [0, 0, 0], scale: [0.50, 0.50, 0.50], material: 'industrial', color: '#505c6b' },
                { name: 'Heavy Rear Bumper', block: 'bumper', pos: [0, 0.40, -0.94], rot: [0, 180, 0], scale: [1.44, 0.28, 0.28], material: 'industrial', color: '#424b56' }
            ]
        },
        {
            id: 'assault_mech',
            label: 'Bipedal Assault Mech',
            parts: [
                { name: 'Pelvis Core', block: 'mech_skirt', pos: [0, 1.84, 0], rot: [0, 0, 0], scale: [1.34, 0.66, 0.96], material: 'industrial', color: '#526375', trim: '#2b3440' },
                { name: 'Hip Ball Joints', block: 'ball_joint', pos: [0.58, 1.70, 0], rot: [0, 0, 90], scale: [0.40, 0.40, 0.40], mirrorX: true, material: 'chrome', color: '#b4c2d0', motion: 'stride', motionSpeed: 1.0, motionAmp: 0.85 },
                { name: 'Upper Thighs', block: 'upper_limb', pos: [0.62, 1.26, 0.06], rot: [-10, 0, 0], scale: [0.48, 0.92, 0.50], mirrorX: true, material: 'titanium', color: '#7289a1', parentId: 'p2' },
                { name: 'Knee Ball Joints', block: 'ball_joint', pos: [0.64, 0.84, 0.12], rot: [0, 0, 90], scale: [0.38, 0.38, 0.38], mirrorX: true, material: 'chrome', color: '#b4c2d0', parentId: 'p2' },
                { name: 'Flared Lower Shins', block: 'mech_shin_greave', pos: [0.64, 0.52, 0.06], rot: [6, 0, 0], scale: [0.56, 0.86, 0.64], mirrorX: true, material: 'hex', color: '#5c7692', parentId: 'p2' },
                { name: 'Waist Pivot Ring', block: 'ring', pos: [0, 2.20, 0], rot: [0, 0, 0], scale: [0.88, 0.24, 0.82], material: 'industrial', color: '#4b5a6b', motion: 'sway', motionSpeed: 0.45, motionAmp: 0.35 },
                { name: 'Armored Chest Torso', block: 'mech_torso', pos: [0, 2.84, 0.02], rot: [0, 0, 0], scale: [1.56, 1.22, 1.10], material: 'hex', color: '#607d9c', trim: '#2e3c4d', parentId: 'p6' },
                { name: 'Visor Head', block: 'mech_head', pos: [0, 3.60, 0.08], rot: [0, 0, 0], scale: [0.68, 0.54, 0.70], material: 'titanium', color: '#8ca3ba', parentId: 'p6', motion: 'sway', motionSpeed: 0.8, motionAmp: 0.45 },
                { name: 'Shoulder Pauldrons', block: 'pauldron', pos: [1.04, 3.24, 0.02], rot: [0, 0, -14], scale: [0.80, 0.70, 0.86], mirrorX: true, material: 'hex', color: '#567494', parentId: 'p6' },
                { name: 'Shoulder Ball Joints', block: 'ball_joint', pos: [0.94, 2.96, 0.02], rot: [0, 0, 90], scale: [0.40, 0.40, 0.40], mirrorX: true, material: 'chrome', color: '#b4c2d0', parentId: 'p6', motion: 'stride_opp', motionSpeed: 1.0, motionAmp: 0.45 },
                { name: 'Upper Arms', block: 'upper_limb', pos: [1.06, 2.50, 0.04], rot: [8, 0, 10], scale: [0.40, 0.90, 0.40], mirrorX: true, material: 'titanium', color: '#758da6', parentId: 'p10' },
                { name: 'Elbow Ball Joints', block: 'ball_joint', pos: [1.12, 2.06, 0.12], rot: [0, 0, 0], scale: [0.36, 0.36, 0.36], mirrorX: true, material: 'chrome', color: '#b4c2d0', parentId: 'p10' },
                { name: 'Left Claw Gauntlet', block: 'forearm_gauntlet', pos: [-1.12, 2.06, 0.56], rot: [0, 0, 0], scale: [0.44, 0.44, 0.96], material: 'hex', color: '#5c7794', parentId: 'p10' },
                { name: 'Left Triple Claw Hand', block: 'claw_gripper', pos: [-1.12, 2.06, 1.22], rot: [0, 0, 0], scale: [0.60, 0.60, 0.80], material: 'titanium', color: '#7e93a8', parentId: 'p13', motion: 'spin_z', motionSpeed: 1.4 },
                { name: 'Left Energy Shield', block: 'shield_emitter', pos: [-1.42, 2.08, 0.56], rot: [0, -86, 0], scale: [1.05, 1.25, 0.28], material: 'glass', color: '#46f0ff', parentId: 'p13' },
                { name: 'Right Weapon Gauntlet', block: 'forearm_gauntlet', pos: [1.12, 2.06, 0.56], rot: [0, 0, 0], scale: [0.44, 0.44, 0.96], material: 'hex', color: '#5c7794', parentId: 'p10' },
                { name: 'Right Gatling Cannon', block: 'rotary_cannon', pos: [1.12, 2.06, 1.48], rot: [0, 0, 0], scale: [0.44, 0.44, 1.72], material: 'industrial', color: '#4f5d6e', parentId: 'p16', motion: 'spin_z', motionSpeed: 3.4 },
                { name: 'Heavy Walker Feet', block: 'mech_foot', pos: [0.64, 0.18, 0.08], rot: [0, 0, 0], scale: [0.72, 0.36, 1.06], mirrorX: true, material: 'industrial', color: '#4c5b6b', parentId: 'p2' },
                { name: 'Left Shoulder Missile Pod', block: 'missile_pod', pos: [-0.90, 3.66, -0.06], rot: [0, 0, 0], scale: [0.56, 0.42, 0.64], material: 'hex', color: '#546b5c', parentId: 'p6' },
                { name: 'Right Shoulder Cannon', block: 'shoulder_cannon', pos: [0.84, 3.64, 0.16], rot: [0, 0, 0], scale: [0.42, 0.42, 1.38], material: 'industrial', color: '#536273', parentId: 'p6', motion: 'recoil', motionSpeed: 1.0, motionAmp: 0.8 },
                { name: 'Dorsal Jump Pack', block: 'mech_backpack', pos: [0, 2.94, -0.70], rot: [0, 0, 0], scale: [1.16, 1.02, 0.66], material: 'industrial', color: '#4d5c6e', parentId: 'p6' },
                { name: 'Jump Pack Verniers', block: 'vernier_thruster', pos: [0.46, 2.74, -0.94], rot: [-18, 0, 0], scale: [0.42, 0.40, 0.56], mirrorX: true, material: 'industrial', color: '#435160', parentId: 'p6' },
                { name: 'Jump Pack Fins', block: 'fin', pos: [0.64, 3.24, -0.88], rot: [0, 0, -20], scale: [0.10, 0.82, 0.58], mirrorX: true, material: 'titanium', color: '#6b85a1', parentId: 'p6' },
                { name: 'Comms Antenna', block: 'radar_mast', pos: [0.44, 3.68, -0.36], rot: [0, 0, 0], scale: [0.34, 0.52, 0.24], material: 'chrome', color: '#b4c2d0', parentId: 'p6', motion: 'spin_y', motionSpeed: 1.4 }
            ]
        },
        {
            id: 'vfin_mecha',
            label: 'V-Fin Ace Mecha',
            parts: [
                { name: 'Armored Waist Skirt', block: 'mech_skirt', pos: [0, 1.98, 0], rot: [0, 0, 0], scale: [1.32, 0.68, 0.94], material: 'titanium', color: '#e3eaf2', trim: '#2e3c52' },
                { name: 'Hip Ball Joints', block: 'ball_joint', pos: [0.48, 1.82, 0], rot: [0, 0, 90], scale: [0.34, 0.34, 0.34], mirrorX: true, material: 'chrome', color: '#9aa8b8', motion: 'stride', motionSpeed: 1.0, motionAmp: 0.9 },
                { name: 'Armored Thighs', block: 'upper_limb', pos: [0.54, 1.38, 0.04], rot: [-6, 0, 0], scale: [0.44, 0.92, 0.48], mirrorX: true, material: 'titanium', color: '#e3eaf2', trim: '#38465a', parentId: 'p2' },
                { name: 'Knee Joints', block: 'ball_joint', pos: [0.56, 0.96, 0.08], rot: [0, 0, 90], scale: [0.34, 0.34, 0.34], mirrorX: true, material: 'chrome', color: '#9aa8b8', parentId: 'p2' },
                { name: 'Flared Mecha Greaves', block: 'mech_shin_greave', pos: [0.56, 0.58, 0.06], rot: [4, 0, 0], scale: [0.54, 0.96, 0.66], mirrorX: true, material: 'titanium', color: '#e3eaf2', trim: '#2c4f8c', parentId: 'p2' },
                { name: 'Armored Mecha Feet', block: 'mech_foot', pos: [0.56, 0.16, 0.10], rot: [0, 0, 0], scale: [0.58, 0.32, 0.98], mirrorX: true, material: 'titanium', color: '#bd333b', trim: '#333c48', parentId: 'p2' },
                { name: 'Waist Pivot Core', block: 'ring', pos: [0, 2.34, 0], rot: [0, 0, 0], scale: [0.76, 0.24, 0.72], material: 'titanium', color: '#bd333b', motion: 'sway', motionSpeed: 0.45, motionAmp: 0.32 },
                { name: 'Mecha Cockpit Chest', block: 'mech_chest_vent', pos: [0, 2.94, 0.02], rot: [0, 0, 0], scale: [1.44, 1.08, 1.00], material: 'titanium', color: '#2b58a3', trim: '#e0ad38', parentId: 'p7' },
                { name: 'V-Fin Mecha Helmet', block: 'gundam_head', pos: [0, 3.66, 0.04], rot: [0, 0, 0], scale: [0.68, 0.62, 0.70], material: 'titanium', color: '#e8eef5', trim: '#e6b83c', parentId: 'p7', motion: 'sway', motionSpeed: 0.75, motionAmp: 0.40 },
                { name: 'Shoulder Armor Pauldrons', block: 'pauldron', pos: [0.98, 3.32, 0.02], rot: [0, 0, -14], scale: [0.76, 0.66, 0.78], mirrorX: true, material: 'titanium', color: '#e3eaf2', trim: '#2b58a3', parentId: 'p7' },
                { name: 'Shoulder Ball Joints', block: 'ball_joint', pos: [0.86, 3.04, 0.02], rot: [0, 0, 90], scale: [0.36, 0.36, 0.36], mirrorX: true, material: 'chrome', color: '#9aa8b8', parentId: 'p7', motion: 'stride_opp', motionSpeed: 1.0, motionAmp: 0.42 },
                { name: 'Upper Arms', block: 'upper_limb', pos: [0.98, 2.60, 0.04], rot: [6, 0, 8], scale: [0.36, 0.84, 0.36], mirrorX: true, material: 'titanium', color: '#e3eaf2', trim: '#38465a', parentId: 'p11' },
                { name: 'Elbow Ball Joints', block: 'ball_joint', pos: [1.04, 2.18, 0.12], rot: [0, 0, 0], scale: [0.32, 0.32, 0.32], mirrorX: true, material: 'chrome', color: '#9aa8b8', parentId: 'p11' },
                { name: 'Left Forearm Gauntlet', block: 'forearm_gauntlet', pos: [-1.04, 2.18, 0.50], rot: [0, 0, 0], scale: [0.38, 0.38, 0.86], material: 'titanium', color: '#e3eaf2', trim: '#2b58a3', parentId: 'p11' },
                { name: 'Left Manipulator Hand', block: 'robot_hand', pos: [-1.04, 2.18, 1.00], rot: [0, 0, 90], scale: [0.34, 0.28, 0.42], material: 'industrial', color: '#404b59', parentId: 'p14' },
                { name: 'Left Mecha Kite Shield', block: 'mech_shield', pos: [-1.30, 2.16, 0.56], rot: [0, -84, 0], scale: [0.88, 1.66, 0.24], material: 'titanium', color: '#bd333b', trim: '#e8eef5', parentId: 'p14' },
                { name: 'Energy Beam Saber', block: 'beam_saber', pos: [-1.04, 2.66, 1.06], rot: [22, 0, 0], scale: [0.18, 1.85, 0.18], material: 'glow', color: '#ff4298', trim: '#465264', emissive: 1.9, parentId: 'p14' },
                { name: 'Right Forearm Gauntlet', block: 'forearm_gauntlet', pos: [1.04, 2.18, 0.50], rot: [0, 0, 0], scale: [0.38, 0.38, 0.86], material: 'titanium', color: '#e3eaf2', trim: '#2b58a3', parentId: 'p11' },
                { name: 'Right Manipulator Hand', block: 'robot_hand', pos: [1.04, 2.18, 1.00], rot: [0, 0, -90], scale: [0.34, 0.28, 0.42], material: 'industrial', color: '#404b59', parentId: 'p18' },
                { name: 'Mecha Beam Rifle', block: 'mech_rifle', pos: [1.04, 2.30, 1.38], rot: [0, 0, 0], scale: [0.32, 0.50, 1.82], material: 'industrial', color: '#465366', trim: '#e0ad38', parentId: 'p18', motion: 'recoil', motionSpeed: 1.0, motionAmp: 0.75 },
                { name: 'Mecha Thruster Pack', block: 'mech_backpack', pos: [0, 2.98, -0.66], rot: [0, 0, 0], scale: [1.14, 1.04, 0.68], material: 'industrial', color: '#39465c', trim: '#e0ad38', parentId: 'p7' },
                { name: 'Swept Wing Binders', block: 'wing_binder', pos: [1.46, 3.40, -0.84], rot: [0, -18, 22], scale: [2.25, 1.36, 0.28], mirrorX: true, material: 'titanium', color: '#e3eaf2', trim: '#2b58a3', parentId: 'p7' },
                { name: 'Lower Wing Binders', block: 'wing_binder', pos: [1.12, 2.60, -0.90], rot: [0, -24, -18], scale: [1.48, 0.88, 0.24], mirrorX: true, material: 'titanium', color: '#2b58a3', trim: '#e0ad38', parentId: 'p7' },
                { name: 'Remote Funnel Pods', block: 'funnel_pod', pos: [1.22, 3.66, -1.04], rot: [12, -16, 18], scale: [0.24, 0.92, 0.30], mirrorX: true, material: 'titanium', color: '#e3eaf2', trim: '#bd333b', parentId: 'p7' }
            ]
        },
        {
            id: 'sky_dragon',
            label: 'Ancient Sky Dragon',
            parts: [
                { name: 'Armored Chest Carapace', block: 'shell_carapace', pos: [0, 1.72, 0.26], rot: [8, 0, 0], scale: [1.28, 0.98, 1.56], material: 'hex', color: '#8c2d30', trim: '#d6a44b' },
                { name: 'Lower Belly Torso', block: 'capsule', pos: [0, 1.54, -0.20], rot: [90, 0, 0], scale: [1.06, 2.25, 0.90], material: 'smooth', color: '#6b2226', trim: '#c79948' },
                { name: 'Lower Neck Segment', block: 'capsule', pos: [0, 2.08, 1.18], rot: [42, 0, 0], scale: [0.64, 1.06, 0.64], material: 'hex', color: '#8c2d30', trim: '#d6a44b' },
                { name: 'Upper Neck Segment', block: 'capsule', pos: [0, 2.66, 1.56], rot: [18, 0, 0], scale: [0.54, 0.94, 0.54], material: 'hex', color: '#8c2d30', trim: '#d6a44b' },
                { name: 'Dragon Snarling Head', block: 'fang_jaw', pos: [0, 3.12, 1.98], rot: [8, 0, 0], scale: [0.84, 0.74, 1.32], material: 'smooth', color: '#7a2529', trim: '#e0cfa8', motion: 'sway', motionSpeed: 0.65, motionAmp: 0.35 },
                { name: 'Crown Swept Horns', block: 'horn_curved', pos: [0.24, 3.44, 1.48], rot: [-110, 18, 0], scale: [0.26, 0.78, 0.66], mirrorX: true, material: 'smooth', color: '#dfd0ad', trim: '#4f3b2e', parentId: 'p5' },
                { name: 'Neck Dorsal Crest', block: 'dorsal_fin', pos: [0, 2.46, 1.02], rot: [-36, 0, 0], scale: [0.18, 0.58, 1.18], material: 'smooth', color: '#c44b33', trim: '#e0cfa8' },
                { name: 'Back Dorsal Crest', block: 'dorsal_fin', pos: [0, 2.24, -0.22], rot: [-6, 0, 0], scale: [0.22, 0.66, 1.56], material: 'smooth', color: '#c44b33', trim: '#e0cfa8' },
                { name: 'Wing Shoulder Mounts', block: 'ball_joint', pos: [0.56, 1.94, 0.30], rot: [0, 0, 0], scale: [0.36, 0.36, 0.36], mirrorX: true, material: 'smooth', color: '#6b2226', trim: '#4d181c' },
                { name: 'Swept Dragon Wings', block: 'dragon_wing', pos: [1.82, 2.54, 0.04], rot: [8, -14, 16], scale: [2.75, 1.72, 0.34], mirrorX: true, material: 'smooth', color: '#591b22', trim: '#8c2d30', parentId: 'p9', motion: 'tilt', motionSpeed: 1.1, motionAmp: 0.55 },
                { name: 'Front Thigh Haunches', block: 'capsule', pos: [0.66, 1.24, 0.70], rot: [22, 0, -10], scale: [0.44, 0.94, 0.48], mirrorX: true, material: 'hex', color: '#7d282c', trim: '#4f191d', motion: 'stride', motionSpeed: 1.0, motionAmp: 0.75 },
                { name: 'Front Forelegs', block: 'capsule', pos: [0.72, 0.62, 0.92], rot: [-16, 0, 0], scale: [0.34, 0.84, 0.36], mirrorX: true, material: 'hex', color: '#7d282c', trim: '#4f191d', parentId: 'p11' },
                { name: 'Front Beast Talons', block: 'beast_claw', pos: [0.74, 0.22, 1.04], rot: [0, 0, 0], scale: [0.58, 0.44, 0.86], mirrorX: true, material: 'smooth', color: '#6b2226', trim: '#e0cfa8', parentId: 'p11' },
                { name: 'Rear Thigh Haunches', block: 'capsule', pos: [0.68, 1.18, -0.82], rot: [-26, 0, -10], scale: [0.50, 1.04, 0.56], mirrorX: true, material: 'hex', color: '#7d282c', trim: '#4f191d', motion: 'stride_opp', motionSpeed: 1.0, motionAmp: 0.75 },
                { name: 'Rear Hind Shins', block: 'capsule', pos: [0.74, 0.58, -1.04], rot: [22, 0, 0], scale: [0.36, 0.86, 0.40], mirrorX: true, material: 'hex', color: '#7d282c', trim: '#4f191d', parentId: 'p14' },
                { name: 'Rear Beast Talons', block: 'beast_claw', pos: [0.76, 0.22, -0.86], rot: [0, 0, 0], scale: [0.62, 0.44, 0.90], mirrorX: true, material: 'smooth', color: '#6b2226', trim: '#e0cfa8', parentId: 'p14' },
                { name: 'Hip Armor Carapace', block: 'shell_carapace', pos: [0, 1.62, -0.92], rot: [-12, 0, 0], scale: [1.06, 0.72, 1.10], material: 'hex', color: '#8c2d30', trim: '#d6a44b' },
                { name: 'Segmented Spiked Tail', block: 'spiked_tail', pos: [0, 1.24, -2.28], rot: [-10, 180, 0], scale: [0.74, 0.76, 2.48], material: 'hex', color: '#7d282c', trim: '#d6a44b', motion: 'sway', motionSpeed: 0.95, motionAmp: 0.45 }
            ]
        },
        {
            id: 'cyber_bike',
            label: 'Cyberpunk Street Bike',
            parts: [
                { name: 'Main Spine Chassis', block: 'fuselage', pos: [0, 0.72, 0], rot: [0, 0, 0], scale: [0.62, 0.56, 1.88], material: 'titanium', color: '#c4323b', trim: '#28303b' },
                { name: 'Lower Frame Skid', block: 'box', pos: [0, 0.44, -0.02], rot: [0, 0, 0], scale: [0.46, 0.26, 1.46], material: 'industrial', color: '#394350' },
                { name: 'Core Engine Block', block: 'core', pos: [0, 0.56, 0.06], rot: [0, 0, 90], scale: [0.44, 0.58, 0.44], material: 'glow', color: '#38f0ff', emissive: 1.7, motion: 'spin_x', motionSpeed: 2.2 },
                { name: 'Aero Nose Fairing', block: 'nose_cowl', pos: [0, 0.88, 0.94], rot: [10, 0, 0], scale: [0.64, 0.52, 0.92], material: 'titanium', color: '#d43a44', trim: '#262d38' },
                { name: 'Tinted Windscreen', block: 'cockpit', pos: [0, 1.18, 0.78], rot: [12, 0, 0], scale: [0.48, 0.34, 0.78], material: 'glass', color: '#40d0ff', opacity: 0.56 },
                { name: 'Front Forks & Bars', block: 'handlebar', pos: [0, 0.86, 1.12], rot: [16, 0, 0], scale: [0.88, 1.06, 0.78], material: 'chrome', color: '#c4d2e0', trim: '#28303b' },
                { name: 'Front Street Wheel', block: 'wheel', pos: [0, 0.44, 1.38], rot: [0, 0, 0], scale: [0.36, 0.88, 0.88], material: 'rubber', color: '#262b30', trim: '#3b4450', motion: 'spin_x', motionSpeed: 2.6 },
                { name: 'Rear Wide Wheel', block: 'wheel', pos: [0, 0.46, -1.22], rot: [0, 0, 0], scale: [0.48, 0.92, 0.92], material: 'rubber', color: '#262b30', trim: '#3b4450', motion: 'spin_x', motionSpeed: 2.6 },
                { name: 'Rear Swingarm Struts', block: 'strut', pos: [0.32, 0.52, -0.78], rot: [78, 0, 0], scale: [0.14, 1.02, 0.16], mirrorX: true, material: 'chrome', color: '#b4c2d0' },
                { name: 'Side Fairing Intakes', block: 'intake', pos: [0.34, 0.74, 0.42], rot: [0, 0, 0], scale: [0.24, 0.38, 0.86], mirrorX: true, material: 'hex', color: '#b82e36' },
                { name: 'Side Neon Trim Strips', block: 'light_bar', pos: [0.38, 0.70, 0.04], rot: [0, 0, 90], scale: [0.08, 0.08, 1.24], mirrorX: true, material: 'glow', color: '#38f0ff', emissive: 1.7 },
                { name: 'Rider Saddle Seat', block: 'wedge', pos: [0, 0.96, -0.26], rot: [0, 0, 0], scale: [0.44, 0.22, 0.84], material: 'rubber', color: '#292e36' },
                { name: 'Tail Cowl Fairing', block: 'wedge', pos: [0, 0.98, -0.92], rot: [0, 180, 0], scale: [0.50, 0.30, 0.88], material: 'titanium', color: '#d43a44' },
                { name: 'Twin Exhaust Pipes', block: 'exhaust', pos: [0.34, 0.64, -0.96], rot: [72, 0, 0], scale: [0.16, 0.88, 0.24], mirrorX: true, material: 'chrome', color: '#bcc8d4' },
                { name: 'Rear Boost Thruster', block: 'thruster', pos: [0, 0.86, -1.36], rot: [0, 0, 0], scale: [0.32, 0.32, 0.44], material: 'industrial', color: '#45505e' },
                { name: 'Rear Aero Spoiler', block: 'spoiler_wing', pos: [0, 1.16, -1.28], rot: [0, 0, 0], scale: [0.76, 0.32, 0.34], material: 'hex', color: '#36404d' },
                { name: 'Foot Pegs', block: 'pipe', pos: [0, 0.38, -0.14], rot: [0, 90, 0], scale: [0.08, 0.08, 0.84], material: 'chrome', color: '#b8c4d0' },
                { name: 'Tail Brake Lamp', block: 'lamp', pos: [0, 0.98, -1.38], rot: [0, 180, 0], scale: [0.34, 0.12, 0.10], material: 'glow', color: '#ff3044', emissive: 1.8 }
            ]
        },
        {
            id: 'sky_galleon',
            label: 'Fantasy Sky Galleon',
            parts: [
                { name: 'Forward Ship Prow', block: 'boat_hull', pos: [0, 1.04, 1.24], rot: [0, 0, 0], scale: [1.96, 1.26, 2.48], material: 'wood', color: '#7a4f30', trim: '#3d2c1f' },
                { name: 'Aft Ship Hull', block: 'boat_hull', pos: [0, 1.04, -0.98], rot: [0, 180, 0], scale: [1.96, 1.26, 2.24], material: 'wood', color: '#7a4f30', trim: '#3d2c1f' },
                { name: 'Midship Deck Planking', block: 'box', pos: [0, 1.38, 0.08], rot: [0, 0, 0], scale: [1.72, 0.34, 1.68], material: 'wood', color: '#8f6340', trim: '#3d2c1f' },
                { name: 'Quarterdeck Cabin', block: 'wall_panel', pos: [0, 1.98, -1.22], rot: [0, 0, 0], scale: [1.56, 1.06, 1.32], material: 'wood', color: '#754b2d', trim: '#3b2b1e' },
                { name: 'Stern Bay Window', block: 'bay_window', pos: [0, 2.02, -1.94], rot: [0, 180, 0], scale: [1.24, 0.82, 0.42], material: 'glass', color: '#ffd978', trim: '#4d3624' },
                { name: 'Cabin Entrance Door', block: 'doorway', pos: [0, 1.92, -0.54], rot: [0, 0, 0], scale: [0.76, 0.92, 0.24], material: 'wood', color: '#6b4328', trim: '#3b2b1e' },
                { name: 'Poop Deck Balcony', block: 'balcony', pos: [0, 2.68, -1.20], rot: [0, 0, 0], scale: [1.62, 0.54, 1.36], material: 'wood', color: '#7a4f30', trim: '#423020' },
                { name: 'Main Rigged Sail', block: 'sail_mast', pos: [0, 3.04, 0.22], rot: [0, 0, 0], scale: [2.46, 3.25, 1.06], material: 'smooth', color: '#e6dcc5', trim: '#5e3d24' },
                { name: 'Fore Rigged Sail', block: 'sail_mast', pos: [0, 2.66, 1.50], rot: [0, 0, 0], scale: [1.74, 2.48, 0.86], material: 'smooth', color: '#e6dcc5', trim: '#5e3d24' },
                { name: 'Broadside Cannons', block: 'pipe', pos: [0.96, 1.38, 0.34], rot: [0, 90, 0], scale: [0.22, 0.22, 0.56], mirrorX: true, material: 'industrial', color: '#3b424a' },
                { name: 'Aft Broadside Cannons', block: 'pipe', pos: [0.96, 1.38, -0.34], rot: [0, 90, 0], scale: [0.22, 0.22, 0.56], mirrorX: true, material: 'industrial', color: '#3b424a' },
                { name: 'Side Airship Pylons', block: 'pylon', pos: [1.22, 1.12, -0.68], rot: [0, 0, 8], scale: [0.92, 0.24, 0.64], mirrorX: true, material: 'wood', color: '#6b452a' },
                { name: 'Airship Drive Nacelles', block: 'capsule', pos: [1.68, 1.18, -0.68], rot: [90, 0, 0], scale: [0.56, 1.44, 0.56], mirrorX: true, material: 'industrial', color: '#8f6b3e', trim: '#383028' },
                { name: 'Spinning Brass Propellers', block: 'propeller', pos: [1.68, 1.18, -1.44], rot: [0, 180, 0], scale: [0.92, 0.92, 0.36], mirrorX: true, material: 'chrome', color: '#d4ab55', motion: 'spin_z', motionSpeed: 2.8 },
                { name: 'Deck Rail Fences', block: 'fence', pos: [0.88, 1.74, 0.28], rot: [0, 90, 0], scale: [1.46, 0.48, 0.14], mirrorX: true, material: 'wood', color: '#6e472b' },
                { name: 'Deck Treasure Chest', block: 'chest', pos: [-0.42, 1.72, 0.42], rot: [0, 24, 0], scale: [0.54, 0.42, 0.40], material: 'wood', color: '#80522e', trim: '#c9a24b' },
                { name: 'Deck Supply Barrels', block: 'barrel', pos: [0.46, 1.76, 0.62], rot: [0, 0, 0], scale: [0.36, 0.48, 0.36], material: 'wood', color: '#7d5232' },
                { name: 'Stern Brass Lanterns', block: 'lamp_post', pos: [0.74, 2.98, -1.82], rot: [0, 0, 0], scale: [0.26, 0.76, 0.26], mirrorX: true, material: 'industrial', color: '#453c30' },
                { name: 'Hull Heraldic Banners', block: 'banner', pos: [0.98, 1.30, -1.20], rot: [0, 90, 0], scale: [0.46, 0.86, 0.10], mirrorX: true, material: 'smooth', color: '#a82c38', trim: '#e0b34c' },
                { name: 'Prow Figurehead Shield', block: 'tower_shield', pos: [0, 1.48, 2.38], rot: [-18, 0, 0], scale: [0.44, 0.62, 0.16], material: 'chrome', color: '#d9b152' },
                { name: 'Ventral Lift Hover Pad', block: 'hover_pad', pos: [0, 0.44, 0], rot: [0, 0, 0], scale: [1.18, 0.36, 1.18], material: 'industrial', color: '#5c5246' }
            ]
        },
        {
            id: 'castle_gatehouse',
            label: 'Gothic Castle Gatehouse',
            parts: [
                { name: 'Stone Courtyard Base', block: 'stepped_hull', pos: [0, 0.20, 0], rot: [0, 0, 0], scale: [5.40, 0.40, 2.80], material: 'stone', color: '#747068', trim: '#47433c' },
                { name: 'Central Portcullis Gate', block: 'gate_portcullis', pos: [0, 1.46, 0], rot: [0, 0, 0], scale: [2.20, 2.25, 1.18], material: 'stone', color: '#8e8a82', trim: '#383430' },
                { name: 'Gatehouse Upper Wall', block: 'wall_panel', pos: [0, 3.16, 0], rot: [0, 0, 0], scale: [2.30, 1.24, 1.24], material: 'stone', color: '#949088', trim: '#4a453e' },
                { name: 'Gatehouse Battlements', block: 'battlement', pos: [0, 3.98, 0.56], rot: [0, 0, 0], scale: [2.32, 0.52, 0.34], material: 'stone', color: '#8c8880' },
                { name: 'Twin Flanking Towers', block: 'wall_panel', pos: [1.84, 2.18, 0.08], rot: [0, 0, 0], scale: [1.56, 3.65, 1.66], mirrorX: true, material: 'stone', color: '#928e86', trim: '#4a453e' },
                { name: 'Tower Corner Columns', block: 'column', pos: [2.56, 2.18, 0.84], rot: [0, 0, 0], scale: [0.34, 3.65, 0.34], mirrorX: true, material: 'stone', color: '#a8a399' },
                { name: 'Tower Flying Buttresses', block: 'pillar_buttress', pos: [2.84, 1.48, 0.08], rot: [0, 90, 0], scale: [0.76, 2.24, 0.88], mirrorX: true, material: 'stone', color: '#86827a', trim: '#4b463f' },
                { name: 'Tower Front Battlements', block: 'battlement', pos: [1.84, 4.18, 0.88], rot: [0, 0, 0], scale: [1.66, 0.54, 0.36], mirrorX: true, material: 'stone', color: '#8c8880' },
                { name: 'Tower Side Battlements', block: 'battlement', pos: [2.62, 4.18, 0.08], rot: [0, 90, 0], scale: [1.66, 0.54, 0.36], mirrorX: true, material: 'stone', color: '#8c8880' },
                { name: 'Tower Gothic Spires', block: 'spire', pos: [1.84, 5.26, 0.08], rot: [0, 0, 0], scale: [1.68, 2.10, 1.68], mirrorX: true, material: 'stone', color: '#545c6b', trim: '#383d47' },
                { name: 'Tower Dormer Windows', block: 'roof_dormer', pos: [1.84, 4.86, 0.62], rot: [0, 0, 0], scale: [0.68, 0.72, 0.62], mirrorX: true, material: 'wood', color: '#7a5436', trim: '#3d332c' },
                { name: 'Upper Watch Balcony', block: 'balcony', pos: [0, 3.06, 0.82], rot: [0, 0, 0], scale: [1.44, 0.74, 0.58], material: 'stone', color: '#858179', trim: '#46413b' },
                { name: 'Arched Stone Bridge', block: 'arch_bridge', pos: [0, 0.38, 2.16], rot: [0, 0, 0], scale: [2.04, 0.76, 1.88], material: 'stone', color: '#88847c', trim: '#4e4840' },
                { name: 'Tower Heraldic Banners', block: 'banner', pos: [1.84, 2.66, 0.96], rot: [0, 0, 0], scale: [0.64, 1.48, 0.14], mirrorX: true, material: 'smooth', color: '#9c2632', trim: '#e0b048' },
                { name: 'Gate Flame Braziers', block: 'brazier', pos: [1.34, 0.84, 1.24], rot: [0, 0, 0], scale: [0.58, 0.92, 0.58], mirrorX: true, material: 'industrial', color: '#3f454d' },
                { name: 'Tower Bay Windows', block: 'bay_window', pos: [1.84, 2.52, -0.84], rot: [0, 180, 0], scale: [0.92, 0.98, 0.38], mirrorX: true, material: 'glass', color: '#78ccf2', trim: '#4e3c2c' },
                { name: 'Central Cupola Dome', block: 'dome_cupola', pos: [0, 4.38, -0.04], rot: [0, 0, 0], scale: [1.26, 1.06, 1.26], material: 'stone', color: '#757d8c', trim: '#4a4640' }
            ]
        },
        {
            id: 'assault_gunship',
            label: 'Heavy Assault Gunship',
            parts: [
                { name: 'Armored Fuselage', block: 'fuselage', pos: [0, 1.22, 0], rot: [0, 0, 0], scale: [1.46, 1.06, 3.65], material: 'hex', color: '#586959', trim: '#2d362e' },
                { name: 'Troop Cargo Bay', block: 'cargo_bay', pos: [0, 0.88, -0.22], rot: [0, 0, 0], scale: [1.40, 0.72, 2.15], material: 'industrial', color: '#49574b' },
                { name: 'Sloped Armored Nose', block: 'nose_cowl', pos: [0, 1.08, 2.12], rot: [0, 0, 0], scale: [1.22, 0.78, 1.08], material: 'titanium', color: '#617362' },
                { name: 'Tandem Glass Canopy', block: 'cockpit', pos: [0, 1.66, 1.26], rot: [0, 0, 0], scale: [0.94, 0.56, 1.72], material: 'glass', color: '#48c8f5', opacity: 0.56 },
                { name: 'Chin Gatling Minigun', block: 'rotary_cannon', pos: [0, 0.66, 2.38], rot: [6, 0, 0], scale: [0.34, 0.34, 1.32], material: 'industrial', color: '#454f57', motion: 'spin_z', motionSpeed: 3.6 },
                { name: 'Chin Sensor Turret', block: 'ball_joint', pos: [0, 0.72, 1.80], rot: [0, 0, 0], scale: [0.38, 0.32, 0.38], material: 'chrome', color: '#8f9ea8' },
                { name: 'Stub Weapon Wings', block: 'wing', pos: [1.34, 1.34, 0.16], rot: [0, 0, -6], scale: [1.74, 0.24, 1.18], mirrorX: true, material: 'hex', color: '#556657' },
                { name: 'Wingtip Rotor Nacelles', block: 'warp_nacelle', pos: [2.24, 1.44, 0.16], rot: [0, 0, 0], scale: [0.58, 0.58, 1.56], mirrorX: true, material: 'titanium', color: '#627364', trim: '#2e382f' },
                { name: 'Twin VTOL Rotors', block: 'rotor_blades', pos: [2.24, 1.92, 0.16], rot: [0, 0, 0], scale: [2.25, 0.34, 2.25], mirrorX: true, material: 'industrial', color: '#3b434a', motion: 'spin_y', motionSpeed: 3.5 },
                { name: 'Underwing Missile Pods', block: 'missile_pod', pos: [1.40, 1.06, 0.36], rot: [0, 0, 0], scale: [0.54, 0.42, 0.76], mirrorX: true, material: 'hex', color: '#4d5c4e' },
                { name: 'Dorsal Engine Cowling', block: 'stepped_hull', pos: [0, 1.82, -0.26], rot: [0, 0, 0], scale: [1.08, 0.40, 1.72], material: 'industrial', color: '#4b594d' },
                { name: 'Dorsal Radar Mast', block: 'radar_mast', pos: [0, 2.22, -0.14], rot: [0, 0, 0], scale: [0.46, 0.52, 0.36], material: 'chrome', color: '#a8b6c2', motion: 'spin_y', motionSpeed: 1.8 },
                { name: 'Side Air Intakes', block: 'intake', pos: [0.64, 1.74, 0.34], rot: [0, 0, 0], scale: [0.42, 0.38, 0.88], mirrorX: true, material: 'industrial', color: '#465448' },
                { name: 'Tail Boom Extension', block: 'truss', pos: [0, 1.32, -2.30], rot: [0, 0, 0], scale: [0.56, 0.52, 1.48], material: 'industrial', color: '#4c594e' },
                { name: 'Twin Tail Fins', block: 'fin', pos: [0.52, 1.72, -2.84], rot: [0, 0, -14], scale: [0.14, 1.04, 0.96], mirrorX: true, material: 'hex', color: '#5b6e5c' },
                { name: 'Tail Stabilizer Wing', block: 'spoiler_wing', pos: [0, 1.56, -2.92], rot: [0, 0, 0], scale: [1.46, 0.42, 0.46], material: 'titanium', color: '#586959' },
                { name: 'Rear Boost Thrusters', block: 'quad_thruster', pos: [0, 1.24, -1.78], rot: [0, 0, 0], scale: [0.96, 0.62, 0.58], material: 'industrial', color: '#424c45' },
                { name: 'Landing Skid Struts', block: 'strut', pos: [0.68, 0.40, 0.64], rot: [0, 0, -18], scale: [0.16, 0.72, 0.16], mirrorX: true, material: 'chrome', color: '#9aa8b4' },
                { name: 'Rear Skid Struts', block: 'strut', pos: [0.68, 0.40, -0.78], rot: [0, 0, -18], scale: [0.16, 0.72, 0.16], mirrorX: true, material: 'chrome', color: '#9aa8b4' },
                { name: 'Landing Skids', block: 'pipe', pos: [0.82, 0.10, -0.06], rot: [0, 0, 0], scale: [0.14, 0.14, 2.38], mirrorX: true, material: 'industrial', color: '#434c54' }
            ]
        },
        {
            id: 'alchemist_forge',
            label: 'Medieval Alchemist Forge',
            parts: [
                { name: 'Stone Workshop Floor', block: 'stepped_hull', pos: [0, 0.10, 0], rot: [0, 0, 0], scale: [4.20, 0.20, 3.20], material: 'stone', color: '#78736a', trim: '#46413a' },
                { name: 'Back Stone Wall', block: 'wall_panel', pos: [0, 1.48, -1.44], rot: [0, 0, 0], scale: [4.00, 2.60, 0.34], material: 'stone', color: '#8f8980', trim: '#49423a' },
                { name: 'Corner Timber Columns', block: 'column', pos: [1.92, 1.48, -1.36], rot: [0, 0, 0], scale: [0.34, 2.64, 0.34], mirrorX: true, material: 'wood', color: '#69442a' },
                { name: 'Blazing Forge Hearth', block: 'hearth', pos: [0, 1.14, -1.04], rot: [0, 0, 0], scale: [1.66, 1.92, 0.86], material: 'stone', color: '#767068', trim: '#3e3832' },
                { name: 'Stone Chimney Stack', block: 'chimney', pos: [0, 2.54, -1.16], rot: [0, 0, 0], scale: [0.88, 1.10, 0.72], material: 'stone', color: '#827c73' },
                { name: 'Bubbling Alchemy Cauldron', block: 'cauldron', pos: [0, 0.56, 0.14], rot: [0, 0, 0], scale: [0.88, 0.76, 0.88], material: 'industrial', color: '#3b4047', trim: '#595048' },
                { name: 'Left Arcane Bookshelf', block: 'bookshelf', pos: [-1.36, 1.14, -1.02], rot: [0, 0, 0], scale: [0.96, 1.88, 0.50], material: 'wood', color: '#70492d', trim: '#3e2d20' },
                { name: 'Right Weapon Rack Shelf', block: 'bookshelf', pos: [1.36, 1.14, -1.02], rot: [0, 0, 0], scale: [0.96, 1.88, 0.50], material: 'wood', color: '#70492d', trim: '#3e2d20' },
                { name: 'Oak Work Counter', block: 'counter_bar', pos: [-1.28, 0.62, 0.34], rot: [0, 90, 0], scale: [1.56, 0.86, 0.66], material: 'wood', color: '#7a5032', trim: '#403022' },
                { name: 'Emerald Elixir Flask', block: 'potion_flask', pos: [-1.24, 1.24, 0.08], rot: [0, 0, 0], scale: [0.34, 0.46, 0.34], material: 'glass', color: '#4af5b5' },
                { name: 'Ruby Potion Flask', block: 'potion_flask', pos: [-1.32, 1.22, 0.54], rot: [0, 30, 0], scale: [0.28, 0.40, 0.28], material: 'glass', color: '#ff4f7a' },
                { name: 'Alchemist Stool', block: 'stool', pos: [-0.66, 0.52, 0.42], rot: [0, 0, 0], scale: [0.42, 0.64, 0.42], material: 'wood', color: '#7a5234' },
                { name: 'Arcane Display Pedestal', block: 'pedestal', pos: [1.34, 0.62, 0.30], rot: [0, 0, 0], scale: [0.70, 0.88, 0.70], material: 'stone', color: '#9c968b' },
                { name: 'Glowing Crystal Cluster', block: 'crystal', pos: [1.34, 1.38, 0.30], rot: [0, 0, 0], scale: [0.56, 0.74, 0.56], material: 'glow', color: '#58ecff', emissive: 1.7, motion: 'hover', motionSpeed: 1.2, motionAmp: 0.35 },
                { name: 'Ironbound Loot Chest', block: 'chest', pos: [1.30, 0.48, 1.06], rot: [0, -24, 0], scale: [0.76, 0.58, 0.54], material: 'wood', color: '#7d502e', trim: '#c79f4a' },
                { name: 'Workshop Oak Barrels', block: 'barrel', pos: [-1.44, 0.54, 1.18], rot: [0, 0, 0], scale: [0.48, 0.68, 0.48], material: 'wood', color: '#825735' },
                { name: 'Wall Mounted Battle Axe', block: 'axe_head', pos: [-0.62, 2.34, -1.16], rot: [0, 0, 32], scale: [0.48, 1.04, 0.14], material: 'chrome', color: '#c8d4e0' },
                { name: 'Wall Mounted Broadsword', block: 'sword_blade', pos: [0.62, 2.34, -1.16], rot: [0, 0, -32], scale: [0.34, 1.08, 0.12], material: 'chrome', color: '#c8d4e0' },
                { name: 'Wall Armored Shield', block: 'tower_shield', pos: [0, 2.38, -1.12], rot: [0, 0, 0], scale: [0.56, 0.74, 0.14], material: 'titanium', color: '#94343c', trim: '#d6ab4c' },
                { name: 'Overhead Timber Beam', block: 'truss', pos: [0, 2.74, 0.14], rot: [0, 90, 0], scale: [0.22, 0.22, 4.00], material: 'wood', color: '#5c3c24' },
                { name: 'Beam Support Pillars', block: 'column', pos: [1.92, 1.48, 0.14], rot: [0, 0, 0], scale: [0.28, 2.64, 0.28], mirrorX: true, material: 'wood', color: '#69442a' },
                { name: 'Wrought-Iron Chandelier', block: 'chandelier', pos: [0, 2.24, 0.14], rot: [0, 0, 0], scale: [1.18, 0.84, 1.18], material: 'industrial', color: '#40454d', trim: '#c79f4a', motion: 'spin_y', motionSpeed: 0.25 }
            ]
        },
        {
            id: 'outpost',
            label: 'Watchtower Outpost',
            parts: [
                { name: 'Stone Foundation', block: 'stepped_hull', pos: [0, 0.22, 0], rot: [0, 0, 0], scale: [3.45, 0.44, 3.45], material: 'stone', color: '#78746c', trim: '#46413b' },
                { name: 'Lower Keep Walls', block: 'wall_panel', pos: [0, 1.38, 0], rot: [0, 0, 0], scale: [2.52, 2.10, 2.52], material: 'stone', color: '#948f86', trim: '#4b453d' },
                { name: 'Front Stone Columns', block: 'column', pos: [1.22, 1.38, 1.22], rot: [0, 0, 0], scale: [0.38, 2.22, 0.38], mirrorX: true, material: 'stone', color: '#aba69c' },
                { name: 'Rear Stone Columns', block: 'column', pos: [1.22, 1.38, -1.22], rot: [0, 0, 0], scale: [0.38, 2.22, 0.38], mirrorX: true, material: 'stone', color: '#aba69c' },
                { name: 'Side Flying Buttresses', block: 'pillar_buttress', pos: [1.56, 1.24, -0.52], rot: [0, 90, 0], scale: [0.68, 1.88, 0.72], mirrorX: true, material: 'stone', color: '#87837b' },
                { name: 'Upper Keep Tower', block: 'wall_panel', pos: [0, 3.30, 0], rot: [0, 0, 0], scale: [2.20, 1.80, 2.20], material: 'stone', color: '#a19b91', trim: '#4f483f' },
                { name: 'Front Battlements', block: 'battlement', pos: [0, 2.58, 1.28], rot: [0, 0, 0], scale: [2.50, 0.56, 0.36], material: 'stone', color: '#918d84' },
                { name: 'Side Battlements', block: 'battlement', pos: [1.28, 2.58, 0], rot: [0, 90, 0], scale: [2.50, 0.56, 0.36], mirrorX: true, material: 'stone', color: '#918d84' },
                { name: 'Front Doorway', block: 'doorway', pos: [0, 1.18, 1.25], rot: [0, 0, 0], scale: [1.18, 1.62, 0.38], material: 'wood', color: '#7a5436', trim: '#3e3229' },
                { name: 'Entry Awning', block: 'awning', pos: [0, 2.12, 1.54], rot: [0, 0, 0], scale: [1.46, 0.42, 0.64], material: 'smooth', color: '#a83838', trim: '#47362a' },
                { name: 'Entry Stone Stairs', block: 'stairs', pos: [0, 0.32, 1.84], rot: [0, 0, 0], scale: [1.36, 0.64, 0.86], material: 'stone', color: '#8a867e' },
                { name: 'Lookout Balcony', block: 'balcony', pos: [0, 2.86, 1.44], rot: [0, 0, 0], scale: [1.68, 0.82, 0.78], material: 'wood', color: '#7d5738', trim: '#45382e' },
                { name: 'Side Bay Windows', block: 'bay_window', pos: [1.18, 3.32, 0], rot: [0, 90, 0], scale: [1.26, 1.06, 0.46], mirrorX: true, material: 'glass', color: '#72ccf5', trim: '#574230' },
                { name: 'Flared Spire Roof', block: 'pagoda_roof', pos: [0, 4.92, 0], rot: [0, 0, 0], scale: [3.00, 1.68, 3.00], material: 'wood', color: '#6e3b32', trim: '#3d312c' },
                { name: 'Front Roof Dormer', block: 'roof_dormer', pos: [0, 4.80, 1.04], rot: [0, 0, 0], scale: [0.84, 0.82, 0.76], material: 'wood', color: '#7c5537', trim: '#3d312c' },
                { name: 'Roof Beacon Spire', block: 'spire', pos: [0, 5.96, 0], rot: [0, 0, 0], scale: [0.44, 0.88, 0.44], material: 'titanium', color: '#7c8ea3' },
                { name: 'Stone Chimney', block: 'chimney', pos: [-0.84, 4.78, -0.78], rot: [0, 0, 0], scale: [0.54, 1.44, 0.54], material: 'stone', color: '#8a6155' },
                { name: 'Hanging Guild Sign', block: 'signboard', pos: [1.50, 1.98, 1.24], rot: [0, 0, 0], scale: [0.96, 0.72, 0.16], material: 'wood', color: '#8a6440', trim: '#3f342c' },
                { name: 'Tower Wall Banners', block: 'banner', pos: [0.78, 3.32, 1.15], rot: [0, 0, 0], scale: [0.44, 1.08, 0.12], mirrorX: true, material: 'smooth', color: '#ad3544', trim: '#e0ad48' },
                { name: 'Guard Street Lantern', block: 'lamp_post', pos: [-1.42, 1.02, 1.50], rot: [0, 0, 0], scale: [0.44, 2.04, 0.44], material: 'industrial', color: '#46505c' },
                { name: 'Supply Barrel', block: 'barrel', pos: [1.44, 0.48, 1.44], rot: [0, 0, 0], scale: [0.52, 0.72, 0.52], material: 'wood', color: '#8a5d38', trim: '#3d3630' },
                { name: 'Side Access Ladder', block: 'ladder', pos: [-1.26, 1.42, 0.45], rot: [0, -90, 0], scale: [0.52, 2.15, 0.16], material: 'wood', color: '#7a583b' },
                { name: 'Courtyard Planter', block: 'planter', pos: [1.50, 0.48, 0.66], rot: [0, 0, 0], scale: [0.66, 0.76, 0.66], material: 'stone', color: '#9c8c7a', trim: '#477d4d' },
                { name: 'Courtyard Wishing Well', block: 'well_frame', pos: [-1.96, 0.68, 1.42], rot: [0, 24, 0], scale: [0.92, 1.32, 0.92], material: 'stone', color: '#8d887f', trim: '#63442a' },
                { name: 'Campfire Watch Post', block: 'campfire', pos: [1.82, 0.28, 1.98], rot: [0, 0, 0], scale: [0.76, 0.48, 0.76], material: 'stone', color: '#7c7872' }
            ]
        },
        {
            id: 'blank',
            label: 'Blank Canvas',
            parts: []
        }
    ];

    TEMPLATES.sort((a, b) => a.label.localeCompare(b.label));

    const api = { CATEGORIES, MATERIALS, FINISHES, FUSED, SLOTS, BLOCKS, BLOCK_MAP, ICONS, TEMPLATES, iconSvg, buildUnit };
    root.RRAssemblyBlocks = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
