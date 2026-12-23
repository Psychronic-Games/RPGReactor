/**
 * RRAssemblyBlocks - high-detail modular 3D building-block catalog for
 * Forge › 3D Assembly Builder (GalCiv III-style modular kitbashing).
 *
 * 160 detailed modular parts across 13 categories: Core Shapes, Buildings &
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
        ['hex', 'Hex armor'],
        ['industrial', 'Industrial steel'],
        ['concrete', 'Ribbed concrete'],
        ['stone', 'Carved stone'],
        ['wood', 'Timber planks'],
        ['chrome', 'Polished chrome'],
        ['rubber', 'Tread rubber'],
        ['glass', 'Tinted glass'],
        ['glow', 'Neon / Energy'],
        ['screen', 'Cyber display'],
        ['custom', 'Custom texture']
    ];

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
        { id: 'sofa', label: 'Sofa / couch', cat: 'furn', icon: 'sofa', defScale: [1.85, 0.88, 0.88], defMat: 'smooth', defColor: '#5e3c46' },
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
        { id: 'boulder', label: 'Faceted rock', cat: 'props', icon: 'rock', defScale: [1.35, 0.95, 1.2], defMat: 'stone', defColor: '#787773' },
        { id: 'tree_canopy', label: 'Foliage cluster', cat: 'props', icon: 'foliage', defScale: [1.65, 1.35, 1.65], defMat: 'smooth', defColor: '#3f7344' },
        { id: 'tree_trunk', label: 'Tree trunk', cat: 'props', icon: 'trunk', defScale: [0.75, 2.0, 0.75], defMat: 'wood', defColor: '#664830' },
        { id: 'pine_tree', label: 'Pine conifer tree', cat: 'props', icon: 'pine', defScale: [1.45, 2.6, 1.45], defMat: 'smooth', defColor: '#32633e' },
        { id: 'mushroom', label: 'Giant mushroom', cat: 'props', icon: 'shroom', defScale: [1.1, 1.25, 1.1], defMat: 'smooth', defColor: '#b8424a' },
        { id: 'brazier', label: 'Flame brazier', cat: 'props', icon: 'brazier', defScale: [0.85, 1.1, 0.85], defMat: 'industrial', defColor: '#42474e' },
        { id: 'campfire', label: 'Stone campfire', cat: 'props', icon: 'fire', defScale: [1.15, 0.65, 1.15], defMat: 'stone', defColor: '#7d7a74' },
        { id: 'well_frame', label: 'Wishing well', cat: 'props', icon: 'well', defScale: [1.35, 1.95, 1.35], defMat: 'stone', defColor: '#8c887f' },
        { id: 'tombstone', label: 'Gravestone / stele', cat: 'props', icon: 'grave', defScale: [0.82, 1.35, 0.34], defMat: 'stone', defColor: '#828488' },
        { id: 'potion_flask', label: 'Alchemy flask', cat: 'props', icon: 'flask', defScale: [0.56, 0.82, 0.56], defMat: 'glass', defColor: '#52e0ff' },
        { id: 'banner', label: 'Wall banner', cat: 'props', icon: 'banner', defScale: [0.88, 1.75, 0.18], defMat: 'smooth', defColor: '#9c2d3b' },
        { id: 'ladder', label: 'Access ladder', cat: 'props', icon: 'ladder', defScale: [0.68, 2.2, 0.18], defMat: 'industrial', defColor: '#6b7480' },
        { id: 'chain_link', label: 'Heavy iron chain', cat: 'props', icon: 'chain', defScale: [0.34, 1.45, 0.24], defMat: 'industrial', defColor: '#666f7a' },
        { id: 'anvil_block', label: 'Crusher hammer', cat: 'props', icon: 'hammer', defScale: [0.68, 0.72, 1.25], defMat: 'industrial', defColor: '#525b66' },
        { id: 'street_hydrant', label: 'Street hydrant', cat: 'props', icon: 'hydrant', defScale: [0.46, 0.88, 0.46], defMat: 'smooth', defColor: '#b83834' },
        { id: 'dumpster', label: 'City dumpster', cat: 'props', icon: 'dumpster', defScale: [1.75, 1.15, 1.15], defMat: 'industrial', defColor: '#3f6b52' }
    ];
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

    function beamBetween(a, b, w, h) {
        const d = sub(b, a), len = Math.hypot(d[0], d[1], d[2]);
        if (len < 1e-5) return null;
        const dir = scale(d, 1 / len);
        const up = Math.abs(dir[1]) < 0.92 ? [0, 1, 0] : [1, 0, 0];
        const right = norm(cross(up, dir));
        const realUp = norm(cross(dir, right));
        const mid = scale(add(a, b), 0.5);
        const m = CM.chamferBox([0, 0, 0], [w, h, len], Math.min(w, h) * 0.14);
        CM.transform(
            m,
            p => [
                mid[0] + right[0] * p[0] + realUp[0] * p[1] + dir[0] * p[2],
                mid[1] + right[1] * p[0] + realUp[1] * p[1] + dir[1] * p[2],
                mid[2] + right[2] * p[0] + realUp[2] * p[1] + dir[2] * p[2]
            ],
            nv => [
                right[0] * nv[0] + realUp[0] * nv[1] + dir[0] * nv[2],
                right[1] * nv[0] + realUp[1] * nv[1] + dir[1] * nv[2],
                right[2] * nv[0] + realUp[2] * nv[1] + dir[2] * nv[2]
            ]
        );
        return m;
    }

    /** Extrude a 2D polygon in XZ ([[x, z], ...]) across Y in [y0, y1] with automatic outward winding. */
    function extrudeXZ(poly, y0, y1) {
        const g = new CM.Geo(), n = poly.length;
        let area = 0;
        for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
        const pts = area >= 0 ? poly : poly.slice().reverse();
        g.poly(pts.map(([x, z]) => [x, y0, z]), null, [0, -1, 0]);
        g.poly(pts.map(([x, z]) => [x, y1, z]), null, [0, 1, 0]);
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n, a = pts[i], b = pts[j];
            const out = norm([b[1] - a[1], 0, -(b[0] - a[0])]);
            g.poly([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], null, out);
        }
        return g.done();
    }

    /** Extrude a 2D polygon in YZ ([[y, z], ...]) across X in [-hw, +hw]. */
    function extrudeX(poly, hw) {
        const g = new CM.Geo(), n = poly.length;
        let area = 0;
        for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
        const pts = area >= 0 ? poly : poly.slice().reverse();
        g.poly(pts.map(([y, z]) => [-hw, y, z]), null, [-1, 0, 0]);
        g.poly(pts.map(([y, z]) => [hw, y, z]), null, [1, 0, 0]);
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n, a = pts[i], b = pts[j];
            const out = norm([0, b[1] - a[1], -(b[0] - a[0])]);
            g.poly([[-hw, a[0], a[1]], [hw, a[0], a[1]], [hw, b[0], b[1]], [-hw, b[0], b[1]]], null, out);
        }
        return g.done();
    }

    /** Extrude a 2D polygon in XY ([[x, y], ...]) across Z in [-hz, +hz]. */
    function extrudeZ(poly, hz) {
        const g = new CM.Geo(), n = poly.length;
        let area = 0;
        for (let i = 0; i < n; i++) { const a = poly[i], b = poly[(i + 1) % n]; area += a[0] * b[1] - b[0] * a[1]; }
        const pts = area >= 0 ? poly : poly.slice().reverse();
        g.poly(pts.map(([x, y]) => [x, y, -hz]), null, [0, 0, -1]);
        g.poly(pts.map(([x, y]) => [x, y, hz]), null, [0, 0, 1]);
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n, a = pts[i], b = pts[j];
            const out = norm([b[1] - a[1], -(b[0] - a[0]), 0]);
            g.poly([[a[0], a[1], -hz], [b[0], b[1], -hz], [b[0], b[1], hz], [a[0], a[1], hz]], null, out);
        }
        return g.done();
    }

    /** Build a closed UV sphere centered at `center` via CM.revolve. */
    function makeSphere(center, radius, segs, rings) {
        const prof = [];
        const rn = Math.max(5, rings || 8);
        for (let k = 0; k <= rn; k++) {
            const a = -Math.PI * 0.5 + (k / rn) * Math.PI;
            prof.push([Math.max(0, Math.cos(a) * radius), Math.sin(a) * radius]);
        }
        const m = CM.revolve(prof, Math.max(8, segs || 12));
        if (center && (center[0] || center[1] || center[2])) {
            CM.transform(m, p => [p[0] + center[0], p[1] + center[1], p[2] + center[2]]);
        }
        return m;
    }

    /** Loft between 3D rings (same length, outward-facing). */
    function loftRings(rings, closeEnds) {
        const g = new CM.Geo();
        const m = rings.length, n = rings[0].length;
        for (let r = 0; r < m - 1; r++) {
            const R0 = rings[r], R1 = rings[r + 1];
            const c0 = R0.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n, a[2] + p[2] / n], [0, 0, 0]);
            for (let i = 0; i < n; i++) {
                const j = (i + 1) % n;
                const p00 = R0[i], p01 = R0[j], p11 = R1[j], p10 = R1[i];
                const mid = scale(add(add(p00, p01), add(p10, p11)), 0.25);
                const out = norm(sub(mid, c0));
                g.poly([p00, p01, p11, p10], null, out);
            }
        }
        if (closeEnds) {
            const R0 = rings[0], R1 = rings[m - 1];
            const c0 = R0.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n, a[2] + p[2] / n], [0, 0, 0]);
            const c1 = R1.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n, a[2] + p[2] / n], [0, 0, 0]);
            const dir = norm(sub(c1, c0));
            g.poly(R0, null, scale(dir, -1));
            g.poly(R1, null, dir);
        }
        return g.done();
    }

    function octRingZ(z, rx, ry, bevel) {
        const b = bevel ?? 0.42;
        return [
            [-rx * (1 - b), ry, z], [rx * (1 - b), ry, z],
            [rx, ry * (1 - b), z], [rx, -ry * (1 - b), z],
            [rx * (1 - b), -ry, z], [-rx * (1 - b), -ry, z],
            [-rx, -ry * (1 - b), z], [-rx, ry * (1 - b), z]
        ];
    }

    /** Add a ring of crisp mechanical bolt lugs around Y axis at radius r, height y. */
    function addBoltRingY(addM, slot, r, y, count, sz) {
        const s = sz || 0.055;
        for (let k = 0; k < count; k++) {
            const a = (k / count) * TAU;
            addM(slot, CM.chamferBox([Math.cos(a) * r, y, Math.sin(a) * r], [s, s * 0.7, s], s * 0.18));
        }
    }

    /** Add a segmented strip of glowing deck windows along X at (y, z). */
    function addWindowStripX(addM, slot, y, z, totalW, h, d, count) {
        const gap = totalW / count;
        const w = gap * 0.68;
        for (let k = 0; k < count; k++) {
            const x = -totalW * 0.5 + (k + 0.5) * gap;
            addM(slot, CM.chamferBox([x, y, z], [w, h, d], Math.min(w, h) * 0.12));
        }
    }

    /**
     * Build local high-detail unit geometry for a block id.
     * Returns `{ main: Mesh[], trim: Mesh[], glass: Mesh[], glow: Mesh[] }`.
     */
    const CACHE = new Map();
    function buildUnit(id) {
        if (CACHE.has(id)) return CACHE.get(id);
        const out = { main: [], trim: [], glass: [], glow: [] };
        const addM = (slot, m) => { if (m && m.index && m.index.length) out[slot].push(m); };

        // ── CORE SHAPES (crisp hard-surface armored primitives) ─────────────
        if (id === 'box') {
            addM('main', CM.chamferBox([0, 0, 0], [0.96, 0.96, 0.96], 0.07));
            // Recessed top/bottom armor seam bands + corner guard pads
            for (const sy of [-0.45, 0.45]) addM('trim', CM.chamferBox([0, sy, 0], [1.0, 0.09, 1.0], 0.02));
            for (const sx of [-0.45, 0.45]) for (const sz of [-0.45, 0.45]) {
                addM('trim', CM.chamferBox([sx, 0, sz], [0.11, 0.88, 0.11], 0.02));
            }
            addM('main', CM.chamferBox([0, 0.48, 0], [0.68, 0.06, 0.68], 0.02));
        } else if (id === 'wedge') {
            addM('main', extrudeX([[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5]], 0.48));
            // Twin armored dorsal reinforcement ribs along slope + side trim plates
            for (const sx of [-0.28, 0.28]) addM('trim', beamBetween([sx, 0.44, -0.44], [sx, -0.44, 0.44], 0.09, 0.07));
            addM('trim', CM.chamferBox([0, 0, -0.47], [0.98, 0.92, 0.07], 0.02));
            addM('trim', CM.chamferBox([0, -0.47, 0], [0.98, 0.07, 0.96], 0.02));
        } else if (id === 'ramp') {
            const pts = [[-0.5, -0.5]];
            for (let k = 0; k <= 12; k++) {
                const t = k / 12;
                pts.push([-0.5 + Math.cos(t * Math.PI * 0.5), -0.5 + Math.sin(t * Math.PI * 0.5)]);
            }
            addM('main', extrudeX(pts, 0.47));
            for (const sx of [-0.47, 0.47]) addM('trim', extrudeX(pts.map(([y, z]) => [y * 0.96, z * 0.96]), 0.035));
            CM.transform(out.trim[0], p => [p[0] - 0.47, p[1], p[2]]);
            CM.transform(out.trim[1], p => [p[0] + 0.47, p[1], p[2]]);
            addM('trim', CM.chamferBox([0, -0.47, 0], [0.98, 0.07, 0.96], 0.02));
        } else if (id === 'cylinder') {
            addM('main', CM.revolve([[0, -0.5], [0.44, -0.5], [0.48, -0.44], [0.48, 0.44], [0.44, 0.5], [0, 0.5]], 32));
            for (const y of [-0.42, 0, 0.42]) addM('trim', CM.revolve([[0.46, y - 0.045], [0.51, y - 0.045], [0.51, y + 0.045], [0.46, y + 0.045]], 32));
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * TAU;
                addM('trim', CM.chamferBox([Math.cos(a) * 0.47, 0, Math.sin(a) * 0.47], [0.06, 0.84, 0.06], 0.015));
            }
        } else if (id === 'cone') {
            addM('main', CM.revolve([[0, -0.5], [0.48, -0.5], [0.48, -0.38], [0.14, 0.36], [0.04, 0.5], [0, 0.5]], 32));
            addM('trim', CM.revolve([[0.45, -0.5], [0.51, -0.5], [0.51, -0.38], [0.45, -0.38]], 32));
            addM('trim', CM.revolve([[0.28, -0.02], [0.33, -0.02], [0.31, 0.06], [0.26, 0.06]], 32));
            addM('glow', CM.revolve([[0, 0.44], [0.07, 0.44], [0.04, 0.51], [0, 0.51]], 16));
        } else if (id === 'sphere') {
            const prof = [];
            for (let k = 0; k <= 16; k++) {
                const a = -Math.PI * 0.5 + (k / 16) * Math.PI;
                prof.push([Math.max(0, Math.cos(a) * 0.49), Math.sin(a) * 0.49]);
            }
            addM('main', CM.revolve(prof, 28, { crease: 0.25 }));
            addM('trim', CM.revolve([[0.47, -0.045], [0.51, -0.045], [0.51, 0.045], [0.47, 0.045]], 28));
        } else if (id === 'dome') {
            const prof = [[0, -0.5]];
            for (let k = 0; k <= 12; k++) {
                const a = (k / 12) * Math.PI * 0.5;
                prof.push([Math.max(0, Math.cos(a) * 0.49), -0.5 + Math.sin(a) * 0.96]);
            }
            addM('main', CM.revolve(prof, 32, { crease: 0.35 }));
            addM('trim', CM.revolve([[0.45, -0.5], [0.52, -0.5], [0.52, -0.38], [0.45, -0.38]], 32));
            addBoltRingY(addM, 'trim', 0.49, -0.36, 8, 0.05);
            addM('trim', CM.revolve([[0, 0.38], [0.16, 0.38], [0.13, 0.50], [0, 0.50]], 18));
        } else if (id === 'torus') {
            const pts = [];
            for (let k = 0; k <= 36; k++) {
                const a = (k / 36) * TAU;
                pts.push([Math.cos(a) * 0.38, 0, Math.sin(a) * 0.38]);
            }
            addM('main', CM.sweep(pts, 0.115, 16, false));
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * TAU;
                addM('trim', CM.chamferBox([Math.cos(a) * 0.38, 0, Math.sin(a) * 0.38], [0.16, 0.28, 0.16], 0.025));
            }
        } else if (id === 'capsule') {
            const prof = [];
            for (let k = 0; k <= 7; k++) {
                const a = -Math.PI * 0.5 + (k / 7) * Math.PI * 0.5;
                prof.push([Math.max(0, Math.cos(a) * 0.46), -0.24 + Math.sin(a) * 0.25]);
            }
            for (let k = 0; k <= 7; k++) {
                const a = (k / 7) * Math.PI * 0.5;
                prof.push([Math.max(0, Math.cos(a) * 0.46), 0.24 + Math.sin(a) * 0.25]);
            }
            addM('main', CM.revolve(prof, 28, { crease: 0.3 }));
            for (const y of [-0.22, 0.22]) addM('trim', CM.revolve([[0.45, y - 0.05], [0.51, y - 0.05], [0.51, y + 0.05], [0.45, y + 0.05]], 28));
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU;
                addM('trim', CM.chamferBox([Math.cos(a) * 0.46, 0, Math.sin(a) * 0.46], [0.06, 0.52, 0.06], 0.015));
            }
            addM('glow', CM.chamferBox([0, 0, 0.47], [0.10, 0.34, 0.05], 0.01));
        } else if (id === 'hex') {
            const poly = [];
            for (let k = 0; k < 6; k++) { const a = (k / 6) * TAU + Math.PI / 6; poly.push([Math.cos(a) * 0.50, Math.sin(a) * 0.50]); }
            addM('main', extrudeXZ(poly, -0.46, 0.46));
            const cap = poly.map(([x, z]) => [x * 0.84, z * 0.84]);
            addM('trim', extrudeXZ(cap, -0.50, -0.44));
            addM('trim', extrudeXZ(cap, 0.44, 0.50));
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * TAU + Math.PI / 6;
                addM('trim', CM.chamferBox([Math.cos(a) * 0.48, 0, Math.sin(a) * 0.48], [0.08, 0.94, 0.08], 0.015));
            }
        } else if (id === 'arch') {
            const segs = 12;
            for (const sx of [-1, 1]) {
                addM('main', CM.chamferBox([sx * 0.38, -0.22, 0], [0.22, 0.56, 0.92], 0.03));
                addM('trim', CM.chamferBox([sx * 0.38, -0.46, 0], [0.28, 0.10, 1.0], 0.02));
            }
            const pts = [];
            for (let k = 0; k <= segs; k++) {
                const a = (k / segs) * Math.PI;
                pts.push([-Math.cos(a) * 0.38, 0.05 + Math.sin(a) * 0.40, 0]);
            }
            for (let k = 0; k < segs; k++) {
                addM('main', beamBetween(pts[k], pts[k + 1], 0.22, 0.88));
                if (k % 3 === 1) {
                    const m = scale(add(pts[k], pts[k + 1]), 0.5);
                    addM('trim', CM.chamferBox([m[0], m[1], 0], [0.26, 0.10, 0.98], 0.02));
                }
            }
            addM('trim', CM.chamferBox([0, 0.45, 0], [0.22, 0.14, 1.0], 0.025));

        // ── HULLS & BULKHEADS (GalCiv III sculptural starship & mech modules) ─
        } else if (id === 'saucer') {
            // Multi-tiered starship saucer with radial armor ribs, segmented deck lights & dorsal/ventral domes
            addM('main', CM.revolve([
                [0, -0.46], [0.16, -0.44], [0.26, -0.32], [0.46, -0.14], [0.50, -0.06],
                [0.50, 0.06], [0.46, 0.14], [0.32, 0.26], [0.22, 0.36], [0.16, 0.48], [0, 0.48]
            ], 36));
            addM('trim', CM.revolve([[0.46, -0.08], [0.52, -0.08], [0.52, 0.08], [0.46, 0.08]], 36));
            addM('trim', CM.revolve([[0.15, 0.34], [0.24, 0.34], [0.21, 0.44], [0.14, 0.44]], 24));
            addM('trim', CM.revolve([[0.28, 0.22], [0.35, 0.22], [0.35, 0.28], [0.28, 0.28]], 32));
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * TAU;
                addM('trim', beamBetween([Math.cos(a) * 0.20, 0.32, Math.sin(a) * 0.20], [Math.cos(a) * 0.47, 0.11, Math.sin(a) * 0.47], 0.045, 0.045));
            }
            for (let k = 0; k < 16; k++) {
                const a = (k / 16) * TAU + TAU / 32;
                addM('glow', CM.chamferBox([Math.cos(a) * 0.37, 0.20, Math.sin(a) * 0.37], [0.055, 0.045, 0.055], 0.01));
            }
            addM('glow', CM.revolve([[0, -0.48], [0.12, -0.48], [0.12, -0.40], [0, -0.40]], 18));
        } else if (id === 'saucer_arc') {
            // Tiered 90° curved saucer hull sector with radial bulkhead ribs & segmented deck lights
            const segs = 14, rIn = 0.14, rOut = 0.94, ox = -0.46, oz = -0.46;
            const makeArc = (r0, r1) => {
                const poly = [];
                for (let k = 0; k <= segs; k++) { const a = (k / segs) * Math.PI * 0.5; poly.push([ox + Math.cos(a) * r1, oz + Math.sin(a) * r1]); }
                for (let k = segs; k >= 0; k--) { const a = (k / segs) * Math.PI * 0.5; poly.push([ox + Math.cos(a) * r0, oz + Math.sin(a) * r0]); }
                return poly;
            };
            addM('main', extrudeXZ(makeArc(rIn, rOut), -0.34, 0.28));
            addM('main', extrudeXZ(makeArc(rIn + 0.10, rOut - 0.18), 0.28, 0.42));
            for (let k = 0; k < segs; k++) {
                const a0 = (k / segs) * Math.PI * 0.5, a1 = ((k + 1) / segs) * Math.PI * 0.5;
                addM('trim', beamBetween([ox + Math.cos(a0) * rOut, 0, oz + Math.sin(a0) * rOut], [ox + Math.cos(a1) * rOut, 0, oz + Math.sin(a1) * rOut], 0.10, 0.56));
                if (k % 2 === 0) {
                    const am = (a0 + a1) * 0.5;
                    addM('glow', CM.chamferBox([ox + Math.cos(am) * (rOut - 0.11), 0.30, oz + Math.sin(am) * (rOut - 0.11)], [0.06, 0.05, 0.06], 0.01));
                }
            }
            for (let k = 0; k <= 4; k++) {
                const a = (k / 4) * Math.PI * 0.5;
                addM('trim', beamBetween([ox + Math.cos(a) * (rIn + 0.04), 0.36, oz + Math.sin(a) * (rIn + 0.04)], [ox + Math.cos(a) * (rOut - 0.04), 0.28, oz + Math.sin(a) * (rOut - 0.04)], 0.05, 0.09));
            }
        } else if (id === 'bridge') {
            // 3-tier armored command bridge with wrap-around segmented glowing windows, armored brow & twin masts
            addM('main', loftRings([
                octRingZ(0, 0.50, 0.50, 0.24).map(([x, z]) => [x, -0.48, z]),
                octRingZ(0, 0.44, 0.44, 0.26).map(([x, z]) => [x, 0.02, z]),
                octRingZ(0, 0.34, 0.34, 0.28).map(([x, z]) => [x, 0.44, z])
            ], true));
            addM('trim', CM.chamferBox([0, -0.44, 0], [1.0, 0.14, 1.0], 0.03));
            addM('trim', CM.chamferBox([0, 0.02, 0], [0.92, 0.08, 0.92], 0.02));
            addM('trim', CM.chamferBox([0, 0.33, 0.12], [0.78, 0.09, 0.74], 0.02));
            addM('glass', CM.chamferBox([0, 0.20, 0.41], [0.64, 0.17, 0.12], 0.02));
            addWindowStripX(addM, 'glow', 0.20, 0.46, 0.56, 0.09, 0.05, 5);
            // Side deck windows + rear radiator louvers + dorsal sensor bar
            for (const sx of [-0.43, 0.43]) addM('glow', CM.chamferBox([sx, -0.18, 0], [0.05, 0.08, 0.48], 0.01));
            for (const sy of [-0.22, -0.08, 0.06]) addM('trim', CM.chamferBox([0, sy, -0.43], [0.54, 0.05, 0.08], 0.01));
            addM('trim', CM.chamferBox([0, 0.45, -0.05], [0.54, 0.09, 0.54], 0.02));
            for (const sx of [-0.14, 0.14]) addM('trim', CM.chamferBox([sx, 0.52, -0.14], [0.04, 0.14, 0.04], 0.008));
        } else if (id === 'stepped_hull') {
            addM('main', CM.chamferBox([0, -0.34, 0], [0.98, 0.32, 0.98], 0.05));
            addM('main', CM.chamferBox([0, 0.00, 0], [0.76, 0.34, 0.76], 0.05));
            addM('main', CM.chamferBox([0, 0.32, 0], [0.50, 0.30, 0.50], 0.04));
            addM('trim', CM.chamferBox([0, -0.17, 0], [0.84, 0.06, 0.84], 0.015));
            addM('trim', CM.chamferBox([0, 0.17, 0], [0.58, 0.06, 0.58], 0.015));
            for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
                addM('trim', beamBetween([sx * 0.46, -0.44, sz * 0.46], [sx * 0.24, 0.44, sz * 0.24], 0.07, 0.07));
            }
            addM('glow', CM.chamferBox([0, 0.48, 0], [0.24, 0.06, 0.24], 0.015));
            for (const sz of [-0.49, 0.49]) addWindowStripX(addM, 'glow', -0.34, sz, 0.62, 0.08, 0.05, 4);
        } else if (id === 'octa_pod') {
            addM('main', loftRings([
                octRingZ(-0.48, 0.38, 0.38, 0.38),
                octRingZ(-0.32, 0.49, 0.49, 0.36),
                octRingZ(0.32, 0.49, 0.49, 0.36),
                octRingZ(0.48, 0.38, 0.38, 0.38)
            ], true));
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            for (const z of [-0.46, 0.46]) {
                addM('trim', CM.revolveOn(F, 0, 0, [[0.22, z - 0.05], [0.36, z - 0.05], [0.36, z + 0.05], [0.22, z + 0.05]], 20, 0.5));
            }
            for (const z of [-0.18, 0.18]) addM('trim', CM.chamferBox([0, 0, z], [1.0, 0.96, 0.07], 0.02));
            addM('glow', CM.chamferBox([0, 0.49, 0], [0.36, 0.05, 0.46], 0.01));
            for (const sx of [-0.49, 0.49]) addM('glow', CM.chamferBox([sx, 0, 0], [0.05, 0.16, 0.46], 0.01));
        } else if (id === 'claw_hull') {
            // Layered armored twin-claw prow with cheek plates, plasma emitter rails & recessed sensor eye
            addM('main', CM.chamferBox([0, 0, -0.26], [0.92, 0.80, 0.48], 0.08));
            addM('trim', CM.chamferBox([0, 0.42, -0.24], [0.46, 0.12, 0.46], 0.03));
            for (const sx of [-1, 1]) {
                const poly = [[sx * 0.16, -0.10], [sx * 0.48, -0.10], [sx * 0.42, 0.50], [sx * 0.24, 0.50]];
                addM('main', extrudeXZ(poly, -0.36, 0.36));
                addM('trim', CM.chamferBox([sx * 0.33, 0.39, 0.18], [0.16, 0.09, 0.54], 0.02));
                addM('trim', CM.chamferBox([sx * 0.47, 0, 0.14], [0.07, 0.44, 0.44], 0.02));
                for (const z of [0.04, 0.20, 0.36]) addM('glow', CM.chamferBox([sx * 0.19, 0, z], [0.06, 0.26, 0.11], 0.01));
            }
            addM('trim', CM.chamferBox([0, 0, -0.02], [0.34, 0.54, 0.16], 0.03));
            addM('glow', CM.chamferBox([0, 0, 0.06], [0.18, 0.22, 0.06], 0.015));
        } else if (id === 'u_rib') {
            const segs = 14;
            const pts = [];
            for (let k = 0; k <= segs; k++) {
                const a = (k / segs) * Math.PI;
                pts.push([-Math.cos(a) * 0.40, -0.18 + Math.sin(a) * 0.56, 0]);
            }
            for (let k = 0; k < segs; k++) {
                addM('main', beamBetween(pts[k], pts[k + 1], 0.19, 0.84));
                if (k % 2 === 0) {
                    const m = scale(add(pts[k], pts[k + 1]), 0.5);
                    addM('trim', CM.chamferBox([m[0], m[1], 0], [0.24, 0.11, 1.0], 0.02));
                }
            }
            for (const sx of [-1, 1]) {
                addM('trim', CM.chamferBox([sx * 0.40, -0.35, 0], [0.26, 0.30, 0.98], 0.03));
                addM('glow', CM.chamferBox([sx * 0.30, -0.34, 0.48], [0.07, 0.18, 0.05], 0.01));
            }
        } else if (id === 'fuselage') {
            // Multi-faceted chined hull with dorsal armor spine, side intake louvers & ventral keel
            addM('main', loftRings([
                octRingZ(-0.50, 0.38, 0.34, 0.30),
                octRingZ(-0.15, 0.49, 0.46, 0.32),
                octRingZ(0.24, 0.42, 0.39, 0.35),
                octRingZ(0.50, 0.16, 0.14, 0.40)
            ], true));
            addM('trim', CM.chamferBox([0, 0.45, -0.06], [0.28, 0.12, 0.68], 0.025));
            addM('trim', CM.chamferBox([0, -0.42, -0.08], [0.16, 0.14, 0.66], 0.02));
            for (const sx of [-0.47, 0.47]) {
                addM('trim', CM.chamferBox([sx, 0.02, -0.08], [0.08, 0.30, 0.46], 0.02));
                for (const z of [-0.22, -0.08, 0.06]) addM('glow', CM.chamferBox([sx * 1.05, 0.04, z], [0.04, 0.09, 0.08], 0.01));
            }
            addM('glow', CM.chamferBox([0, 0.04, 0.49], [0.20, 0.08, 0.06], 0.01));
        } else if (id === 'cargo_bay') {
            addM('main', loftRings([
                octRingZ(-0.50, 0.45, 0.43, 0.30),
                octRingZ(0.50, 0.45, 0.43, 0.30)
            ], true));
            for (const z of [-0.40, -0.20, 0, 0.20, 0.40]) {
                addM('trim', CM.chamferBox([0, 0, z], [1.0, 0.95, 0.075], 0.02));
            }
            for (const sx of [-0.47, 0.47]) {
                addM('trim', CM.chamferBox([sx, 0, 0], [0.07, 0.46, 0.66], 0.02));
                addM('glow', CM.chamferBox([sx * 1.05, 0.16, 0], [0.04, 0.07, 0.48], 0.01));
            }
            addM('trim', CM.chamferBox([0, 0.46, 0], [0.46, 0.08, 0.72], 0.02));
        } else if (id === 'nose_cowl') {
            addM('main', loftRings([
                octRingZ(-0.50, 0.49, 0.46, 0.26),
                octRingZ(0.08, 0.44, 0.38, 0.32),
                octRingZ(0.50, 0.24, 0.18, 0.38)
            ], true));
            addM('trim', CM.chamferBox([0, -0.18, 0.43], [0.36, 0.18, 0.16], 0.02));
            for (const sy of [-0.22, -0.14]) addM('trim', CM.chamferBox([0, sy, 0.50], [0.30, 0.035, 0.06], 0.008));
            addM('trim', CM.chamferBox([0, 0.38, -0.12], [0.30, 0.12, 0.58], 0.025));
            for (const sx of [-0.44, 0.44]) addM('trim', CM.chamferBox([sx, -0.02, -0.14], [0.10, 0.24, 0.44], 0.02));
            addM('glow', CM.chamferBox([0, 0.22, 0.35], [0.34, 0.06, 0.14], 0.01));
        } else if (id === 'chevron') {
            const poly = [[0, 0.50], [0.50, -0.22], [0.42, -0.50], [0, 0.02], [-0.42, -0.50], [-0.50, -0.22]];
            addM('main', extrudeXZ(poly, -0.40, 0.36));
            const inner = [[0, 0.36], [0.34, -0.16], [0.28, -0.34], [0, 0.10], [-0.28, -0.34], [-0.34, -0.16]];
            addM('main', extrudeXZ(inner, 0.36, 0.48));
            addM('trim', CM.chamferBox([0, 0.02, 0.18], [0.20, 1.0, 0.46], 0.03));
            for (const sx of [-1, 1]) {
                addM('trim', beamBetween([0, 0.02, 0.48], [sx * 0.48, 0.02, -0.22], 0.08, 0.86));
                addM('glow', beamBetween([sx * 0.12, 0.42, 0.34], [sx * 0.42, 0.40, -0.16], 0.06, 0.08));
            }
        } else if (id === 'geodesic') {
            const prof = [[0, -0.5]];
            for (let k = 0; k <= 8; k++) {
                const a = (k / 8) * Math.PI * 0.5;
                prof.push([Math.max(0, Math.cos(a) * 0.46), -0.5 + Math.sin(a) * 0.92]);
            }
            addM('glass', CM.revolve(prof, 12, { crease: 1.0 }));
            addM('trim', CM.revolve([[0.43, -0.5], [0.51, -0.5], [0.51, -0.36], [0.43, -0.36]], 12));
            addBoltRingY(addM, 'trim', 0.48, -0.35, 12, 0.045);
            for (let k = 0; k < 12; k++) {
                const a = (k / 12) * TAU, a2 = ((k + 1) / 12) * TAU;
                const p0 = [Math.cos(a) * 0.48, -0.40, Math.sin(a) * 0.48];
                const p1 = [Math.cos(a) * 0.39, 0.02, Math.sin(a) * 0.39];
                const p2 = [Math.cos(a) * 0.22, 0.34, Math.sin(a) * 0.22];
                const p3 = [0, 0.46, 0];
                const q1 = [Math.cos(a2) * 0.39, 0.02, Math.sin(a2) * 0.39];
                const q2 = [Math.cos(a2) * 0.22, 0.34, Math.sin(a2) * 0.22];
                addM('trim', beamBetween(p0, p1, 0.05, 0.05));
                addM('trim', beamBetween(p1, p2, 0.048, 0.048));
                addM('trim', beamBetween(p2, p3, 0.045, 0.045));
                addM('trim', beamBetween(p1, q1, 0.045, 0.045));
                addM('trim', beamBetween(p2, q2, 0.042, 0.042));
            }
            addM('glow', CM.revolve([[0, 0.42], [0.10, 0.42], [0.06, 0.50], [0, 0.50]], 12));

        // ── WINGS & FINS (layered airfoil armor, ribs, hardpoints & nav strips) ─
        } else if (id === 'wing') {
            const poly = [[-0.5, -0.5], [0.5, -0.05], [0.5, 0.35], [-0.5, 0.5]];
            addM('main', extrudeXZ(poly, -0.40, 0.40));
            const inner = [[-0.44, -0.34], [0.36, 0.02], [0.36, 0.26], [-0.44, 0.36]];
            addM('main', extrudeXZ(inner, -0.48, 0.48));
            addM('trim', CM.chamferBox([-0.46, 0, 0], [0.14, 1.0, 0.96], 0.02));
            addM('trim', beamBetween([-0.46, 0, 0.48], [0.48, 0, 0.34], 0.10, 0.92));
            addM('trim', CM.chamferBox([0.06, -0.46, 0.12], [0.10, 0.24, 0.42], 0.02));
            addM('glow', CM.chamferBox([0.48, 0, 0.15], [0.07, 0.42, 0.36], 0.01));
        } else if (id === 'fin') {
            const poly = [[-0.5, -0.5], [0.5, -0.45], [0.5, 0.18], [-0.5, 0.5]];
            addM('main', extrudeX(poly, 0.38));
            addM('main', extrudeX([[-0.38, -0.36], [0.34, -0.34], [0.34, 0.08], [-0.38, 0.34]], 0.48));
            addM('trim', CM.chamferBox([0, -0.47, 0], [0.96, 0.10, 0.98], 0.02));
            addM('trim', beamBetween([0, -0.46, 0.48], [0, 0.48, 0.16], 0.88, 0.10));
            addM('glow', CM.chamferBox([0, 0.46, -0.14], [0.56, 0.09, 0.52], 0.01));
        } else if (id === 'scythe_wing') {
            const poly = [[-0.50, -0.46], [-0.08, -0.34], [0.34, 0.04], [0.50, 0.50], [0.22, 0.24], [-0.14, 0.16], [-0.50, 0.40]];
            addM('main', extrudeXZ(poly, -0.40, 0.40));
            const plate = [[-0.44, -0.32], [-0.06, -0.22], [0.24, 0.06], [0.14, 0.16], [-0.16, 0.10], [-0.44, 0.28]];
            addM('main', extrudeXZ(plate, -0.48, 0.48));
            addM('trim', CM.chamferBox([-0.46, 0, -0.02], [0.14, 1.0, 0.86], 0.02));
            addM('trim', beamBetween([-0.44, 0, -0.38], [0.28, 0, 0.06], 0.08, 0.94));
            addM('glow', extrudeXZ([[-0.06, -0.34], [0.34, 0.04], [0.49, 0.48], [0.40, 0.42], [0.26, 0.06], [-0.10, -0.26]], -0.48, 0.48));
        } else if (id === 'delta_wing') {
            const poly = [[-0.50, -0.50], [0.50, -0.46], [0.44, -0.22], [-0.50, 0.50]];
            addM('main', extrudeXZ(poly, -0.38, 0.38));
            addM('main', extrudeXZ([[-0.42, -0.38], [0.30, -0.36], [0.24, -0.18], [-0.42, 0.32]], -0.48, 0.48));
            addM('trim', beamBetween([-0.46, 0, 0.46], [0.46, 0, -0.26], 0.12, 0.95));
            addM('trim', CM.chamferBox([-0.47, 0, 0], [0.12, 1.0, 0.96], 0.02));
            addM('glow', CM.chamferBox([0.46, 0, -0.35], [0.09, 0.42, 0.24], 0.01));
        } else if (id === 'v_wing') {
            addM('trim', CM.chamferBox([-0.42, 0, 0], [0.22, 0.30, 0.94], 0.03));
            for (const sy of [-1, 1]) {
                addM('main', beamBetween([-0.38, sy * 0.06, 0], [0.46, sy * 0.44, -0.06], 0.86, 0.12));
                addM('trim', beamBetween([-0.36, sy * 0.06, 0.36], [0.44, sy * 0.44, 0.28], 0.10, 0.16));
                addM('trim', beamBetween([-0.24, sy * 0.12, 0], [0.28, sy * 0.36, -0.04], 0.56, 0.15));
                addM('glow', CM.chamferBox([0.46, sy * 0.44, -0.06], [0.08, 0.12, 0.54], 0.01));
            }
        } else if (id === 'crescent_wing') {
            const pts = [];
            for (let k = 0; k <= 10; k++) {
                const t = k / 10;
                pts.push([-0.50 + t * 1.0, -0.44 + Math.sin(t * Math.PI * 0.65) * 0.88]);
            }
            for (let k = 10; k >= 0; k--) {
                const t = k / 10;
                pts.push([-0.50 + t * 0.96, -0.44 + Math.sin(t * Math.PI * 0.65) * 0.88 - (1 - t * 0.68) * 0.38]);
            }
            addM('main', extrudeXZ(pts, -0.40, 0.40));
            addM('trim', CM.chamferBox([-0.46, 0, -0.22], [0.14, 1.0, 0.54], 0.02));
            for (const x of [-0.15, 0.15]) addM('trim', CM.chamferBox([x, 0, -0.02 + x * 0.6], [0.07, 0.94, 0.30], 0.015));
            addM('glow', CM.chamferBox([0.46, 0, 0.32], [0.10, 0.42, 0.16], 0.01));
        } else if (id === 'pylon') {
            addM('main', extrudeXZ([[-0.50, -0.46], [0.50, -0.30], [0.50, 0.30], [-0.50, 0.46]], -0.40, 0.40));
            for (const x of [-0.30, 0, 0.30]) addM('trim', CM.chamferBox([x, 0, 0], [0.10, 1.0, 0.78 - Math.abs(x) * 0.25], 0.02));
            addM('glow', CM.chamferBox([0, 0, 0.38], [0.58, 0.28, 0.06], 0.01));

        // ── VEHICLE & DRIVE (detailed tires, cleats, framed canopies, armor) ─
        } else if (id === 'wheel') {
            const F = CM.frame([0, 0, 0], [0, 0, -1], [0, 1, 0]);
            addM('main', CM.revolveOn(F, 0, 0, [[0.29, -0.44], [0.40, -0.50], [0.49, -0.38], [0.49, 0.38], [0.40, 0.50], [0.29, 0.44], [0.29, -0.44]], 36, 0.5));
            // 20 deep tread blocks around circumference
            for (let k = 0; k < 20; k++) {
                const a = (k / 20) * TAU;
                const lug = CM.chamferBox([0, Math.cos(a) * 0.49, Math.sin(a) * 0.49], [0.78, 0.055, 0.07], 0.01);
                const pt = CM.pitch(a, [0, Math.cos(a) * 0.49, Math.sin(a) * 0.49]);
                CM.transform(lug, pt.point, pt.normal);
                addM('main', lug);
            }
            // Sculpted outer rim lip, recessed inner dish, 6 spokes & 6 lug nuts
            addM('trim', CM.revolveOn(F, 0, 0, [[0.26, -0.42], [0.33, -0.42], [0.33, 0.42], [0.26, 0.42], [0.26, -0.42]], 24, 0.5));
            addM('trim', CM.revolveOn(F, 0, 0, [[0, -0.26], [0.28, -0.26], [0.28, 0.26], [0, 0.26]], 20, 0.5));
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * TAU;
                addM('trim', beamBetween([0, 0, 0], [0, Math.cos(a) * 0.30, Math.sin(a) * 0.30], 0.36, 0.075));
                addM('trim', CM.chamferBox([0, Math.cos(a) * 0.11, Math.sin(a) * 0.11], [0.44, 0.04, 0.04], 0.008));
            }
            addM('trim', CM.revolveOn(F, 0, 0, [[0, -0.46], [0.09, -0.46], [0.09, 0.46], [0, 0.46]], 14, 0.5));
        } else if (id === 'track') {
            const pts = [];
            for (let k = 0; k <= 10; k++) { const a = -Math.PI * 0.5 + (k / 10) * Math.PI; pts.push([Math.sin(a) * 0.36, 0.34 + Math.cos(a) * 0.15]); }
            for (let k = 0; k <= 10; k++) { const a = Math.PI * 0.5 + (k / 10) * Math.PI; pts.push([Math.sin(a) * 0.36, -0.34 + Math.cos(a) * 0.15]); }
            addM('main', extrudeX(pts, 0.44));
            // Individual track tread cleats along bottom & top runs
            for (let k = -4; k <= 4; k++) {
                addM('main', CM.chamferBox([0, -0.37, k * 0.085], [0.92, 0.05, 0.045], 0.008));
                addM('main', CM.chamferBox([0, 0.37, k * 0.085], [0.92, 0.05, 0.045], 0.008));
            }
            // Layered armored mudguard skirt with 3 bolted plate segments
            addM('trim', CM.chamferBox([0, 0.25, 0], [1.0, 0.34, 0.96], 0.04));
            for (const rz of [-0.30, 0, 0.30]) addM('trim', CM.chamferBox([0, 0.26, rz], [1.04, 0.24, 0.24], 0.025));
            const F = CM.frame([0, 0, 0], [0, 0, -1], [0, 1, 0]);
            for (const rz of [-0.34, -0.17, 0, 0.17, 0.34]) {
                const w = CM.revolveOn(F, 0, 0, [[0, -0.49], [0.19, -0.49], [0.19, 0.49], [0, 0.49]], 16, 0.5);
                CM.transform(w, p => [p[0], p[1] - 0.15, p[2] + rz]);
                addM('trim', w);
            }
        } else if (id === 'cockpit') {
            const pts = [[-0.5, -0.5], [0.42, -0.38], [0.5, -0.05], [0.28, 0.32], [-0.5, 0.5]];
            addM('glass', extrudeX(pts, 0.45));
            addM('trim', CM.chamferBox([0, -0.43, 0], [1.0, 0.15, 1.0], 0.03));
            // Multi-pane canopy frame arches + rear headrest + glowing pilot HUD console inside
            addM('trim', beamBetween([0, 0.48, -0.06], [0, 0.28, 0.35], 0.075, 0.075));
            for (const sx of [-0.45, 0.45]) addM('trim', beamBetween([sx, -0.36, 0.42], [sx * 0.92, 0.46, -0.08], 0.06, 0.07));
            addM('trim', CM.chamferBox([0, 0.16, -0.44], [0.84, 0.54, 0.14], 0.03));
            addM('glow', CM.chamferBox([0, -0.14, 0.22], [0.46, 0.14, 0.12], 0.015));
        } else if (id === 'armor') {
            addM('main', CM.chamferBox([0, 0, -0.06], [1.0, 1.0, 0.72], 0.10));
            // Reactive armor composite tiles + 6 hex bolts
            for (const sx of [-0.24, 0.24]) for (const sy of [-0.22, 0.22]) {
                addM('main', CM.chamferBox([sx, sy, 0.34], [0.40, 0.36, 0.20], 0.04));
            }
            for (const sx of [-0.40, 0, 0.40]) for (const sy of [-0.40, 0.40]) {
                addM('trim', CM.chamferBox([sx, sy, 0.42], [0.08, 0.08, 0.10], 0.015));
            }
        } else if (id === 'strut') {
            addM('trim', CM.revolve([[0, -0.5], [0.46, -0.5], [0.46, -0.04], [0, -0.04]], 20));
            addM('trim', CM.revolve([[0.42, -0.14], [0.51, -0.14], [0.51, -0.04], [0.42, -0.04]], 20));
            addM('main', CM.revolve([[0, -0.04], [0.27, -0.04], [0.27, 0.44], [0, 0.44]], 20));
            addM('trim', CM.chamferBox([0, 0.46, 0], [0.58, 0.09, 0.58], 0.02));
            addM('trim', CM.chamferBox([0, -0.46, 0], [0.64, 0.09, 0.64], 0.02));
            addM('trim', beamBetween([0.36, -0.42, 0], [0.36, 0.0, 0], 0.08, 0.08));
        } else if (id === 'exhaust') {
            addM('main', CM.sweep([[0, -0.5, 0.22], [0, 0.18, 0.22], [0, 0.42, 0.02], [0, 0.48, -0.32]], 0.22, 16, true));
            // Perforated heat shield jacket + mounting clamps
            for (const y of [-0.30, -0.14, 0.02, 0.16]) {
                addM('trim', CM.revolve([[0.21, y - 0.035], [0.30, y - 0.035], [0.30, y + 0.035], [0.21, y + 0.035]], 16));
            }
            addM('trim', CM.chamferBox([0, -0.10, 0.42], [0.36, 0.54, 0.10], 0.02));
        } else if (id === 'bumper') {
            // Heavy armored off-road/combat bullbar with angled skid plate, brush-guard hoops, tow shackles & recessed fog lamps
            addM('main', CM.chamferBox([0, -0.10, -0.02], [1.0, 0.44, 0.54], 0.06));
            addM('trim', beamBetween([0, -0.44, 0.34], [0, -0.20, -0.28], 0.72, 0.10));
            addM('trim', CM.chamferBox([0, 0.30, 0.14], [0.84, 0.10, 0.14], 0.025));
            addM('trim', CM.chamferBox([0, 0.06, 0.24], [0.92, 0.08, 0.12], 0.02));
            for (const sx of [-0.42, -0.22, 0.22, 0.42]) {
                addM('trim', beamBetween([sx, -0.22, 0.22], [sx * 0.92, 0.32, 0.12], 0.08, 0.12));
            }
            // Central winch drum + twin tow shackles + inset fog lamps
            const F = CM.frame([0, 0, 0], [0, 0, -1], [0, 1, 0]);
            addM('trim', CM.revolveOn(F, 0, -0.10, [[0, -0.16], [0.11, -0.16], [0.11, 0.16], [0, 0.16]], 14, 0.5));
            for (const sx of [-0.30, 0.30]) {
                addM('trim', CM.chamferBox([sx, -0.26, 0.28], [0.09, 0.14, 0.14], 0.02));
                addM('trim', CM.chamferBox([sx, -0.04, 0.26], [0.18, 0.14, 0.08], 0.015));
                addM('glow', CM.chamferBox([sx, -0.04, 0.30], [0.13, 0.09, 0.05], 0.01));
            }
        } else if (id === 'hover_pad') {
            addM('main', CM.revolve([[0.32, -0.44], [0.50, -0.44], [0.46, 0.18], [0.32, 0.44], [0, 0.44], [0, 0.10], [0.32, 0.10], [0.32, -0.44]], 28));
            addM('trim', CM.revolve([[0.44, -0.48], [0.52, -0.48], [0.52, -0.26], [0.44, -0.26]], 28));
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * TAU;
                addM('trim', beamBetween([Math.cos(a) * 0.22, 0.40, Math.sin(a) * 0.22], [Math.cos(a) * 0.48, 0.10, Math.sin(a) * 0.48], 0.06, 0.08));
            }
            addM('glow', CM.revolve([[0, -0.32], [0.30, -0.32], [0.28, -0.02], [0, -0.02]], 20));

        // ── THRUSTERS & ENERGY (actuators, coils, stator vanes, cages) ──────
        } else if (id === 'thruster') {
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('main', CM.revolveOn(F, 0, 0, [[0, -0.10], [0.28, -0.10], [0.40, -0.50], [0.48, -0.46], [0.34, 0.0], [0.42, 0.20], [0.36, 0.50], [0, 0.50]], 28, 0.5));
            for (const z of [0.12, 0.30]) addM('trim', CM.revolveOn(F, 0, 0, [[0.34, z - 0.05], [0.46, z - 0.05], [0.46, z + 0.05], [0.34, z + 0.05]], 28, 0.5));
            // 8 external thrust-vectoring actuator pistons around nozzle bell
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * TAU;
                addM('trim', beamBetween([Math.cos(a) * 0.42, Math.sin(a) * 0.42, 0.18], [Math.cos(a) * 0.46, Math.sin(a) * 0.46, -0.38], 0.055, 0.055));
            }
            addM('glow', CM.revolveOn(F, 0, 0, [[0, -0.36], [0.24, -0.36], [0.27, -0.12], [0, -0.12]], 20, 0.5));
        } else if (id === 'quad_thruster') {
            addM('main', CM.chamferBox([0, 0, 0.18], [0.96, 0.94, 0.58], 0.08));
            for (const y of [-0.26, 0, 0.26]) addM('trim', CM.chamferBox([0, y, 0.49], [0.80, 0.08, 0.06], 0.015));
            addM('trim', CM.chamferBox([0, 0, 0.18], [1.02, 0.11, 0.54], 0.02));
            addM('trim', CM.chamferBox([0, 0, 0.18], [0.11, 1.0, 0.54], 0.02));
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            for (const sx of [-0.24, 0.24]) for (const sy of [-0.22, 0.22]) {
                const bell = CM.revolveOn(F, 0, 0, [[0, -0.18], [0.12, -0.18], [0.16, -0.50], [0.21, -0.48], [0.16, -0.05], [0, -0.05]], 18, 0.5);
                CM.transform(bell, p => [p[0] + sx, p[1] + sy, p[2]]);
                addM('trim', bell);
                const gl = CM.revolveOn(F, 0, 0, [[0, -0.38], [0.11, -0.38], [0.13, -0.20], [0, -0.20]], 14, 0.5);
                CM.transform(gl, p => [p[0] + sx, p[1] + sy, p[2]]);
                addM('glow', gl);
            }
        } else if (id === 'ion_ring') {
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('main', CM.revolveOn(F, 0, 0, [[0.34, -0.46], [0.50, -0.38], [0.50, 0.38], [0.34, 0.46], [0.34, -0.46]], 32, 0.5));
            addM('glow', CM.revolveOn(F, 0, 0, [[0.28, -0.28], [0.35, -0.28], [0.35, 0.28], [0.28, 0.28], [0.28, -0.28]], 32, 0.5));
            for (let k = 0; k < 12; k++) {
                const a = (k / 12) * TAU;
                addM('trim', CM.chamferBox([Math.cos(a) * 0.47, Math.sin(a) * 0.47, 0], [0.09, 0.09, 0.96], 0.018));
                if (k % 3 === 0) addM('trim', beamBetween([Math.cos(a) * 0.30, Math.sin(a) * 0.30, 0], [Math.cos(a) * 0.48, Math.sin(a) * 0.48, 0], 0.06, 0.72));
            }
        } else if (id === 'warp_nacelle') {
            // Detailed starship warp nacelle: caged Bussard nose, 6 segmented glowing field coils, radiator fins
            addM('main', loftRings([
                octRingZ(-0.50, 0.26, 0.28, 0.35),
                octRingZ(-0.34, 0.45, 0.47, 0.34),
                octRingZ(0.32, 0.45, 0.47, 0.34),
                octRingZ(0.45, 0.36, 0.38, 0.38)
            ], true));
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('glow', CM.revolveOn(F, 0, 0, [[0, 0.42], [0.32, 0.42], [0.20, 0.52], [0, 0.52]], 20, 0.5));
            addM('trim', CM.revolveOn(F, 0, 0, [[0.30, 0.38], [0.40, 0.38], [0.40, 0.45], [0.30, 0.45]], 20, 0.5));
            for (const z of [-0.28, -0.14, 0, 0.14, 0.28]) addM('trim', CM.chamferBox([0, 0, z], [0.98, 1.0, 0.055], 0.012));
            for (const sx of [-0.46, 0.46]) for (const z of [-0.21, -0.07, 0.07, 0.21]) {
                addM('glow', CM.chamferBox([sx, 0, z], [0.06, 0.24, 0.09], 0.01));
            }
            addM('trim', CM.chamferBox([0, 0.48, -0.04], [0.16, 0.10, 0.66], 0.02));
            addM('glow', CM.revolveOn(F, 0, 0, [[0, -0.51], [0.18, -0.51], [0.22, -0.44], [0, -0.44]], 14, 0.5));
        } else if (id === 'core') {
            for (const y of [-0.24, 0, 0.24]) addM('main', CM.revolve([[0, y - 0.10], [0.34, y - 0.10], [0.34, y + 0.10], [0, y + 0.10]], 20));
            for (const y of [-0.44, -0.12, 0.12, 0.44]) addM('trim', CM.revolve([[0.28, y - 0.04], [0.48, y - 0.04], [0.48, y + 0.04], [0.28, y + 0.04]], 20));
            for (const y of [-0.46, 0.46]) addM('trim', CM.revolve([[0, y - 0.04], [0.48, y - 0.04], [0.48, y + 0.04], [0, y + 0.04]], 20));
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * TAU;
                addM('trim', beamBetween([Math.cos(a) * 0.44, -0.44, Math.sin(a) * 0.44], [Math.cos(a) * 0.44, 0.44, Math.sin(a) * 0.44], 0.075, 0.075));
            }
        } else if (id === 'plasma_pad') {
            addM('trim', CM.revolve([[0, -0.48], [0.50, -0.48], [0.48, 0.12], [0.36, 0.24], [0, 0.24]], 28));
            addBoltRingY(addM, 'trim', 0.45, 0.14, 8, 0.06);
            const prof = [[0, 0.14]];
            for (let k = 0; k <= 8; k++) {
                const a = (k / 8) * Math.PI * 0.5;
                prof.push([Math.max(0, Math.cos(a) * 0.37), 0.14 + Math.sin(a) * 0.34]);
            }
            addM('main', CM.revolve(prof, 28));
        } else if (id === 'light_bar') {
            // Armored multi-cell LED light bar with ribbed cooling fins, end mounting brackets & recessed lens dividers
            addM('trim', CM.chamferBox([0, -0.20, 0], [0.96, 0.44, 0.98], 0.06));
            for (const sz of [-0.46, 0.46]) addM('trim', CM.chamferBox([0, -0.08, sz], [1.02, 0.62, 0.09], 0.02));
            for (let k = -2; k <= 2; k++) {
                addM('trim', CM.chamferBox([0, 0.12, k * 0.20], [1.0, 0.38, 0.055], 0.012));
                addM('trim', CM.chamferBox([0, -0.42, k * 0.18], [0.76, 0.08, 0.06], 0.01));
            }
            addM('main', CM.chamferBox([0, 0.22, 0], [0.78, 0.42, 0.88], 0.04));
        } else if (id === 'lamp') {
            // Rugged floodlight / headlamp pod with recessed reflector bezel, protective guard grille & cooling ribs
            addM('trim', CM.chamferBox([0, 0, -0.14], [0.98, 0.96, 0.68], 0.09));
            for (const sx of [-0.47, 0.47]) addM('trim', CM.chamferBox([sx, 0, 0.22], [0.10, 0.92, 0.28], 0.02));
            for (const sy of [-0.45, 0.45]) addM('trim', CM.chamferBox([0, sy, 0.22], [0.94, 0.10, 0.28], 0.02));
            addM('main', CM.chamferBox([0, 0, 0.28], [0.78, 0.74, 0.16], 0.03));
            for (const y of [-0.22, 0, 0.22]) addM('trim', CM.chamferBox([0, y, 0.39], [0.86, 0.045, 0.05], 0.008));
            for (const x of [-0.24, 0.24]) addM('trim', CM.chamferBox([x, 0, 0.39], [0.045, 0.82, 0.05], 0.008));

        // ── WEAPONS & TECH ──────────────────────────────────────────────────
        } else if (id === 'turret') {
            // Chamfered armored turret cupola, commander hatch, optical rangefinder, fluted barrels + muzzle brakes
            addM('main', CM.chamferBox([0, 0, -0.18], [0.94, 0.76, 0.62], 0.10));
            addM('trim', CM.revolve([[0, -0.5], [0.46, -0.5], [0.46, -0.38], [0, -0.38]], 24));
            addM('trim', CM.revolve([[0, 0.38], [0.24, 0.38], [0.22, 0.48], [0, 0.48]], 16));
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            for (const sx of [-0.19, 0.19]) {
                const jacket = CM.revolveOn(F, 0, 0, [[0, 0.06], [0.105, 0.06], [0.095, 0.24], [0, 0.24]], 14, 0.5);
                CM.transform(jacket, p => [p[0] + sx, p[1] + 0.03, p[2]]);
                addM('trim', jacket);
                const barrel = CM.revolveOn(F, 0, 0, [[0, 0.22], [0.068, 0.22], [0.058, 0.46], [0.085, 0.46], [0.085, 0.50], [0, 0.50]], 14, 0.5);
                CM.transform(barrel, p => [p[0] + sx, p[1] + 0.03, p[2]]);
                addM('trim', barrel);
            }
            addM('trim', CM.chamferBox([0.32, 0.30, 0.04], [0.20, 0.18, 0.26], 0.025));
            addM('glow', CM.chamferBox([0.32, 0.30, 0.18], [0.12, 0.10, 0.05], 0.01));
        } else if (id === 'railgun') {
            addM('main', CM.chamferBox([0, 0, -0.28], [0.96, 0.88, 0.44], 0.08));
            addM('trim', CM.chamferBox([0, -0.36, -0.02], [0.52, 0.24, 0.54], 0.04));
            for (const sx of [-0.27, 0.27]) addM('trim', CM.chamferBox([sx, 0, 0.18], [0.22, 0.52, 0.64], 0.03));
            addM('glow', CM.chamferBox([0, 0, 0.18], [0.15, 0.18, 0.62], 0.01));
            for (const z of [-0.04, 0.10, 0.24, 0.38]) {
                addM('trim', CM.chamferBox([0, 0, z], [0.84, 0.66, 0.055], 0.012));
                addM('glow', CM.chamferBox([0, 0.34, z], [0.32, 0.05, 0.04], 0.008));
            }
        } else if (id === 'panel') {
            addM('main', CM.chamferBox([0, 0, -0.10], [1.0, 1.0, 0.72], 0.06));
            addM('trim', CM.chamferBox([0, -0.26, 0.30], [0.88, 0.34, 0.28], 0.04));
            addM('trim', CM.chamferBox([0, 0.22, 0.24], [0.84, 0.48, 0.10], 0.02));
            addM('glow', CM.chamferBox([0, 0.22, 0.30], [0.74, 0.38, 0.04], 0.01));
            for (let k = -2; k <= 2; k++) {
                addM('trim', CM.chamferBox([k * 0.14, -0.16, 0.45], [0.09, 0.06, 0.06], 0.01));
                addM('glow', CM.chamferBox([k * 0.14, -0.30, 0.45], [0.06, 0.04, 0.04], 0.008));
            }
        } else if (id === 'screen') {
            addM('trim', CM.chamferBox([0, 0, -0.12], [1.0, 1.0, 0.65], 0.05));
            addM('trim', CM.chamferBox([0, 0.48, 0.10], [1.0, 0.08, 0.46], 0.015));
            addM('main', CM.chamferBox([0, 0, 0.26], [0.88, 0.84, 0.14], 0.01));
            for (const sx of [-0.46, 0.46]) addM('trim', CM.chamferBox([sx, 0, 0.16], [0.08, 0.96, 0.36], 0.015));
        } else if (id === 'monitor_arm') {
            // Widescreen display mounted on an articulated dual-joint gas-spring desk clamp monitor arm
            out.glowColor = '#4cf2ff';
            // Monitor chassis, rear VESA hub, cooling vents, thin bezel & recessed screen ('main' = display)
            addM('trim', CM.chamferBox([0, 0.22, 0.19], [0.96, 0.54, 0.075], 0.022));
            addM('trim', CM.chamferBox([0, 0.22, 0.145], [0.58, 0.34, 0.05], 0.02));
            addM('trim', CM.chamferBox([0, 0.22, 0.105], [0.22, 0.22, 0.045], 0.012)); // VESA 100mm plate
            addM('main', CM.chamferBox([0, 0.23, 0.235], [0.88, 0.45, 0.025], 0.004));
            addM('trim', CM.chamferBox([0, 0.475, 0.235], [0.96, 0.036, 0.04], 0.008));
            addM('trim', CM.chamferBox([0, -0.025, 0.235], [0.96, 0.055, 0.042], 0.009));
            for (const sx of [-0.46, 0.46]) addM('trim', CM.chamferBox([sx, 0.225, 0.235], [0.04, 0.52, 0.04], 0.008));
            addM('glow', CM.chamferBox([0.36, -0.025, 0.258], [0.06, 0.018, 0.014], 0.004));
            // VESA swivel ball joint & sweeping side-articulated dual-segment gas-spring arm
            addM('trim', makeSphere([0, 0.22, 0.06], 0.058, 12, 8));
            const jUpper = [0, 0.20, 0.04], jElbow = [0.24, -0.02, -0.18], jBase = [-0.14, -0.34, -0.34];
            addM('trim', beamBetween(jElbow, jUpper, 0.088, 0.072));
            addM('trim', beamBetween([0.21, -0.07, -0.15], [0.02, 0.13, 0.03], 0.044, 0.044)); // gas spring piston
            // Elbow pivot knuckle cylinder
            const elbowCyl = CM.revolve([[0, -0.058], [0.068, -0.058], [0.068, 0.058], [0, 0.058]], 14);
            CM.transform(elbowCyl, p => [p[0] + 0.24, p[1] - 0.02, p[2] - 0.18]);
            addM('trim', elbowCyl);
            // Lower arm boom + cable clips
            addM('trim', beamBetween(jBase, jElbow, 0.095, 0.075));
            addM('trim', CM.chamferBox([0.05, -0.18, -0.26], [0.075, 0.055, 0.09], 0.01));
            // Heavy C-clamp desk mount + vertical post + lower jaw
            const post = CM.revolve([[0, -0.44], [0.070, -0.44], [0.064, -0.28], [0, -0.28]], 14);
            CM.transform(post, p => [p[0] - 0.14, p[1], p[2] - 0.34]);
            addM('trim', post);
            addM('trim', CM.chamferBox([-0.14, -0.43, -0.31], [0.22, 0.045, 0.22], 0.012)); // upper clamp jaw
            addM('trim', CM.chamferBox([-0.14, -0.47, -0.40], [0.20, 0.10, 0.05], 0.01));   // C-clamp spine
            addM('trim', CM.chamferBox([-0.14, -0.48, -0.32], [0.16, 0.032, 0.16], 0.008)); // lower clamp foot
        } else if (id === 'desktop_monitor') {
            // Sleek widescreen desktop monitor on angled ergonomic V-base stand
            out.glowColor = '#56f2ff';
            addM('trim', CM.chamferBox([0, 0.16, 0.04], [0.96, 0.58, 0.08], 0.022));
            addM('trim', CM.chamferBox([0, 0.16, -0.01], [0.58, 0.34, 0.055], 0.02));
            addM('main', CM.chamferBox([0, 0.175, 0.09], [0.89, 0.49, 0.025], 0.004));
            addM('trim', CM.chamferBox([0, 0.435, 0.09], [0.96, 0.035, 0.04], 0.008));
            addM('trim', CM.chamferBox([0, -0.105, 0.09], [0.96, 0.06, 0.045], 0.01));
            for (const sx of [-0.46, 0.46]) addM('trim', CM.chamferBox([sx, 0.165, 0.09], [0.04, 0.56, 0.04], 0.008));
            addM('glow', CM.chamferBox([0.38, -0.105, 0.115], [0.055, 0.018, 0.012], 0.004));
            // Neck column + VESA hinge + angled V-stand feet
            addM('trim', CM.chamferBox([0, 0.14, -0.05], [0.18, 0.16, 0.05], 0.012));
            addM('trim', beamBetween([0, -0.43, -0.14], [0, 0.14, -0.06], 0.13, 0.07));
            addM('trim', CM.chamferBox([0, -0.45, -0.12], [0.24, 0.045, 0.14], 0.012));
            for (const sx of [-1, 1]) {
                addM('trim', beamBetween([sx * 0.06, -0.46, -0.14], [sx * 0.38, -0.47, 0.14], 0.08, 0.04));
            }
        } else if (id === 'crt_monitor') {
            // Chunky retro CRT monitor / TV with deep tapered cathode housing, recessed glass tube, dials & speaker grille
            out.glowColor = '#5cf5a8';
            // Front cabinet housing + lofted tapered cathode-ray rear shell
            addM('trim', CM.chamferBox([0, 0.04, 0.16], [0.94, 0.78, 0.44], 0.05));
            const crtRings = [
                [[-0.42, 0.36, -0.02], [0.42, 0.36, -0.02], [0.42, -0.28, -0.02], [-0.42, -0.28, -0.02]],
                [[-0.36, 0.30, -0.26], [0.36, 0.30, -0.26], [0.36, -0.22, -0.26], [-0.36, -0.22, -0.26]],
                [[-0.24, 0.20, -0.46], [0.24, 0.20, -0.46], [0.24, -0.14, -0.46], [-0.24, -0.14, -0.46]]
            ];
            addM('trim', loftRings(crtRings, true));
            for (let k = -2; k <= 2; k++) {
                addM('trim', CM.chamferBox([k * 0.12, 0.42, 0.08], [0.06, 0.03, 0.22], 0.008));
            }
            // Recessed screen frame & slightly bulged CRT display face ('main')
            addM('main', CM.chamferBox([-0.08, 0.05, 0.385], [0.64, 0.56, 0.06], 0.024));
            addM('trim', CM.chamferBox([-0.08, 0.37, 0.385], [0.72, 0.06, 0.075], 0.015));
            addM('trim', CM.chamferBox([-0.08, -0.27, 0.385], [0.72, 0.07, 0.075], 0.015));
            addM('trim', CM.chamferBox([-0.43, 0.05, 0.385], [0.07, 0.70, 0.075], 0.015));
            // Right-hand control strip: twin rotary dials, speaker grille slats & power LED
            const FZ = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('trim', CM.revolveOn(FZ, 0.34, 0.24, [[0, 0.36], [0.062, 0.36], [0.054, 0.44], [0, 0.44]], 14, 0.5));
            addM('trim', CM.revolveOn(FZ, 0.34, 0.08, [[0, 0.36], [0.062, 0.36], [0.054, 0.44], [0, 0.44]], 14, 0.5));
            for (let k = 0; k < 4; k++) {
                addM('trim', CM.chamferBox([0.34, -0.06 - k * 0.042, 0.39], [0.13, 0.016, 0.03], 0.004));
            }
            addM('glow', CM.chamferBox([0.34, -0.27, 0.40], [0.07, 0.032, 0.02], 0.006));
            // Swivel plinth pedestal base
            addM('trim', CM.revolve([[0, -0.46], [0.34, -0.46], [0.30, -0.39], [0.18, -0.34], [0, -0.34]], 18));
        } else if (id === 'keyboard_deck') {
            // Angled mechanical keyboard with beveled aluminum case, sculpted keycap rows & indicator LEDs
            out.glowColor = '#4cf2a8';
            // extrudeX takes [y, z] pairs: flat bottom at y=-0.38, sloped typing deck rising toward back z=-0.42
            const kProf = [[-0.38, -0.44], [-0.38, 0.44], [-0.04, 0.44], [0.20, -0.44]];
            addM('main', extrudeX(kProf, 0.48));
            // Rubber feet & rear cable grommet
            for (const sx of [-0.40, 0.40]) for (const sz of [-0.36, 0.36]) {
                addM('trim', CM.chamferBox([sx, -0.42, sz], [0.12, 0.08, 0.10], 0.015));
            }
            // 4 stepped keycap banks + spacebar row sitting flush atop the sloped deck
            for (let row = 0; row < 4; row++) {
                const t = row / 3;
                const z = -0.28 + t * 0.44;
                const deckY = 0.16 - ((z + 0.44) / 0.88) * 0.24;
                addM('trim', CM.chamferBox([-0.14, deckY + 0.10, z], [0.60, 0.15, 0.11], 0.02));
                addM('trim', CM.chamferBox([0.31, deckY + 0.10, z], [0.22, 0.15, 0.11], 0.02));
            }
            addM('trim', CM.chamferBox([-0.14, 0.06, 0.30], [0.44, 0.14, 0.11], 0.02)); // spacebar
            addM('trim', CM.chamferBox([0.31, 0.06, 0.30], [0.22, 0.14, 0.11], 0.02));  // arrow/numpad bottom
            addM('glow', CM.chamferBox([-0.40, 0.25, -0.28], [0.065, 0.11, 0.09], 0.015)); // glowing Esc key
            for (let k = 0; k < 3; k++) {
                addM('glow', CM.chamferBox([0.26 + k * 0.06, 0.24, -0.37], [0.032, 0.04, 0.032], 0.006));
            }
            addM('trim', CM.chamferBox([0, -0.08, -0.47], [0.09, 0.12, 0.08], 0.015)); // USB cable grommet
        } else if (id === 'vent') {
            addM('trim', CM.chamferBox([0, 0, -0.12], [1.0, 1.0, 0.72], 0.05));
            for (let k = 0; k < 6; k++) {
                const y = -0.36 + (k / 5) * 0.72;
                addM('main', CM.chamferBox([0, y, 0.26], [0.84, 0.075, 0.28], 0.012));
            }
            for (const sx of [-0.44, 0.44]) addM('trim', CM.chamferBox([sx, 0, 0.26], [0.09, 0.96, 0.32], 0.015));
        } else if (id === 'antenna') {
            addM('trim', CM.revolve([[0, -0.5], [0.28, -0.5], [0.24, -0.38], [0.14, 0.05], [0, 0.05]], 18));
            const dish = CM.revolve([[0, 0], [0.48, 0.16], [0.48, 0.23], [0.10, 0.08], [0, 0.08]], 24);
            const pt = CM.pitch(0.55, [0, 0, 0]);
            CM.transform(dish, p => { const q = pt.point(p); return [q[0], q[1] + 0.12, q[2]]; }, pt.normal);
            addM('main', dish);
            // 3-strut feed-horn tripod + glowing transceiver tip
            const tip = [0, 0.40, 0.34];
            for (let k = 0; k < 3; k++) {
                const a = (k / 3) * TAU;
                addM('trim', beamBetween([Math.cos(a) * 0.28, 0.16 + Math.sin(a) * 0.12, 0.04], tip, 0.035, 0.035));
            }
            addM('glow', CM.chamferBox(tip, [0.11, 0.11, 0.11], 0.02));
        } else if (id === 'radar_mast') {
            // Marine/military phased-array radar mast with tapered lattice post, curved scanner bar, twin nav domes & strobe
            addM('trim', CM.revolve([[0, -0.48], [0.34, -0.48], [0.30, -0.34], [0.18, -0.26], [0, -0.26]], 14));
            addM('main', CM.revolve([[0, -0.28], [0.14, -0.28], [0.08, 0.42], [0, 0.46]], 12));
            for (const sx of [-0.14, 0.14]) addM('trim', beamBetween([sx * 1.4, -0.40, 0], [sx * 0.5, 0.26, 0], 0.055, 0.055));
            // Curved twin-wing radar scanner bar + central drive housing
            addM('trim', CM.chamferBox([0, 0.28, 0], [0.24, 0.18, 0.24], 0.03));
            addM('main', CM.chamferBox([0, 0.28, 0.02], [0.96, 0.11, 0.16], 0.025));
            addM('trim', CM.chamferBox([0, 0.28, 0.10], [0.88, 0.045, 0.05], 0.01));
            addM('trim', CM.chamferBox([0, 0.02, 0], [0.64, 0.07, 0.10], 0.015));
            for (const sx of [-0.30, 0.30]) addM('trim', makeSphere([sx, 0.07, 0], 0.065, 10, 6));
            for (const sx of [-0.47, 0.47]) addM('glow', makeSphere([sx, 0.28, 0.04], 0.055, 8, 6));
            addM('glow', makeSphere([0, 0.48, 0], 0.075, 10, 6));
        } else if (id === 'crate') {
            // Heavy armored tactical supply crate with corner bumper guards, recessed X-braces, side handles & latch clasps
            addM('main', CM.chamferBox([0, 0, 0], [0.86, 0.86, 0.86], 0.06));
            for (const sx of [-0.43, 0.43]) for (const sy of [-0.43, 0.43]) for (const sz of [-0.43, 0.43]) {
                addM('trim', CM.chamferBox([sx, sy, sz], [0.16, 0.16, 0.16], 0.025));
            }
            for (const s of [-0.44, 0.44]) {
                addM('trim', CM.chamferBox([0, s, 0], [0.96, 0.09, 0.96], 0.02));
                addM('trim', CM.chamferBox([s, 0, 0], [0.09, 0.86, 0.16], 0.018));
                addM('trim', CM.chamferBox([0, 0, s], [0.16, 0.86, 0.09], 0.018));
                // Diagonal cross-rib on front & back faces
                addM('trim', beamBetween([-0.32, -0.30, s], [0.32, 0.30, s], 0.06, 0.07));
                addM('trim', beamBetween([0.32, -0.30, s], [-0.32, 0.30, s], 0.06, 0.07));
            }
            for (const sx of [-0.26, 0.26]) addM('trim', CM.chamferBox([sx, 0.28, 0.47], [0.08, 0.14, 0.06], 0.012));
            addM('glow', CM.chamferBox([0, 0.28, 0.47], [0.22, 0.07, 0.05], 0.01));

        // ── CONNECTORS & TRUSS ──────────────────────────────────────────────
        } else if (id === 'pipe') {
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('main', CM.revolveOn(F, 0, 0, [[0, -0.5], [0.36, -0.5], [0.36, 0.5], [0, 0.5]], 24, 0.5));
            for (const z of [-0.42, 0, 0.42]) {
                addM('trim', CM.revolveOn(F, 0, 0, [[0.34, z - 0.05], [0.50, z - 0.05], [0.50, z + 0.05], [0.34, z + 0.05]], 24, 0.5));
            }
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU;
                addM('trim', CM.chamferBox([Math.cos(a) * 0.44, Math.sin(a) * 0.44, 0], [0.06, 0.06, 0.92], 0.012));
            }
        } else if (id === 'elbow_pipe') {
            const pts = [];
            for (let k = 0; k <= 12; k++) {
                const a = (k / 12) * Math.PI * 0.5;
                pts.push([-0.38 + Math.cos(a) * 0.76, -0.38 + Math.sin(a) * 0.76, 0]);
            }
            addM('main', CM.sweep(pts, 0.23, 16, true));
            addM('trim', CM.chamferBox([0.38, -0.38, 0], [0.58, 0.13, 0.58], 0.03));
            addM('trim', CM.chamferBox([-0.38, 0.38, 0], [0.13, 0.58, 0.58], 0.03));
            addM('trim', CM.chamferBox([0.16, 0.16, 0], [0.22, 0.22, 0.52], 0.03));
        } else if (id === 'l_bracket') {
            addM('main', CM.chamferBox([-0.24, 0, 0], [0.52, 0.98, 0.94], 0.05));
            addM('main', CM.chamferBox([0.0, -0.24, 0], [0.98, 0.52, 0.94], 0.05));
            addM('trim', beamBetween([-0.02, 0.28, 0], [0.28, -0.02, 0], 0.16, 0.74));
            addM('trim', CM.chamferBox([-0.24, 0.48, 0], [0.56, 0.07, 0.98], 0.015));
            addM('trim', CM.chamferBox([0.48, -0.24, 0], [0.07, 0.56, 0.98], 0.015));
            addM('glow', CM.chamferBox([-0.24, 0.22, 0.48], [0.22, 0.34, 0.05], 0.01));
        } else if (id === 'pillar') {
            addM('main', CM.chamferBox([0, 0, 0], [0.74, 0.82, 0.74], 0.08));
            addM('trim', CM.chamferBox([0, -0.45, 0], [1.0, 0.12, 1.0], 0.03));
            addM('trim', CM.chamferBox([0, 0.45, 0], [1.0, 0.12, 1.0], 0.03));
            for (const sx of [-0.36, 0.36]) for (const sz of [-0.36, 0.36]) {
                addM('trim', CM.chamferBox([sx, 0, sz], [0.10, 0.84, 0.10], 0.02));
            }
            addM('trim', CM.chamferBox([0, 0, 0], [0.86, 0.08, 0.86], 0.02));
        } else if (id === 'truss') {
            for (const sx of [-0.44, 0.44]) for (const sy of [-0.44, 0.44]) {
                addM('main', CM.chamferBox([sx, sy, 0], [0.12, 0.12, 1.0], 0.02));
            }
            for (const z of [-0.46, 0, 0.46]) addM('trim', CM.chamferBox([0, 0, z], [0.98, 0.98, 0.06], 0.015));
            for (let k = 0; k < 4; k++) {
                const z0 = -0.48 + (k / 4) * 0.96, z1 = -0.48 + ((k + 1) / 4) * 0.96;
                addM('trim', beamBetween([-0.44, -0.44, z0], [-0.44, 0.44, z1], 0.075, 0.075));
                addM('trim', beamBetween([0.44, 0.44, z0], [0.44, -0.44, z1], 0.075, 0.075));
                addM('trim', beamBetween([-0.44, 0.44, z0], [0.44, 0.44, z1], 0.075, 0.075));
                addM('trim', beamBetween([0.44, -0.44, z0], [-0.44, -0.44, z1], 0.075, 0.075));
            }
        } else if (id === 'ring') {
            addM('main', CM.revolve([[0.33, -0.48], [0.50, -0.48], [0.50, 0.48], [0.33, 0.48], [0.33, -0.48]], 28));
            addBoltRingY(addM, 'trim', 0.42, 0.50, 12, 0.065);
            addBoltRingY(addM, 'trim', 0.42, -0.50, 12, 0.065);
            addM('glow', CM.revolve([[0.31, -0.12], [0.35, -0.12], [0.35, 0.12], [0.31, 0.12], [0.31, -0.12]], 28));

        // ── DETAILS & EMBLEMS ───────────────────────────────────────────────
        } else if (id === 'window') {
            // Detailed architectural/sci-fi window bay with corbeled sill, top lintel hood, recessed mullions & glass pane
            addM('trim', CM.chamferBox([0, 0.45, 0.04], [1.02, 0.12, 1.0], 0.02));
            addM('trim', CM.chamferBox([0, -0.45, 0.08], [1.04, 0.12, 1.06], 0.02));
            for (const sx of [-0.44, 0.44]) {
                addM('trim', CM.chamferBox([sx, 0, 0], [0.13, 0.96, 0.94], 0.02));
                addM('trim', CM.chamferBox([sx * 0.78, -0.48, 0.36], [0.12, 0.10, 0.26], 0.015));
            }
            addM('trim', CM.chamferBox([0, 0, 0.10], [0.06, 0.84, 0.42], 0.012));
            addM('trim', CM.chamferBox([0, 0.06, 0.10], [0.84, 0.06, 0.42], 0.012));
            addM('main', CM.chamferBox([0, 0, -0.02], [0.80, 0.80, 0.28], 0.01));
        } else if (id === 'solar_wing') {
            // Detailed folding spacecraft solar array with hinged root yoke, rigid truss bus bar, subdivided PV cell frames & gold contacts
            addM('main', CM.chamferBox([0.04, 0, 0], [0.86, 0.36, 0.88], 0.018));
            addM('trim', CM.chamferBox([-0.46, 0, 0], [0.12, 0.86, 0.34], 0.02));
            addM('trim', beamBetween([-0.46, 0, 0], [-0.36, 0, 0.42], 0.06, 0.62));
            addM('trim', beamBetween([-0.46, 0, 0], [-0.36, 0, -0.42], 0.06, 0.62));
            for (const sz of [-0.46, 0, 0.46]) addM('trim', CM.chamferBox([0.04, 0, sz], [0.92, 0.84, 0.065], 0.015));
            for (const x of [-0.38, -0.17, 0.04, 0.25, 0.47]) addM('trim', CM.chamferBox([x, 0, 0], [0.055, 0.90, 0.96], 0.012));
            for (const sz of [-0.23, 0.23]) addM('trim', CM.chamferBox([0.04, 0, sz], [0.88, 0.48, 0.03], 0.008));
        } else if (id === 'hex_frame') {
            const pts = [];
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * TAU;
                pts.push([Math.cos(a) * 0.46, 0, Math.sin(a) * 0.46]);
            }
            for (let k = 0; k < 6; k++) {
                const a = pts[k], b = pts[(k + 1) % 6];
                addM('trim', beamBetween(a, b, 0.13, 0.92));
                addM('trim', CM.chamferBox(a, [0.16, 1.0, 0.16], 0.025));
                addM('main', beamBetween(scale(a, 0.86), scale(b, 0.86), 0.08, 0.56));
            }
        } else if (id === 'intake') {
            const side = [[-0.48, -0.50], [0.48, -0.50], [0.34, 0.50], [-0.48, 0.34]];
            addM('main', extrudeX(side, 0.47));
            addM('trim', CM.chamferBox([0, -0.08, 0.44], [0.86, 0.62, 0.12], 0.02));
            for (const y of [-0.26, -0.12, 0.02, 0.16]) addM('trim', CM.chamferBox([0, y, 0.49], [0.78, 0.05, 0.09], 0.01));
            for (const sx of [-0.46, 0.46]) addM('trim', CM.chamferBox([sx, 0, -0.04], [0.08, 0.72, 0.74], 0.02));
        } else if (id === 'mech_arm') {
            addM('trim', CM.revolve([[0, -0.5], [0.38, -0.5], [0.38, -0.26], [0, -0.26]], 18));
            addM('main', beamBetween([0, -0.28, -0.36], [0, 0.24, -0.04], 0.26, 0.26));
            addM('trim', beamBetween([0, -0.20, -0.18], [0, 0.14, 0.04], 0.10, 0.10));
            addM('trim', CM.chamferBox([0, 0.24, -0.04], [0.36, 0.28, 0.28], 0.04));
            addM('main', beamBetween([0, 0.24, -0.04], [0, 0.08, 0.34], 0.22, 0.22));
            for (const sx of [-0.14, 0.14]) addM('trim', beamBetween([sx, 0.08, 0.34], [sx * 0.60, 0.04, 0.50], 0.09, 0.14));
            addM('glow', CM.chamferBox([0, 0.24, 0.11], [0.16, 0.08, 0.05], 0.01));
        } else if (id === 'skull_crest') {
            const cranium = CM.revolve([[0, -0.32], [0.34, -0.32], [0.46, -0.10], [0.46, 0.18], [0.30, 0.40], [0, 0.44]], 24);
            CM.transform(cranium, p => [p[0], p[1] + 0.08, p[2] * 0.62]);
            addM('main', cranium);
            addM('main', CM.chamferBox([0, -0.32, 0.02], [0.48, 0.34, 0.44], 0.06));
            // Brow ridge + sculpted cheekbones + eye sockets + nasal cavity + teeth
            addM('main', CM.chamferBox([0, 0.17, 0.24], [0.56, 0.09, 0.14], 0.03));
            for (const sx of [-0.28, 0.28]) addM('main', CM.chamferBox([sx, -0.06, 0.20], [0.18, 0.14, 0.18], 0.04));
            for (const sx of [-0.16, 0.16]) addM('trim', CM.chamferBox([sx, 0.06, 0.26], [0.16, 0.15, 0.18], 0.03));
            addM('trim', CM.chamferBox([0, -0.11, 0.27], [0.10, 0.13, 0.14], 0.02));
            for (const x of [-0.15, -0.05, 0.05, 0.15]) addM('trim', CM.chamferBox([x, -0.38, 0.25], [0.045, 0.18, 0.08], 0.01));

        // ── BUILDINGS & ARCHITECTURE ────────────────────────────────────────
        } else if (id === 'wall_panel') {
            addM('main', CM.chamferBox([0, 0, 0], [0.98, 0.94, 0.74], 0.025));
            // Stepped wainscot plinth, upper cornice molding, and staggered corner quoins
            addM('trim', CM.chamferBox([0, -0.44, 0], [1.0, 0.12, 0.96], 0.02));
            addM('trim', CM.chamferBox([0, -0.34, 0], [1.0, 0.06, 0.86], 0.015));
            addM('trim', CM.chamferBox([0, 0.44, 0], [1.0, 0.11, 0.98], 0.02));
            addM('trim', CM.chamferBox([0, 0.35, 0], [1.0, 0.05, 0.86], 0.012));
            for (const sx of [-0.45, 0.45]) {
                addM('trim', CM.chamferBox([sx, 0, 0], [0.10, 0.92, 0.86], 0.02));
                for (let k = -2; k <= 2; k++) {
                    addM('main', CM.chamferBox([sx * 0.94, k * 0.15, 0], [0.14, 0.10, 0.92], 0.015));
                }
            }
            addM('trim', CM.chamferBox([0, 0.04, 0], [0.94, 0.045, 0.82], 0.01));
        } else if (id === 'doorway') {
            out.glowColor = '#ffcf73';
            addM('trim', CM.chamferBox([0, -0.46, 0.06], [1.0, 0.08, 0.98], 0.015));
            addM('trim', CM.chamferBox([0, 0.44, 0.02], [1.0, 0.12, 0.96], 0.025));
            addM('trim', CM.chamferBox([0, 0.36, 0.02], [0.92, 0.06, 0.88], 0.015));
            for (const sx of [-0.43, 0.43]) {
                addM('trim', CM.chamferBox([sx, -0.02, 0], [0.14, 0.86, 0.88], 0.025));
                addM('trim', CM.chamferBox([sx * 0.92, -0.38, 0.04], [0.18, 0.12, 0.94], 0.02));
            }
            for (const sx of [-0.17, 0.17]) {
                addM('main', CM.chamferBox([sx, -0.07, -0.02], [0.32, 0.72, 0.34], 0.02));
                // Recessed wood door stiles + iron strap hinges + knocker ring
                addM('main', CM.chamferBox([sx, 0.12, 0.14], [0.22, 0.22, 0.07], 0.015));
                addM('main', CM.chamferBox([sx, -0.20, 0.14], [0.22, 0.22, 0.07], 0.015));
                for (const y of [-0.26, 0.18]) addM('trim', CM.chamferBox([sx > 0 ? 0.24 : -0.24, y, 0.17], [0.18, 0.04, 0.04], 0.008));
            }
            for (const sx of [-0.045, 0.045]) addM('trim', CM.chamferBox([sx, -0.06, 0.19], [0.032, 0.14, 0.08], 0.01));
            addM('glow', CM.chamferBox([0, 0.32, 0.16], [0.58, 0.07, 0.10], 0.01));
            for (const sx of [-0.18, 0, 0.18]) addM('trim', CM.chamferBox([sx, 0.32, 0.22], [0.03, 0.09, 0.04], 0.006));
        } else if (id === 'gable_roof') {
            const tri = [[-0.50, -0.42], [0.50, -0.42], [0, 0.48]];
            addM('main', extrudeZ(tri, 0.45));
            // Layered overlapping roof shingle tiers down both slopes for crisp PS3 silhouette!
            for (let t = 0; t < 4; t++) {
                const frac = (t + 0.5) / 4;
                const y = -0.36 + frac * 0.78;
                const dx = 0.46 * (1 - frac) + 0.04;
                for (const sx of [-1, 1]) {
                    addM('main', CM.chamferBox([sx * dx, y, 0], [0.14, 0.06, 0.95], 0.012));
                }
            }
            addM('trim', CM.chamferBox([0, 0.47, 0], [0.15, 0.11, 0.99], 0.02));
            for (const sx of [-1, 1]) {
                addM('trim', beamBetween([sx * 0.51, -0.43, 0.47], [0, 0.48, 0.47], 0.085, 0.075));
                addM('trim', beamBetween([sx * 0.51, -0.43, -0.47], [0, 0.48, -0.47], 0.085, 0.075));
                addM('trim', CM.chamferBox([sx * 0.49, -0.44, 0], [0.09, 0.08, 0.99], 0.015));
            }
            for (const sz of [-0.46, 0.46]) addM('trim', CM.chamferBox([0, -0.14, sz], [0.64, 0.06, 0.05], 0.01));
        } else if (id === 'pagoda_roof') {
            const rings = [
                octRingZ(0, 0.50, 0.50, 0.18).map(([x, z]) => [x, -0.44, z]),
                octRingZ(0, 0.42, 0.42, 0.20).map(([x, z]) => [x, -0.24, z]),
                octRingZ(0, 0.30, 0.30, 0.22).map(([x, z]) => [x, -0.02, z]),
                octRingZ(0, 0.18, 0.18, 0.24).map(([x, z]) => [x, 0.22, z]),
                octRingZ(0, 0.05, 0.05, 0.25).map(([x, z]) => [x, 0.44, z])
            ];
            addM('main', loftRings(rings, true));
            // Layered stepped eave shingle rings + sculpted hip ridges & ornate finial
            for (const [y, r] of [[-0.44, 0.96], [-0.20, 0.78], [0.04, 0.56], [0.26, 0.34]]) {
                addM('trim', CM.chamferBox([0, y, 0], [r, 0.055, r], 0.018));
            }
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU + Math.PI * 0.25;
                addM('trim', beamBetween([Math.cos(a) * 0.65, -0.43, Math.sin(a) * 0.65], [Math.cos(a) * 0.34, 0.02, Math.sin(a) * 0.34], 0.065, 0.065));
                addM('trim', beamBetween([Math.cos(a) * 0.34, 0.02, Math.sin(a) * 0.34], [0, 0.45, 0], 0.055, 0.055));
            }
            addM('trim', CM.revolve([[0, 0.40], [0.09, 0.42], [0.06, 0.48], [0.08, 0.51], [0, 0.56]], 14));
        } else if (id === 'stairs') {
            // Detailed stone/timber staircase with bullnose treads, recessed risers, carved stringers & balustrade handrails
            const steps = 6;
            for (let k = 0; k < steps; k++) {
                const h = (k + 1) / steps;
                const d = 0.94 / steps;
                const z = 0.47 - (k + 0.5) * d;
                addM('main', CM.chamferBox([0, -0.48 + h * 0.48, z], [0.80, h * 0.94, d * 1.04], 0.015));
                addM('trim', CM.chamferBox([0, -0.48 + h * 0.94, z + d * 0.45], [0.84, 0.042, 0.055], 0.01));
            }
            for (const sx of [-0.44, 0.44]) {
                addM('trim', beamBetween([sx, -0.44, 0.46], [sx, 0.44, -0.46], 0.09, 0.16));
                addM('trim', beamBetween([sx, -0.10, 0.45], [sx, 0.54, -0.44], 0.075, 0.06));
                for (let p = 0; p < 4; p++) {
                    const t = p / 3;
                    const z = 0.44 - t * 0.88, yBot = -0.34 + t * 0.72;
                    addM('trim', CM.chamferBox([sx, yBot + 0.14, z], [0.06, 0.34, 0.06], 0.012));
                }
            }
        } else if (id === 'balcony') {
            addM('main', CM.chamferBox([0, -0.34, 0], [0.98, 0.16, 0.92], 0.025));
            for (const sx of [-0.36, 0, 0.36]) addM('trim', beamBetween([sx, -0.48, -0.38], [sx, -0.36, 0.36], 0.10, 0.10));
            addM('trim', CM.chamferBox([0, 0.38, 0.42], [0.98, 0.08, 0.09], 0.015));
            for (const sx of [-0.45, 0.45]) {
                addM('trim', CM.chamferBox([sx, 0.38, 0], [0.09, 0.08, 0.88], 0.015));
                addM('trim', CM.chamferBox([sx, 0.04, 0.42], [0.09, 0.68, 0.09], 0.015));
                addM('trim', CM.chamferBox([sx, 0.04, -0.40], [0.09, 0.68, 0.09], 0.015));
            }
            for (let k = -3; k <= 3; k++) addM('trim', CM.chamferBox([k * 0.12, 0.04, 0.42], [0.04, 0.62, 0.04], 0.008));
        } else if (id === 'fence') {
            for (const sx of [-0.45, 0, 0.45]) {
                addM('trim', CM.chamferBox([sx, 0, 0], [0.10, 0.96, 0.72], 0.02));
                addM('trim', CM.chamferBox([sx, 0.49, 0], [0.14, 0.07, 0.88], 0.015));
            }
            addM('main', CM.chamferBox([0, 0.32, 0], [0.96, 0.10, 0.48], 0.015));
            addM('main', CM.chamferBox([0, -0.26, 0], [0.96, 0.10, 0.48], 0.015));
            for (let k = -3; k <= 3; k++) {
                if (k === 0) continue;
                addM('main', CM.chamferBox([k * 0.125, 0.02, 0], [0.055, 0.78, 0.34], 0.01));
            }
        } else if (id === 'column') {
            addM('trim', CM.chamferBox([0, -0.45, 0], [0.96, 0.10, 0.96], 0.02));
            addM('trim', CM.revolve([[0, -0.40], [0.42, -0.40], [0.38, -0.32], [0.30, -0.28], [0, -0.28]], 20));
            addM('main', CM.revolve([[0, -0.30], [0.30, -0.30], [0.27, 0.30], [0, 0.30]], 20));
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * TAU;
                addM('main', CM.chamferBox([Math.cos(a) * 0.28, 0, Math.sin(a) * 0.28], [0.075, 0.62, 0.075], 0.015));
            }
            addM('trim', CM.revolve([[0, 0.28], [0.30, 0.28], [0.42, 0.38], [0.44, 0.42], [0, 0.42]], 20));
            addM('trim', CM.chamferBox([0, 0.45, 0], [0.96, 0.10, 0.96], 0.02));
        } else if (id === 'battlement') {
            // Medieval crenellated parapet with corbeled machicolations, beveled merlon caps & arrow-slit embrasures
            addM('main', CM.chamferBox([0, -0.16, 0], [1.0, 0.50, 0.68], 0.025));
            addM('trim', CM.chamferBox([0, 0.08, -0.20], [1.0, 0.09, 0.52], 0.015));
            for (let k = -2; k <= 2; k++) {
                addM('trim', beamBetween([k * 0.21, -0.48, 0.18], [k * 0.21, -0.26, 0.38], 0.11, 0.12));
            }
            for (const sx of [-0.36, 0, 0.36]) {
                addM('main', CM.chamferBox([sx, 0.26, 0.12], [0.25, 0.40, 0.44], 0.025));
                addM('trim', CM.chamferBox([sx, 0.47, 0.12], [0.29, 0.075, 0.50], 0.015));
                addM('trim', CM.chamferBox([sx, 0.25, 0.34], [0.045, 0.22, 0.04], 0.008));
            }
        } else if (id === 'awning') {
            // Striped fabric shop awning with top roller bar, scalloped pleated valance, side flaps & wrought-iron scroll brackets
            addM('trim', CM.chamferBox([0, 0.40, -0.44], [1.0, 0.11, 0.12], 0.02));
            addM('main', extrudeX([[-0.22, 0.46], [0.38, -0.44], [0.26, -0.44], [-0.32, 0.46]], 0.47));
            for (let k = -3; k <= 3; k++) {
                addM(k & 1 ? 'trim' : 'main', CM.chamferBox([k * 0.135, -0.35, 0.45], [0.13, 0.22, 0.07], 0.025));
            }
            for (let k = -2; k <= 2; k++) {
                addM('trim', beamBetween([k * 0.22, 0.36, -0.44], [k * 0.22, -0.22, 0.46], 0.05, 0.055));
            }
            for (const sx of [-0.45, 0.45]) {
                addM('main', extrudeX([[-0.22, 0.44], [0.34, -0.44], [-0.22, -0.44]], 0.025));
                CM.transform(out.main[out.main.length - 1], p => [p[0] + sx, p[1], p[2]]);
                addM('trim', beamBetween([sx, -0.42, -0.44], [sx, -0.22, 0.42], 0.055, 0.055));
                addM('trim', beamBetween([sx, -0.42, -0.44], [sx, -0.10, -0.06], 0.045, 0.045));
            }
        } else if (id === 'chimney') {
            // Tapered masonry chimney with base flashing, stepped corbel crown, corner quoins & dual terracotta chimney pots
            const rings = [
                octRingZ(0, 0.46, 0.46, 0.14).map(([x, z]) => [x, -0.48, z]),
                octRingZ(0, 0.36, 0.36, 0.14).map(([x, z]) => [x, 0.20, z])
            ];
            addM('main', loftRings(rings, true));
            addM('trim', CM.chamferBox([0, -0.44, 0], [0.98, 0.09, 0.98], 0.02));
            addM('trim', CM.chamferBox([0, 0.18, 0], [0.84, 0.08, 0.84], 0.02));
            addM('trim', CM.chamferBox([0, 0.26, 0], [0.94, 0.10, 0.94], 0.025));
            for (const sx of [-0.18, 0.18]) {
                const pot = CM.revolve([[0, 0.28], [0.13, 0.28], [0.11, 0.46], [0.15, 0.48], [0.09, 0.48], [0.09, 0.34], [0, 0.34]], 14);
                CM.transform(pot, p => [p[0] + sx, p[1], p[2]]);
                addM('trim', pot);
            }
        } else if (id === 'signboard') {
            // Ornate wrought-iron bracket guild sign with scrolled brace, twin hanging chains, beveled plaque & top lantern
            out.glowColor = '#ffcf70';
            addM('trim', CM.chamferBox([-0.44, 0, 0], [0.10, 0.96, 0.48], 0.02));
            addM('trim', CM.chamferBox([0.04, 0.40, 0], [0.90, 0.09, 0.36], 0.02));
            addM('trim', makeSphere([0.48, 0.40, 0], 0.07, 10, 6));
            addM('trim', beamBetween([-0.40, 0.06, 0], [-0.04, 0.38, 0], 0.065, 0.18));
            for (const sx of [-0.16, 0.32]) addM('trim', CM.chamferBox([sx, 0.32, 0], [0.055, 0.14, 0.14], 0.012));
            addM('trim', CM.chamferBox([0.08, -0.04, 0], [0.84, 0.62, 0.50], 0.03));
            addM('main', CM.chamferBox([0.08, -0.04, 0], [0.72, 0.48, 0.66], 0.02));
            for (const sx of [-0.28, 0.44]) for (const sy of [-0.28, 0.20]) {
                addM('trim', makeSphere([sx, sy, 0.28], 0.042, 8, 6));
            }
            addM('glow', CM.chamferBox([0.08, 0.32, 0.22], [0.58, 0.055, 0.10], 0.01));
        } else if (id === 'spire') {
            // Gothic octagonal turret spire with belfry lancets, 4 corner pinnacles, rib moldings & glowing beacon finial
            out.glowColor = '#ffd078';
            addM('trim', CM.revolve([[0, -0.48], [0.46, -0.48], [0.44, -0.22], [0.38, -0.18], [0, -0.18]], 8));
            addM('main', CM.revolve([[0, -0.20], [0.35, -0.20], [0.22, 0.08], [0.10, 0.32], [0.03, 0.44], [0, 0.48]], 8));
            for (const [y, r] of [[-0.20, 0.42], [0.06, 0.26], [0.28, 0.14]]) {
                addM('trim', CM.revolve([[r - 0.03, y - 0.025], [r + 0.03, y - 0.025], [r + 0.03, y + 0.025], [r - 0.03, y + 0.025]], 8));
            }
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU + Math.PI * 0.25;
                const cx = Math.cos(a), cz = Math.sin(a);
                addM('trim', beamBetween([cx * 0.42, -0.34, cz * 0.42], [cx * 0.10, 0.24, cz * 0.10], 0.06, 0.06));
                const pin = CM.revolve([[0, -0.24], [0.09, -0.24], [0.07, -0.02], [0, 0.10]], 6);
                CM.transform(pin, p => [p[0] + cx * 0.38, p[1], p[2] + cz * 0.38]);
                addM('trim', pin);
            }
            addM('glow', makeSphere([0, 0.48, 0], 0.085, 12, 8));
        } else if (id === 'bay_window') {
            // Protruding oriel bay window with corbeled underside bracket, pitched faceted roof cap & multi-pane mullions
            out.glowColor = '#ffcf78';
            const poly = [[-0.48, -0.46], [0.48, -0.46], [0.48, 0.06], [0.28, 0.46], [-0.28, 0.46], [-0.48, 0.06]];
            addM('trim', extrudeXZ(poly, -0.40, -0.30));
            addM('trim', extrudeXZ(poly, 0.28, 0.36));
            // Corbeled sloped under-bracket & pitched faceted canopy roof
            const baseUnder = poly.map(([x, z]) => [x * 0.56, -0.50, z * 0.56 - 0.16]);
            const topUnder = poly.map(([x, z]) => [x * 0.96, -0.38, z * 0.96]);
            addM('trim', loftRings([baseUnder, topUnder], true));
            const roofBot = poly.map(([x, z]) => [x * 1.04, 0.34, z * 1.04]);
            const roofTop = poly.map(([x, z]) => [x * 0.32, 0.50, z * 0.32 - 0.18]);
            addM('trim', loftRings([roofBot, roofTop], true));
            const inner = [[-0.40, -0.40], [0.40, -0.40], [0.40, 0.04], [0.22, 0.38], [-0.22, 0.38], [-0.40, 0.04]];
            addM('main', extrudeXZ(inner, -0.30, 0.28));
            for (const pt of [[-0.44, 0.05], [-0.26, 0.42], [0.26, 0.42], [0.44, 0.05]]) {
                addM('trim', CM.chamferBox([pt[0], -0.01, pt[1]], [0.075, 0.64, 0.075], 0.015));
            }
            addM('trim', CM.chamferBox([0, 0.02, 0.40], [0.54, 0.055, 0.075], 0.01));
            addM('trim', CM.chamferBox([0, -0.01, 0.40], [0.05, 0.60, 0.075], 0.01));

        // ── FURNITURE & INTERIORS ───────────────────────────────────────────
        } else if (id === 'chair') {
            // Crafted tavern/study armchair with tapered legs, lower H-stretcher, cushioned seat, slatted backrest & curved arms
            for (const sx of [-0.36, 0.36]) for (const sz of [-0.36, 0.36]) {
                const leg = CM.revolve([[0, -0.48], [0.042, -0.48], [0.062, -0.04], [0, -0.04]], 10);
                CM.transform(leg, p => [p[0] + sx, p[1], p[2] + sz]);
                addM('trim', leg);
            }
            addM('trim', CM.chamferBox([0, -0.34, 0], [0.70, 0.055, 0.065], 0.01));
            for (const sx of [-0.36, 0.36]) addM('trim', CM.chamferBox([sx, -0.34, 0], [0.06, 0.055, 0.70], 0.01));
            addM('trim', CM.chamferBox([0, -0.06, 0], [0.84, 0.08, 0.82], 0.02));
            addM('main', CM.chamferBox([0, 0.01, 0.02], [0.80, 0.11, 0.78], 0.045));
            addM('trim', CM.chamferBox([0, 0.46, -0.38], [0.86, 0.10, 0.11], 0.025));
            addM('main', CM.chamferBox([0, 0.25, -0.36], [0.68, 0.34, 0.11], 0.035));
            for (const sx of [-0.38, 0.38]) {
                addM('trim', CM.chamferBox([sx, 0.22, -0.38], [0.09, 0.56, 0.11], 0.02));
                addM('trim', CM.chamferBox([sx, 0.18, 0.02], [0.095, 0.07, 0.76], 0.02));
                addM('trim', CM.chamferBox([sx, 0.08, 0.34], [0.08, 0.22, 0.08], 0.015));
            }
        } else if (id === 'table') {
            // Heavy artisan table with beveled planked top, recessed apron drawers with brass pulls, turned legs & lower stretcher
            addM('main', CM.chamferBox([0, 0.41, 0], [0.98, 0.12, 0.96], 0.03));
            addM('trim', CM.chamferBox([0, 0.28, 0], [0.84, 0.14, 0.80], 0.02));
            for (const sx of [-0.22, 0.22]) {
                addM('main', CM.chamferBox([sx, 0.28, 0.41], [0.34, 0.10, 0.04], 0.01));
                addM('trim', makeSphere([sx, 0.28, 0.44], 0.028, 8, 6));
            }
            for (const sx of [-0.39, 0.39]) for (const sz of [-0.37, 0.37]) {
                const leg = CM.revolve([[0, -0.48], [0.048, -0.48], [0.068, -0.20], [0.052, 0.08], [0.072, 0.28], [0, 0.28]], 12);
                CM.transform(leg, p => [p[0] + sx, p[1], p[2] + sz]);
                addM('trim', leg);
            }
            addM('trim', CM.chamferBox([0, -0.32, 0], [0.76, 0.065, 0.085], 0.015));
            for (const sx of [-0.39, 0.39]) addM('trim', CM.chamferBox([sx, -0.32, 0], [0.075, 0.065, 0.72], 0.015));
        } else if (id === 'sofa') {
            addM('trim', CM.chamferBox([0, -0.32, 0], [0.92, 0.16, 0.84], 0.025));
            for (const sx of [-0.40, 0.40]) for (const sz of [-0.34, 0.34]) {
                const foot = CM.revolve([[0, -0.48], [0.045, -0.48], [0.065, -0.36], [0, -0.36]], 10);
                CM.transform(foot, p => [p[0] + sx, p[1], p[2] + sz]);
                addM('trim', foot);
            }
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            for (const sx of [-0.26, 0, 0.26]) {
                addM('main', CM.chamferBox([sx, -0.10, 0.08], [0.255, 0.21, 0.68], 0.045));
                addM('main', CM.chamferBox([sx, 0.18, -0.26], [0.255, 0.42, 0.24], 0.05));
            }
            addM('main', CM.chamferBox([0, 0.18, -0.38], [0.94, 0.48, 0.14], 0.04));
            for (const sx of [-0.44, 0.44]) {
                addM('main', CM.chamferBox([sx, 0.02, 0.02], [0.13, 0.42, 0.86], 0.04));
                addM('main', CM.revolveOn(F, sx, 0.24, [[0, -0.42], [0.085, -0.40], [0.09, 0.40], [0, 0.42]], 14, 0.5));
            }
            for (const sx of [-0.32, 0.32]) addM('trim', CM.chamferBox([sx, 0.09, -0.10], [0.14, 0.20, 0.10], 0.035));
        } else if (id === 'bed') {
            // Carved wooden four-poster bed with finials, plush mattress, folded blanket drape & dual plump pillows
            addM('trim', CM.chamferBox([0, -0.26, 0], [0.94, 0.20, 0.94], 0.03));
            for (const sx of [-0.46, 0.46]) for (const sz of [-0.45, 0.45]) {
                const h = sz < 0 ? 0.94 : 0.62;
                const yMid = -0.48 + h * 0.5;
                addM('trim', CM.chamferBox([sx, yMid, sz], [0.10, h, 0.10], 0.02));
                addM('trim', makeSphere([sx, -0.48 + h + 0.03, sz], 0.065, 10, 6));
            }
            addM('trim', CM.chamferBox([0, 0.12, -0.45], [0.88, 0.68, 0.09], 0.025));
            addM('main', CM.chamferBox([0, 0.16, -0.41], [0.68, 0.40, 0.06], 0.02));
            addM('trim', CM.chamferBox([0, -0.14, 0.45], [0.88, 0.36, 0.09], 0.025));
            addM('main', CM.chamferBox([0, -0.05, -0.02], [0.86, 0.22, 0.80], 0.055));
            // Folded quilt/blanket draped across lower two-thirds of mattress
            addM('main', CM.chamferBox([0, 0.01, 0.16], [0.90, 0.17, 0.50], 0.045));
            addM('trim', CM.chamferBox([0, 0.08, -0.07], [0.88, 0.07, 0.10], 0.025));
            for (const sx of [-0.21, 0.21]) addM('glass', CM.chamferBox([sx, 0.13, -0.28], [0.34, 0.13, 0.22], 0.05));
        } else if (id === 'bookshelf') {
            // Ornate crown-molded library bookcase with fluted pilasters, varied leather tomes, tilted books & glowing curio orb
            addM('main', CM.chamferBox([0, 0, -0.38], [0.92, 0.92, 0.12], 0.02));
            for (const sx of [-0.45, 0.45]) {
                addM('main', CM.chamferBox([sx, 0, 0], [0.10, 0.96, 0.86], 0.02));
                addM('trim', CM.chamferBox([sx, 0, 0.43], [0.11, 0.92, 0.07], 0.015));
            }
            addM('trim', CM.chamferBox([0, 0.45, 0.03], [1.0, 0.09, 0.96], 0.02));
            addM('trim', CM.chamferBox([0, 0.39, 0.02], [0.94, 0.05, 0.90], 0.012));
            addM('trim', CM.chamferBox([0, -0.45, 0.02], [0.98, 0.10, 0.94], 0.02));
            for (const y of [-0.20, 0.04, 0.26]) {
                addM('main', CM.chamferBox([0, y, 0], [0.84, 0.05, 0.80], 0.01));
                for (let k = -3; k <= 3; k++) {
                    if (y > 0.20 && k === 2) {
                        addM('glow', makeSphere([k * 0.105, y + 0.09, 0.06], 0.065, 10, 6));
                        continue;
                    }
                    const bh = 0.12 + ((Math.abs(k * 7 + Math.round(y * 10)) % 4) * 0.022);
                    addM(k & 1 ? 'trim' : 'main', CM.chamferBox([k * 0.105, y + 0.025 + bh * 0.5, 0.05], [0.078, bh, 0.54], 0.012));
                }
            }
        } else if (id === 'cabinet') {
            // Industrial/study double-door storage locker with recessed beveled panels, handles, cooling louvers & hinge knuckles
            addM('main', CM.chamferBox([0, 0, -0.02], [0.92, 0.92, 0.82], 0.03));
            addM('trim', CM.chamferBox([0, -0.45, 0], [0.98, 0.10, 0.92], 0.02));
            addM('trim', CM.chamferBox([0, 0.45, 0], [0.98, 0.09, 0.92], 0.02));
            for (const sx of [-0.22, 0.22]) {
                addM('main', CM.chamferBox([sx, 0, 0.41], [0.40, 0.78, 0.08], 0.018));
                addM('trim', CM.chamferBox([sx, -0.14, 0.45], [0.30, 0.34, 0.04], 0.01));
                addM('trim', CM.chamferBox([sx > 0 ? 0.06 : -0.06, 0.02, 0.47], [0.045, 0.18, 0.06], 0.012));
                for (const y of [0.22, 0.27, 0.32]) addM('trim', CM.chamferBox([sx, y, 0.46], [0.28, 0.024, 0.035], 0.005));
                for (const hy of [-0.26, 0.26]) addM('trim', CM.chamferBox([sx > 0 ? 0.44 : -0.44, hy, 0.42], [0.05, 0.10, 0.06], 0.01));
            }
        } else if (id === 'desk') {
            addM('main', CM.chamferBox([0, 0.40, 0], [0.98, 0.13, 0.94], 0.03));
            addM('trim', CM.chamferBox([0, 0.46, -0.36], [0.94, 0.04, 0.14], 0.01));
            addM('main', CM.chamferBox([0, 0.06, -0.36], [0.88, 0.62, 0.12], 0.02));
            for (const sx of [-0.34, 0.34]) {
                addM('main', CM.chamferBox([sx, -0.08, 0], [0.28, 0.82, 0.84], 0.025));
                addM('trim', CM.chamferBox([sx, -0.46, 0], [0.31, 0.06, 0.88], 0.015));
                for (const y of [-0.30, -0.06, 0.18]) {
                    addM('trim', CM.chamferBox([sx, y, 0.43], [0.22, 0.18, 0.05], 0.01));
                    addM('trim', CM.chamferBox([sx, y, 0.47], [0.10, 0.035, 0.04], 0.008));
                }
            }
        } else if (id === 'lamp_post') {
            out.glowColor = '#ffcf70';
            addM('trim', CM.revolve([[0, -0.48], [0.42, -0.48], [0.36, -0.36], [0.20, -0.24], [0, -0.24]], 16));
            addM('main', CM.revolve([[0, -0.26], [0.13, -0.26], [0.10, 0.04], [0.14, 0.08], [0.09, 0.22], [0, 0.22]], 16));
            addM('trim', CM.chamferBox([0, 0.22, 0], [0.40, 0.06, 0.40], 0.015));
            addM('glow', CM.chamferBox([0, 0.34, 0], [0.25, 0.20, 0.25], 0.03));
            for (const sx of [-0.16, 0.16]) for (const sz of [-0.16, 0.16]) {
                addM('trim', CM.chamferBox([sx, 0.34, sz], [0.04, 0.24, 0.04], 0.008));
            }
            addM('trim', CM.revolve([[0, 0.44], [0.30, 0.44], [0.14, 0.51], [0, 0.57]], 14));
        } else if (id === 'chest') {
            // Ironbound vaulted treasure chest with true curved barrel lid, studded iron bands, corner brackets, side rings & ornate lock
            addM('main', CM.chamferBox([0, -0.15, 0], [0.92, 0.56, 0.84], 0.035));
            const arch = [];
            for (let k = 0; k <= 14; k++) {
                const a = (k / 14) * Math.PI;
                arch.push([0.12 + Math.sin(a) * 0.34, Math.cos(a) * 0.42]);
            }
            addM('main', extrudeX(arch, 0.46));
            for (const sx of [-0.42, -0.16, 0.16, 0.42]) {
                const band = extrudeX(arch.map(([y, z]) => [y + 0.01, z * 1.04]), 0.038);
                CM.transform(band, p => [p[0] + sx, p[1], p[2]]);
                addM('trim', band);
                addM('trim', CM.chamferBox([sx, -0.15, 0], [0.075, 0.58, 0.89], 0.015));
            }
            addM('trim', CM.chamferBox([0, 0.12, 0], [0.98, 0.07, 0.90], 0.018));
            addM('trim', CM.chamferBox([0, -0.44, 0], [0.96, 0.09, 0.90], 0.02));
            addM('trim', CM.chamferBox([0, 0.08, 0.46], [0.18, 0.24, 0.09], 0.02));
            addM('glow', CM.chamferBox([0, 0.08, 0.50], [0.06, 0.08, 0.03], 0.008));
            for (const sx of [-0.49, 0.49]) addM('trim', CM.chamferBox([sx, -0.10, 0], [0.06, 0.14, 0.24], 0.02));
        } else if (id === 'barrel') {
            // Coopered oak barrel with recessed heads, chamfered vertical stave ribs, 4 riveted iron hoops & wooden spigot bung
            addM('main', CM.revolve([[0, -0.44], [0.35, -0.44], [0.38, -0.48], [0.46, -0.22], [0.48, 0], [0.46, 0.22], [0.38, 0.48], [0.35, 0.44], [0, 0.44]], 24));
            for (const [y, r] of [[-0.38, 0.43], [-0.14, 0.49], [0.14, 0.49], [0.38, 0.43]]) {
                addM('trim', CM.revolve([[r - 0.035, y - 0.04], [r + 0.015, y - 0.04], [r + 0.015, y + 0.04], [r - 0.035, y + 0.04]], 24));
            }
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('trim', CM.revolveOn(F, 0, -0.26, [[0, 0.40], [0.055, 0.40], [0.045, 0.52], [0, 0.52]], 10, 0.5));
        } else if (id === 'planter') {
            // Sculpted octagonal stone urn planter with stepped base, recessed relief bands, soil bed & lush multi-tiered shrub
            const rings = [
                octRingZ(0, 0.34, 0.34, 0.24).map(([x, z]) => [x, -0.48, z]),
                octRingZ(0, 0.44, 0.44, 0.24).map(([x, z]) => [x, 0.02, z])
            ];
            addM('main', loftRings(rings, true));
            addM('trim', CM.chamferBox([0, -0.45, 0], [0.80, 0.08, 0.80], 0.02));
            addM('trim', CM.chamferBox([0, 0.04, 0], [0.98, 0.10, 0.98], 0.025));
            addM('trim', CM.chamferBox([0, 0.08, 0], [0.76, 0.06, 0.76], 0.02));
            const puffs = [
                [0, 0.34, 0, 0.22], [0.22, 0.24, 0.08, 0.16], [-0.20, 0.25, 0.12, 0.16],
                [0.08, 0.24, -0.22, 0.16], [-0.16, 0.26, -0.18, 0.15], [0.14, 0.36, -0.06, 0.14], [-0.14, 0.36, 0.06, 0.14]
            ];
            for (const [x, y, z, r] of puffs) addM('glass', makeSphere([x, y, z], r, 10, 7));
        } else if (id === 'hearth') {
            out.glowColor = '#ff6a1a';
            addM('main', CM.chamferBox([0, 0, -0.28], [0.94, 0.94, 0.40], 0.03));
            for (const sx of [-0.36, 0.36]) {
                addM('main', CM.chamferBox([sx, -0.06, 0.14], [0.24, 0.82, 0.54], 0.03));
                addM('trim', beamBetween([sx, 0.24, 0.34], [sx, 0.40, 0.48], 0.14, 0.12));
            }
            addM('main', CM.chamferBox([0, 0.34, 0.14], [0.96, 0.24, 0.56], 0.03));
            addM('trim', CM.chamferBox([0, 0.24, 0.42], [0.14, 0.16, 0.08], 0.02));
            addM('trim', CM.chamferBox([0, 0.46, 0.18], [1.0, 0.09, 0.68], 0.02));
            addM('trim', CM.chamferBox([0, -0.45, 0.18], [1.0, 0.10, 0.72], 0.02));
            // Iron hearth grate + crossed logs + layered curling flame tongues
            for (let k = -2; k <= 2; k++) addM('trim', CM.chamferBox([k * 0.09, -0.34, 0.20], [0.028, 0.14, 0.035], 0.006));
            addM('trim', CM.chamferBox([0, -0.36, 0.20], [0.46, 0.04, 0.04], 0.008));
            addM('trim', beamBetween([-0.18, -0.34, 0.06], [0.16, -0.24, -0.02], 0.09, 0.09));
            addM('trim', beamBetween([0.18, -0.34, 0.06], [-0.14, -0.22, -0.04], 0.09, 0.09));
            for (const [ox, oz, br, h] of [[0, 0.02, 0.12, 0.42], [0.09, 0.06, 0.08, 0.28], [-0.09, 0.05, 0.08, 0.26], [0.02, -0.06, 0.07, 0.24]]) {
                const fl = CM.revolve([[0, 0], [br, 0.03], [br * 0.6, h * 0.52], [0, h]], 8);
                CM.transform(fl, p => [p[0] + ox, p[1] - 0.34, p[2] + oz]);
                addM('glow', fl);
            }

        // ── BATTLE BOTS & MECHS ─────────────────────────────────────────────
        } else if (id === 'upper_limb') {
            addM('main', CM.chamferBox([0, 0, 0], [0.64, 0.72, 0.66], 0.08));
            for (const y of [-0.40, 0.40]) addM('trim', CM.revolve([[0, y - 0.09], [0.34, y - 0.09], [0.34, y + 0.09], [0, y + 0.09]], 16));
            for (const sx of [-0.36, 0.36]) {
                addM('trim', CM.revolve([[0, -0.34], [0.09, -0.34], [0.09, 0.34], [0, 0.34]], 10));
                addM('trim', beamBetween([sx, -0.38, 0.14], [sx, 0.38, 0.14], 0.12, 0.12));
            }
            addM('glow', CM.chamferBox([0, 0, 0.34], [0.24, 0.36, 0.06], 0.015));
        } else if (id === 'forearm_gauntlet') {
            const rings = [
                octRingZ(-0.46, 0.38, 0.38, 0.28),
                octRingZ(-0.08, 0.44, 0.44, 0.24),
                octRingZ(0.32, 0.34, 0.34, 0.28),
                octRingZ(0.48, 0.28, 0.28, 0.30)
            ];
            addM('main', loftRings(rings, true));
            addM('trim', CM.chamferBox([0, 0.42, -0.02], [0.44, 0.14, 0.72], 0.03));
            addM('trim', CM.chamferBox([0.42, 0, 0.04], [0.14, 0.48, 0.62], 0.03));
            addM('glow', CM.chamferBox([0, 0.48, 0.12], [0.16, 0.06, 0.34], 0.01));
        } else if (id === 'robot_hand') {
            addM('trim', CM.chamferBox([0, 0, -0.36], [0.58, 0.44, 0.22], 0.04));
            addM('main', CM.chamferBox([0, 0, -0.06], [0.76, 0.38, 0.46], 0.06));
            addM('glow', CM.chamferBox([0, 0.20, 0.06], [0.58, 0.08, 0.12], 0.015));
            // 3 articulated curled mechanical fingers + opposable thumb!
            for (const sx of [-0.26, 0, 0.26]) {
                const p0 = [sx, 0.04, 0.14], p1 = [sx, 0.06, 0.34], p2 = [sx, -0.14, 0.48];
                addM('main', beamBetween(p0, p1, 0.14, 0.14));
                addM('trim', makeSphere(p1, 0.08, 10, 6));
                addM('main', beamBetween(p1, p2, 0.12, 0.12));
            }
            const t0 = [-0.38, -0.04, -0.04], t1 = [-0.48, -0.14, 0.18], t2 = [-0.32, -0.20, 0.34];
            addM('main', beamBetween(t0, t1, 0.14, 0.14));
            addM('trim', makeSphere(t1, 0.085, 10, 6));
            addM('main', beamBetween(t1, t2, 0.12, 0.12));
        } else if (id === 'mech_foot') {
            addM('trim', CM.revolve([[0, 0.12], [0.28, 0.12], [0.34, 0.46], [0, 0.46]], 16));
            addM('main', CM.chamferBox([0, -0.08, -0.02], [0.68, 0.42, 0.56], 0.06));
            for (const sx of [-0.26, 0.26]) {
                addM('main', beamBetween([sx * 0.7, -0.14, 0.12], [sx * 1.15, -0.34, 0.46], 0.26, 0.22));
                addM('trim', CM.chamferBox([sx * 1.15, -0.40, 0.44], [0.24, 0.14, 0.16], 0.02));
            }
            addM('main', beamBetween([0, -0.14, -0.18], [0, -0.36, -0.46], 0.32, 0.22));
            addM('trim', CM.chamferBox([0, -0.44, 0.02], [0.74, 0.10, 0.88], 0.02));
        } else if (id === 'pincer_jaw') {
            // Sculpted serrated combat pincer with reinforced circular pivot knuckle at z=-0.34 + outer hydraulic rib
            const kCyl = CM.revolve([[0, -0.44], [0.22, -0.44], [0.22, 0.44], [0, 0.44]], 18);
            CM.transform(kCyl, p => [p[0] - 0.02, p[1], p[2] * 0.54 - 0.34]);
            addM('trim', kCyl);
            const jaw = [
                [-0.20, -0.42], [0.14, -0.42], [0.42, -0.10], [0.46, 0.22],
                [0.24, 0.48], [0.06, 0.48], [0.22, 0.24], [0.14, 0.10],
                [-0.02, 0.16], [0.06, 0.00], [-0.08, 0.04], [0.00, -0.12], [-0.14, -0.10], [-0.20, -0.24]
            ];
            addM('main', extrudeXZ(jaw, -0.28, 0.28));
            addM('trim', beamBetween([0.14, 0, -0.34], [0.40, 0, 0.16], 0.16, 0.46));
            addM('trim', beamBetween([0.40, 0, 0.16], [0.18, 0, 0.44], 0.14, 0.38));
            addM('glow', CM.chamferBox([0.18, 0, 0.28], [0.08, 0.20, 0.18], 0.015));
        } else if (id === 'claw_gripper') {
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('trim', CM.revolveOn(F, 0, 0, [[0, -0.48], [0.36, -0.48], [0.40, -0.22], [0.38, -0.06], [0.28, -0.02], [0, -0.02]], 20, 0.5));
            addM('main', CM.revolveOn(F, 0, 0, [[0.34, -0.38], [0.44, -0.38], [0.44, -0.20], [0.34, -0.20]], 20, 0.5));
            addM('glow', makeSphere([0, 0, -0.03], 0.13, 12, 8));
            for (let k = 0; k < 3; k++) {
                const a = (k / 3) * TAU + Math.PI * 0.5;
                const cx = Math.cos(a), cy = Math.sin(a);
                const p0 = [cx * 0.30, cy * 0.30, -0.12];
                const p1 = [cx * 0.46, cy * 0.46, 0.16];
                const p2 = [cx * 0.28, cy * 0.28, 0.38];
                const p3 = [cx * 0.12, cy * 0.12, 0.48];
                addM('trim', makeSphere(p0, 0.095, 10, 6));
                addM('main', beamBetween(p0, p1, 0.14, 0.14));
                addM('trim', makeSphere(p1, 0.095, 10, 6));
                addM('main', beamBetween(p1, p2, 0.11, 0.11));
                addM('trim', beamBetween(p2, p3, 0.075, 0.075));
            }
        } else if (id === 'saw_blade') {
            addM('main', CM.revolve([[0, -0.18], [0.38, -0.18], [0.38, 0.18], [0, 0.18]], 24));
            addM('trim', CM.revolve([[0, -0.48], [0.18, -0.48], [0.22, -0.24], [0.22, 0.24], [0.18, 0.48], [0, 0.48]], 18));
            const teeth = 14;
            for (let k = 0; k < teeth; k++) {
                const a = (k / teeth) * TAU;
                const a2 = a + (0.42 / teeth) * TAU;
                const poly = [
                    [Math.cos(a - 0.10) * 0.34, Math.sin(a - 0.10) * 0.34],
                    [Math.cos(a + 0.08) * 0.34, Math.sin(a + 0.08) * 0.34],
                    [Math.cos(a2) * 0.50, Math.sin(a2) * 0.50]
                ];
                addM('main', extrudeXZ(poly, -0.15, 0.15));
            }
            addBoltRingY(addM, 'trim', 0.26, 0.22, 6, 0.06);
        } else if (id === 'drill_cone') {
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('trim', CM.revolveOn(F, 0, 0, [[0, -0.48], [0.46, -0.48], [0.46, -0.26], [0, -0.26]], 18, 0.5));
            addM('main', CM.revolveOn(F, 0, 0, [[0, -0.28], [0.42, -0.28], [0.28, 0.04], [0.14, 0.30], [0, 0.50]], 18, 0.5));
            // Helical auger flutes wrapping cleanly around the cone
            for (let strand = 0; strand < 2; strand++) {
                const pts = [];
                for (let k = 0; k <= 14; k++) {
                    const t = k / 14;
                    const z = -0.24 + t * 0.68;
                    const r = 0.41 * (1 - t * 0.84);
                    const a = strand * Math.PI + t * TAU * 2.2;
                    pts.push([Math.cos(a) * r, Math.sin(a) * r, z]);
                }
                addM('trim', CM.sweep(pts, 0.052, 8, true));
            }
        } else if (id === 'ball_joint') {
            addM('main', makeSphere([0, 0, 0], 0.36, 18, 12));
            addM('trim', CM.revolve([[0.28, -0.48], [0.44, -0.48], [0.44, -0.14], [0.34, -0.14], [0.28, -0.48]], 18));
            addM('trim', CM.revolve([[0.28, 0.14], [0.34, 0.14], [0.44, 0.48], [0.28, 0.48], [0.28, 0.14]], 18));
            for (const sx of [-0.40, 0.40]) addM('trim', CM.chamferBox([sx, 0, 0], [0.14, 0.24, 0.24], 0.03));
            addM('glow', CM.revolve([[0.34, -0.05], [0.38, -0.05], [0.38, 0.05], [0.34, 0.05]], 18));
        } else if (id === 'mech_torso') {
            // Sculpted heroic V-taper mech chest with angled pectoral armor, collar cowl, ab pistons & recessed reactor ring
            const rings = [
                octRingZ(0, 0.28, 0.24, 0.34).map(([x, z]) => [x, -0.46, z]),
                octRingZ(0, 0.34, 0.30, 0.32).map(([x, z]) => [x, -0.16, z]),
                octRingZ(0, 0.49, 0.44, 0.24).map(([x, z]) => [x, 0.20, z]),
                octRingZ(0, 0.44, 0.38, 0.28).map(([x, z]) => [x, 0.44, z])
            ];
            addM('main', loftRings(rings, true));
            for (const sx of [-0.26, 0.26]) {
                addM('main', CM.chamferBox([sx, 0.16, 0.36], [0.34, 0.30, 0.20], 0.045));
                addM('trim', CM.chamferBox([sx, 0.08, 0.46], [0.22, 0.04, 0.05], 0.01));
                addM('trim', CM.chamferBox([sx, 0.18, 0.46], [0.22, 0.04, 0.05], 0.01));
                addM('trim', CM.chamferBox([sx * 1.15, 0.42, 0], [0.26, 0.14, 0.56], 0.03));
                addM('trim', beamBetween([sx * 0.72, -0.42, 0.20], [sx * 0.92, -0.06, 0.28], 0.08, 0.08));
            }
            addM('trim', CM.chamferBox([0, 0.42, -0.10], [0.46, 0.16, 0.36], 0.03));
            addM('trim', CM.chamferBox([0, 0.08, -0.40], [0.60, 0.54, 0.22], 0.04));
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('trim', CM.revolveOn(F, 0, 0.14, [[0.10, 0.36], [0.16, 0.36], [0.16, 0.48], [0.10, 0.48]], 18, 0.5));
            addM('glow', CM.revolveOn(F, 0, 0.14, [[0, 0.38], [0.11, 0.38], [0.11, 0.46], [0, 0.46]], 16, 0.5));
        } else if (id === 'mech_head') {
            // Sleek armored combat helmet with sloped brow visor cowl, cheek plates, chin grille & dual comms fins
            addM('main', CM.chamferBox([0, 0.04, -0.04], [0.80, 0.66, 0.84], 0.12));
            addM('main', CM.chamferBox([0, 0.26, 0.10], [0.78, 0.18, 0.74], 0.05));
            addM('trim', CM.chamferBox([0, -0.28, 0.08], [0.58, 0.24, 0.70], 0.05));
            addM('trim', CM.chamferBox([0, 0.40, -0.04], [0.22, 0.18, 0.80], 0.04));
            for (const sx of [-0.34, 0.34]) addM('main', CM.chamferBox([sx, -0.12, 0.16], [0.18, 0.28, 0.56], 0.04));
            // Recessed glowing optical visor slit
            addM('glow', CM.chamferBox([0, 0.08, 0.38], [0.56, 0.11, 0.08], 0.015));
            addM('trim', CM.chamferBox([0, 0.08, 0.41], [0.06, 0.13, 0.06], 0.01));
            for (const sx of [-0.45, 0.45]) {
                addM('trim', CM.chamferBox([sx, 0.02, -0.06], [0.12, 0.34, 0.34], 0.03));
                addM('trim', beamBetween([sx, 0.16, -0.08], [sx * 1.06, 0.48, -0.26], 0.055, 0.055));
            }
        } else if (id === 'mech_leg') {
            // Multi-plate armored bipedal mech leg: hip socket, sculpted thigh fairing, angled knee shield, hydraulic calf & twin-toe foot
            addM('trim', CM.chamferBox([0, 0.43, 0], [0.54, 0.14, 0.54], 0.04));
            addM('main', beamBetween([0, 0.38, 0], [0, 0.06, 0.14], 0.50, 0.46));
            for (const sx of [-0.28, 0.28]) addM('main', CM.chamferBox([sx, 0.22, 0.06], [0.14, 0.34, 0.42], 0.035));
            addM('trim', beamBetween([0, 0.34, -0.16], [0, 0.04, -0.08], 0.14, 0.14));
            // Sculpted knee armor cowl + joint drum
            addM('main', CM.chamferBox([0, 0.08, 0.28], [0.54, 0.24, 0.26], 0.05));
            addM('trim', CM.chamferBox([0, 0.06, 0.14], [0.60, 0.16, 0.24], 0.04));
            addM('glow', CM.chamferBox([0, 0.10, 0.41], [0.22, 0.06, 0.04], 0.01));
            // Tapered shin greave + rear calf thruster + ankle piston
            addM('main', beamBetween([0, 0.04, 0.10], [0, -0.34, -0.06], 0.44, 0.44));
            addM('main', CM.chamferBox([0, -0.14, 0.14], [0.46, 0.36, 0.20], 0.04));
            addM('trim', CM.chamferBox([0, -0.14, -0.20], [0.36, 0.28, 0.22], 0.04));
            addM('trim', CM.chamferBox([0, -0.44, 0.04], [0.68, 0.14, 0.84], 0.03));
            for (const sx of [-0.21, 0.21]) addM('main', CM.chamferBox([sx, -0.42, 0.34], [0.24, 0.14, 0.30], 0.03));
        } else if (id === 'pauldron') {
            const dome = CM.revolve([[0, -0.32], [0.46, -0.32], [0.48, -0.04], [0.40, 0.28], [0.22, 0.44], [0, 0.48]], 18);
            addM('main', dome);
            addM('trim', CM.revolve([[0.42, -0.38], [0.50, -0.38], [0.50, -0.22], [0.42, -0.22]], 18));
            addM('trim', CM.chamferBox([0, 0.26, 0], [0.16, 0.46, 0.86], 0.03));
            addM('glow', CM.chamferBox([0.38, 0.04, 0], [0.16, 0.16, 0.28], 0.02));
        } else if (id === 'bot_flipper') {
            const side = [[-0.46, -0.48], [-0.46, 0.48], [-0.24, 0.48], [0.46, -0.42], [0.46, -0.48]];
            addM('main', extrudeX(side, 0.46));
            addM('trim', CM.chamferBox([0, -0.44, 0.44], [0.98, 0.09, 0.14], 0.015));
            for (const sx of [-0.36, 0.36]) addM('trim', beamBetween([sx, -0.32, 0.36], [sx, 0.36, -0.36], 0.10, 0.10));
            addM('trim', CM.chamferBox([0, 0.30, -0.42], [0.92, 0.24, 0.14], 0.03));
        } else if (id === 'spider_leg') {
            const p0 = [0, 0.04, -0.44], p1 = [0, 0.44, -0.06], p2 = [0, 0.18, 0.28], p3 = [0, -0.48, 0.44];
            addM('trim', makeSphere(p0, 0.16, 12, 8));
            addM('main', beamBetween(p0, p1, 0.22, 0.24));
            addM('trim', makeSphere(p1, 0.18, 12, 8));
            addM('main', beamBetween(p1, p2, 0.18, 0.20));
            addM('trim', makeSphere(p2, 0.14, 12, 8));
            addM('trim', beamBetween(p2, p3, 0.12, 0.12));
        } else if (id === 'gear_cog') {
            addM('main', CM.revolve([[0.18, -0.30], [0.39, -0.30], [0.39, 0.30], [0.18, 0.30]], 24));
            addM('trim', CM.revolve([[0, -0.46], [0.18, -0.46], [0.22, -0.28], [0.22, 0.28], [0.18, 0.46], [0, 0.46]], 18));
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU;
                addM('trim', beamBetween([Math.cos(a) * 0.14, 0, Math.sin(a) * 0.14], [Math.cos(a) * 0.34, 0, Math.sin(a) * 0.34], 0.10, 0.28));
            }
            const teeth = 12;
            for (let k = 0; k < teeth; k++) {
                const a = (k / teeth) * TAU;
                const d = [Math.cos(a), 0, Math.sin(a)];
                addM('main', beamBetween([d[0] * 0.35, 0, d[2] * 0.35], [d[0] * 0.50, 0, d[2] * 0.50], 0.11, 0.54));
            }

        // ── PROPS, FANTASY & NATURE ─────────────────────────────────────────
        } else if (id === 'sword_blade') {
            // Diamond-section beveled combat blade with winged crossguard, ridged leather grip & faceted pommel
            const rings = [
                [[0, -0.18, 0.28], [0.24, -0.18, 0], [0, -0.18, -0.28], [-0.24, -0.18, 0]],
                [[0, 0.28, 0.22], [0.19, 0.28, 0], [0, 0.28, -0.22], [-0.19, 0.28, 0]],
                [[0, 0.50, 0.02], [0.02, 0.50, 0], [0, 0.50, -0.02], [-0.02, 0.50, 0]]
            ];
            addM('main', loftRings(rings, true));
            addM('glow', CM.chamferBox([0, 0.08, 0], [0.06, 0.52, 0.34], 0.012));
            addM('trim', CM.chamferBox([0, -0.20, 0], [0.96, 0.09, 0.72], 0.025));
            for (const sx of [-0.46, 0.46]) addM('trim', beamBetween([sx * 0.7, -0.20, 0], [sx, -0.12, 0], 0.14, 0.48));
            addM('trim', CM.revolve([[0, -0.44], [0.14, -0.44], [0.11, -0.34], [0.14, -0.28], [0.11, -0.22], [0, -0.22]], 14));
            addM('trim', makeSphere([0, -0.46, 0], 0.16, 12, 8));
            addM('glow', makeSphere([0, -0.20, 0.34], 0.08, 10, 6));
        } else if (id === 'tower_shield') {
            // Curved armored heater/tower shield with riveted outer steel rim, central cross-rib, embossed glowing boss & rear arm straps
            const body = [[-0.46, 0.42], [0, 0.50], [0.46, 0.42], [0.44, -0.06], [0.28, -0.34], [0, -0.50], [-0.28, -0.34], [-0.44, -0.06]];
            addM('main', extrudeZ(body, 0.22));
            const rim = [[-0.49, 0.44], [0, 0.52], [0.49, 0.44], [0.47, -0.06], [0.30, -0.36], [0, -0.52], [-0.30, -0.36], [-0.47, -0.06]];
            addM('trim', extrudeZ(rim, 0.14));
            addM('trim', CM.chamferBox([0, 0, 0.24], [0.10, 0.88, 0.10], 0.02));
            addM('trim', CM.chamferBox([0, 0.10, 0.24], [0.80, 0.10, 0.10], 0.02));
            addM('trim', CM.chamferBox([0, 0.10, 0.28], [0.24, 0.30, 0.18], 0.04));
            addM('glow', CM.chamferBox([0, 0.10, 0.36], [0.12, 0.18, 0.06], 0.015));
            for (const pt of [[-0.40, 0.36], [0.40, 0.36], [-0.38, -0.04], [0.38, -0.04], [-0.22, -0.30], [0.22, -0.30]]) {
                addM('trim', makeSphere([pt[0], pt[1], 0.24], 0.038, 6, 5));
            }
            addM('trim', CM.chamferBox([0, 0.04, -0.25], [0.44, 0.48, 0.18], 0.03));
        } else if (id === 'crystal') {
            addM('trim', CM.revolve([[0, -0.48], [0.45, -0.48], [0.38, -0.30], [0, -0.30]], 9));
            const spire = (x, y, z, r, h, tiltX, tiltZ) => {
                const m = CM.revolve([[0, 0], [r, 0], [r * 0.86, h * 0.72], [0, h]], 6);
                const cx = Math.cos(tiltX), sx = Math.sin(tiltX), cz = Math.cos(tiltZ), sz = Math.sin(tiltZ);
                CM.transform(m, p => {
                    const y1 = p[1] * cx - p[2] * sx, z1 = p[1] * sx + p[2] * cx;
                    const x2 = p[0] * cz - y1 * sz, y2 = p[0] * sz + y1 * cz;
                    return [x2 + x, y2 + y, z1 + z];
                });
                return m;
            };
            addM('main', spire(0, -0.36, 0, 0.19, 0.88, 0.05, -0.04));
            addM('main', spire(-0.20, -0.38, 0.10, 0.14, 0.64, 0.28, 0.34));
            addM('main', spire(0.21, -0.38, -0.08, 0.15, 0.68, -0.24, -0.32));
            addM('main', spire(0.06, -0.38, 0.22, 0.12, 0.50, 0.38, -0.14));
            addM('main', spire(-0.14, -0.38, -0.20, 0.11, 0.44, -0.36, 0.22));
            addM('main', spire(0.24, -0.38, 0.16, 0.09, 0.36, 0.32, -0.38));
        } else if (id === 'boulder') {
            // Layered natural crag boulder cluster: main faceted rock mass + 3 embedded outcrop stones for rich silhouette
            const rockMass = (cx, cy, cz, r, seed) => {
                const m = makeSphere([0, 0, 0], r, 10, 7);
                CM.transform(m, p => {
                    const n = 1 + 0.18 * Math.sin(p[0] * 7.5 + seed + p[1] * 4.3) * Math.cos(p[2] * 6.8 - p[0] * 3.4 + seed);
                    const y = p[1] < -r * 0.45 ? -r * 0.86 + (p[1] + r * 0.45) * 0.22 : p[1] * n;
                    return [cx + p[0] * n, cy + y, cz + p[2] * n];
                });
                return m;
            };
            addM('main', rockMass(-0.04, 0.02, 0, 0.42, 0.4));
            addM('main', rockMass(0.28, -0.18, 0.18, 0.24, 2.1));
            addM('main', rockMass(-0.28, -0.22, -0.14, 0.22, 4.3));
            addM('trim', rockMass(0.14, -0.28, -0.24, 0.17, 5.7));
        } else if (id === 'tree_canopy') {
            // Lush 10-cluster layered organic foliage crown with irregular leaf lobes & visible dark branch forks underneath
            const puffs = [
                [0, 0.18, 0, 0.30], [-0.24, -0.02, 0.16, 0.22], [0.24, 0.00, 0.14, 0.22],
                [0.08, -0.04, -0.24, 0.23], [-0.20, 0.06, -0.18, 0.21], [0.18, 0.20, -0.06, 0.20],
                [-0.16, 0.24, 0.10, 0.19], [0.02, 0.34, -0.04, 0.18], [0.28, -0.14, -0.08, 0.17], [-0.28, -0.14, -0.02, 0.17]
            ];
            for (const [x, y, z, r] of puffs) addM('main', makeSphere([x, y, z], r, 10, 7));
            for (let k = 0; k < 3; k++) {
                const a = (k / 3) * TAU;
                addM('trim', beamBetween([0, -0.36, 0], [Math.cos(a) * 0.24, -0.08, Math.sin(a) * 0.24], 0.09, 0.09));
            }
        } else if (id === 'tree_trunk') {
            // Gnarled ancient tree trunk with 5 buttress roots gripping the earth, organic tapered bend, bark ribs & 4 forked upper boughs
            const rings = [];
            for (let k = 0; k <= 8; k++) {
                const t = k / 8;
                const y = -0.48 + t * 0.78;
                const r = (0.34 * (1 - t * 0.50)) + (t < 0.2 ? (0.2 - t) * 0.45 : 0);
                const ox = Math.sin(t * Math.PI) * 0.05;
                const ring = [];
                for (let s = 0; s < 10; s++) {
                    const a = (s / 10) * TAU;
                    const flute = 1 + 0.10 * Math.sin(a * 5 + t * 2.5);
                    ring.push([ox + Math.cos(a) * r * flute, y, Math.sin(a) * r * flute]);
                }
                rings.push(ring);
            }
            addM('main', loftRings(rings, true));
            for (let k = 0; k < 5; k++) {
                const a = (k / 5) * TAU + 0.3;
                addM('main', beamBetween([Math.cos(a) * 0.16, -0.22, Math.sin(a) * 0.16], [Math.cos(a) * 0.47, -0.46, Math.sin(a) * 0.47], 0.15, 0.14));
            }
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU + 0.4;
                const mid = [Math.cos(a) * 0.22, 0.30, Math.sin(a) * 0.22];
                const tip = [Math.cos(a) * 0.44, 0.49, Math.sin(a) * 0.44];
                addM('main', beamBetween([0, 0.16, 0], mid, 0.15, 0.15));
                addM('main', beamBetween(mid, tip, 0.10, 0.10));
            }
        } else if (id === 'brazier') {
            // Ornate fluted wrought-iron fire brazier with tripod scrolled legs, stretcher ring, glowing ember bed & 4 curling flame tongues
            out.glowColor = '#ff6a1a';
            addM('main', CM.revolve([[0, 0.02], [0.28, 0.02], [0.46, 0.24], [0.42, 0.30], [0.22, 0.10], [0, 0.10]], 20));
            addM('trim', CM.revolve([[0.42, 0.22], [0.50, 0.22], [0.50, 0.32], [0.42, 0.32]], 20));
            addM('trim', CM.revolve([[0.28, -0.22], [0.35, -0.22], [0.35, -0.15], [0.28, -0.15]], 18));
            for (let k = 0; k < 3; k++) {
                const a = (k / 3) * TAU;
                const cx = Math.cos(a), cz = Math.sin(a);
                addM('trim', beamBetween([cx * 0.24, 0.06, cz * 0.24], [cx * 0.42, -0.48, cz * 0.42], 0.095, 0.095));
                addM('trim', makeSphere([cx * 0.42, -0.45, cz * 0.42], 0.065, 8, 6));
            }
            addM('glow', CM.revolve([[0, 0.10], [0.28, 0.14], [0.22, 0.24], [0, 0.24]], 14));
            for (const [ox, oz, br, h] of [[0, 0, 0.14, 0.38], [0.10, 0.06, 0.09, 0.26], [-0.10, 0.04, 0.09, 0.24], [0.02, -0.10, 0.08, 0.22]]) {
                const fl = CM.revolve([[0, 0], [br, 0.04], [br * 0.65, h * 0.5], [0, h]], 8);
                CM.transform(fl, p => [p[0] + ox, p[1] + 0.14, p[2] + oz]);
                addM('glow', fl);
            }
        } else if (id === 'banner') {
            // Heraldic medieval wall banner with spear-tip crossbar, hanging loops, gently rippling swallowtail cloth & raised emblem crest
            addM('trim', CM.revolve([[0, -0.48], [0.04, -0.48], [0.04, 0.48], [0, 0.48]], 10));
            CM.transform(out.trim[out.trim.length - 1], p => [p[1], p[0] + 0.44, p[2]]);
            for (const sx of [-0.48, 0.48]) {
                const fin = CM.revolve([[0, 0], [0.06, 0.03], [0, 0.11]], 8);
                CM.transform(fin, p => [sx + (sx > 0 ? p[1] : -p[1]), 0.44 + p[0], p[2]]);
                addM('trim', fin);
            }
            for (const sx of [-0.30, 0, 0.30]) addM('trim', CM.chamferBox([sx, 0.42, 0], [0.055, 0.10, 0.14], 0.012));
            // Rippled curved swallowtail drape lofted vertically
            const clothRings = [];
            for (let j = 0; j <= 6; j++) {
                const t = j / 6;
                const y = 0.40 - t * 0.72;
                const wave = Math.sin(t * Math.PI * 1.4) * 0.05;
                const hw = 0.40 - t * 0.02;
                clothRings.push([[-hw, y, wave + 0.035], [hw, y, wave + 0.035], [hw, y, wave - 0.035], [-hw, y, wave - 0.035]]);
            }
            addM('main', loftRings(clothRings, true));
            for (const sx of [-1, 1]) {
                addM('main', extrudeZ([[sx * 0.38, -0.30], [sx * 0.04, -0.30], [sx * 0.38, -0.48]], 0.04));
            }
            addM('trim', CM.chamferBox([0, 0.08, 0.07], [0.28, 0.32, 0.07], 0.02));
            addM('trim', CM.chamferBox([0, -0.28, 0.05], [0.76, 0.05, 0.06], 0.01));
        } else if (id === 'ladder') {
            // Heavy industrial/ship access ladder with chamfered side rails, grooved anti-slip rungs, top wall hooks & foot pads
            for (const sx of [-0.38, 0.38]) {
                addM('main', CM.chamferBox([sx, 0, 0], [0.11, 0.96, 0.44], 0.02));
                addM('trim', CM.chamferBox([sx, -0.47, 0], [0.16, 0.06, 0.56], 0.015));
                addM('trim', beamBetween([sx, 0.44, 0], [sx, 0.48, -0.38], 0.10, 0.09));
                addM('trim', beamBetween([sx, 0.48, -0.38], [sx, 0.30, -0.42], 0.10, 0.09));
            }
            for (let k = 0; k < 6; k++) {
                const y = -0.38 + (k / 5) * 0.74;
                addM('trim', CM.chamferBox([0, y, 0], [0.74, 0.055, 0.32], 0.015));
            }
        } else if (id === 'anvil_block') {
            // Kinetic warhammer / forge crusher head with beveled striking faces, side fuller channels, glowing power bands & haft socket
            addM('main', CM.chamferBox([0, 0.14, 0], [0.88, 0.56, 0.88], 0.08));
            for (const sz of [-0.45, 0.45]) {
                addM('trim', CM.chamferBox([0, 0.14, sz], [0.76, 0.46, 0.12], 0.03));
                addM('main', CM.chamferBox([0, 0.14, sz * 1.12], [0.58, 0.34, 0.06], 0.02));
            }
            for (const sx of [-0.45, 0.45]) {
                addM('trim', CM.chamferBox([sx, 0.14, 0], [0.08, 0.40, 0.62], 0.02));
                addM('glow', CM.chamferBox([sx * 1.06, 0.14, 0], [0.05, 0.12, 0.48], 0.015));
            }
            addM('trim', CM.revolve([[0, -0.48], [0.22, -0.48], [0.18, -0.14], [0, -0.14]], 14));
            addM('trim', CM.chamferBox([0, 0.44, 0], [0.44, 0.09, 0.44], 0.02));

        // ── EXPANDED CORE SHAPES ────────────────────────────────────────────
        } else if (id === 'half_cyl') {
            // Ribbed arched tunnel vault with bolted end flanges, longitudinal crown spine & side anchor shoes
            const poly = [];
            for (let k = 0; k <= 20; k++) {
                const a = (k / 20) * Math.PI;
                poly.push([Math.cos(a) * 0.46, -0.44 + Math.sin(a) * 0.86]);
            }
            addM('main', extrudeZ(poly, 0.44));
            for (const sz of [-0.44, -0.15, 0.15, 0.44]) {
                const rib = [];
                for (let k = 0; k <= 16; k++) {
                    const a = (k / 16) * Math.PI;
                    rib.push([Math.cos(a) * 0.50, -0.44 + Math.sin(a) * 0.92]);
                }
                const m = extrudeZ(rib, sz === -0.44 || sz === 0.44 ? 0.045 : 0.028);
                CM.transform(m, p => [p[0], p[1], p[2] + sz]);
                addM('trim', m);
            }
            addM('trim', CM.chamferBox([0, 0.46, 0], [0.14, 0.08, 0.96], 0.018));
            addM('trim', CM.chamferBox([0, -0.45, 0], [1.0, 0.09, 0.98], 0.018));
            for (const sx of [-0.46, 0.46]) for (const sz of [-0.30, 0, 0.30]) {
                addM('trim', CM.chamferBox([sx, -0.36, sz], [0.10, 0.16, 0.10], 0.015));
            }
        } else if (id === 'pyramid') {
            // Ceremonial stepped temple ziggurat with front/rear stair ramps, beveled corner buttresses & glowing capstone altar
            const tiers = [[0.98, -0.38, 0.20], [0.78, -0.18, 0.20], [0.58, 0.02, 0.20], [0.38, 0.22, 0.18]];
            for (const [w, y, h] of tiers) {
                addM('main', CM.chamferBox([0, y, 0], [w, h, w], 0.022));
                addM('trim', CM.chamferBox([0, y + h * 0.46, 0], [w + 0.03, 0.035, w + 0.03], 0.01));
            }
            for (const sz of [-1, 1]) {
                addM('trim', beamBetween([0, -0.44, sz * 0.49], [0, 0.30, sz * 0.16], 0.24, 0.12));
                for (const sx of [-0.14, 0.14]) addM('trim', beamBetween([sx, -0.40, sz * 0.49], [sx, 0.34, sz * 0.16], 0.05, 0.10));
            }
            addM('trim', CM.chamferBox([0, 0.36, 0], [0.30, 0.14, 0.30], 0.02));
            addM('glow', CM.revolve([[0, 0.41], [0.14, 0.41], [0.02, 0.51], [0, 0.52]], 4));
            addM('trim', CM.chamferBox([0, -0.47, 0], [1.0, 0.07, 1.0], 0.015));
        } else if (id === 'quarter_pipe') {
            // Armored concave hull fillet / cove with curved structural ribs, beveled mounting flanges & bolts
            const poly = [[-0.48, -0.48], [0.48, -0.48], [0.48, -0.36]];
            for (let k = 0; k <= 14; k++) {
                const a = (k / 14) * Math.PI * 0.5;
                poly.push([0.46 - Math.sin(a) * 0.80, 0.46 - Math.cos(a) * 0.80]);
            }
            poly.push([-0.48, 0.48]);
            addM('main', extrudeZ(poly, 0.44));
            for (const sz of [-0.44, 0, 0.44]) {
                const rib = extrudeZ(poly.map(([x, y]) => [x * 1.01, y * 1.01]), 0.036);
                CM.transform(rib, p => [p[0], p[1], p[2] + sz]);
                addM('trim', rib);
            }
            addM('trim', CM.chamferBox([-0.44, 0, 0], [0.10, 0.98, 0.96], 0.018));
            addM('trim', CM.chamferBox([0, -0.44, 0], [0.98, 0.10, 0.96], 0.018));
        } else if (id === 'oct_ring') {
            // True 8-sided chamfered octagonal bulkhead frame with corner lock gussets & recessed frame lip
            const pts = [];
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * TAU + Math.PI / 8;
                pts.push([Math.cos(a) * 0.46, Math.sin(a) * 0.46, 0]);
            }
            for (let k = 0; k < 8; k++) {
                const a = pts[k], b = pts[(k + 1) % 8];
                addM('main', beamBetween(a, b, 0.86, 0.14));
                addM('trim', CM.chamferBox([a[0], a[1], 0], [0.15, 0.15, 0.96], 0.025));
                const mid = scale(add(a, b), 0.44);
                addM('trim', CM.chamferBox([mid[0], mid[1], 0], [0.10, 0.10, 0.92], 0.018));
            }
            addM('glow', CM.chamferBox([0, 0.39, 0.45], [0.26, 0.05, 0.05], 0.01));

        // ── EXPANDED VEHICLE / MARINE / AVIATION ────────────────────────────
        } else if (id === 'boat_hull') {
            // Curved multi-ribbed ship/boat hull with flared bowsprit stem, gunwale cap rails, recessed plank deck & transom trim
            const rings = [
                [[-0.42, 0.34, -0.48], [0.42, 0.34, -0.48], [0.40, 0.04, -0.48], [0.34, -0.22, -0.48], [0.15, -0.45, -0.48], [-0.15, -0.45, -0.48], [-0.34, -0.22, -0.48], [-0.40, 0.04, -0.48]],
                [[-0.48, 0.36, -0.08], [0.48, 0.36, -0.08], [0.46, 0.02, -0.08], [0.37, -0.24, -0.08], [0.14, -0.48, -0.08], [-0.14, -0.48, -0.08], [-0.37, -0.24, -0.08], [-0.46, 0.02, -0.08]],
                [[-0.38, 0.40, 0.24], [0.38, 0.40, 0.24], [0.32, 0.06, 0.24], [0.22, -0.18, 0.24], [0.07, -0.38, 0.24], [-0.07, -0.38, 0.24], [-0.22, -0.18, 0.24], [-0.32, 0.06, 0.24]],
                [[-0.04, 0.46, 0.49], [0.04, 0.46, 0.49], [0.035, 0.24, 0.49], [0.03, 0.06, 0.49], [0.02, -0.14, 0.49], [-0.02, -0.14, 0.49], [-0.03, 0.06, 0.49], [-0.035, 0.24, 0.49]]
            ];
            addM('main', loftRings(rings, true));
            // Keel spine, curved stempost & angled bowsprit spar
            addM('trim', CM.chamferBox([0, -0.44, -0.08], [0.10, 0.14, 0.80], 0.02));
            addM('trim', beamBetween([0, -0.38, 0.26], [0, 0.46, 0.49], 0.09, 0.11));
            addM('trim', beamBetween([0, 0.44, 0.38], [0, 0.54, 0.62], 0.07, 0.07));
            // Raised bulwark rails, hull rub-strake, deck cargo hatch & transverse thwarts
            for (const sx of [-1, 1]) {
                addM('trim', beamBetween([sx * 0.43, 0.39, -0.47], [sx * 0.48, 0.41, -0.08], 0.08, 0.11));
                addM('trim', beamBetween([sx * 0.48, 0.41, -0.08], [sx * 0.38, 0.44, 0.24], 0.08, 0.11));
                addM('trim', beamBetween([sx * 0.38, 0.44, 0.24], [sx * 0.04, 0.48, 0.48], 0.08, 0.11));
                addM('trim', beamBetween([sx * 0.41, 0.12, -0.47], [sx * 0.47, 0.12, -0.08], 0.055, 0.06));
                addM('trim', beamBetween([sx * 0.47, 0.12, -0.08], [sx * 0.34, 0.16, 0.24], 0.055, 0.06));
            }
            addM('trim', CM.chamferBox([0, 0.39, -0.16], [0.42, 0.10, 0.38], 0.02));
            for (const sz of [-0.46, -0.02, 0.22]) addM('trim', CM.chamferBox([0, 0.38, sz], [sz > 0 ? 0.64 : 0.84, 0.06, 0.08], 0.015));
        } else if (id === 'sail_mast') {
            // Tapered wooden mast with crow's nest, upper/lower yardarms, continuous curved lofted billowing sail & shrouds
            addM('trim', CM.revolve([[0, -0.48], [0.085, -0.48], [0.068, 0.10], [0.048, 0.48], [0, 0.50]], 14));
            for (const y of [-0.26, 0.32]) {
                addM('trim', CM.chamferBox([0, y, 0.06], [0.96, 0.055, 0.065], 0.015));
                for (const sx of [-0.48, 0.48]) addM('trim', makeSphere([sx, y, 0.06], 0.042, 8, 6));
            }
            // Continuous billowing sail cloth lofted smoothly from top yardarm to bottom boom!
            const vSegs = 8, hSegs = 6;
            const sailRings = [];
            for (let j = 0; j <= vSegs; j++) {
                const tv = j / vSegs;
                const y = -0.25 + tv * 0.56;
                const vBulge = Math.sin(tv * Math.PI);
                const halfW = 0.44 - Math.abs(tv - 0.5) * 0.05;
                const front = [], back = [];
                for (let i = 0; i <= hSegs; i++) {
                    const th = i / hSegs;
                    const x = -halfW + th * halfW * 2;
                    const hBulge = Math.sin(th * Math.PI);
                    const z = 0.07 + vBulge * (0.20 + hBulge * 0.16);
                    front.push([x, y, z + 0.018]);
                    back.unshift([x, y, z - 0.018]);
                }
                sailRings.push(front.concat(back));
            }
            addM('main', loftRings(sailRings, true));
            // Crow's nest fighting top, mast rings, rigging stays & top pennant
            addM('trim', CM.revolve([[0, 0.36], [0.16, 0.38], [0.18, 0.44], [0.14, 0.44], [0.12, 0.40], [0, 0.40]], 12));
            for (const sx of [-0.42, 0.42]) {
                addM('trim', beamBetween([sx, -0.26, 0.06], [sx * 0.22, 0.36, 0.02], 0.022, 0.022));
                addM('trim', beamBetween([sx, 0.32, 0.06], [0, 0.46, 0.02], 0.022, 0.022));
            }
            addM('trim', extrudeX([[0.46, 0.02], [0.50, 0.02], [0.47, 0.34]], 0.018));
        } else if (id === 'propeller') {
            // Streamlined spinner nose cone + 3 sculpted twisted/tapered airfoil propeller blades + root collars
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('trim', CM.revolveOn(F, 0, 0, [[0, -0.34], [0.19, -0.34], [0.21, -0.02], [0.14, 0.24], [0.06, 0.40], [0, 0.48]], 22, 0.5));
            addM('trim', CM.revolveOn(F, 0, 0, [[0.18, -0.34], [0.24, -0.34], [0.24, -0.22], [0.18, -0.22]], 22, 0.5));
            for (let k = 0; k < 3; k++) {
                const a = (k / 3) * TAU;
                const ca = Math.cos(a), sa = Math.sin(a);
                const tx = -sa, ty = ca;
                const bladeRings = [];
                const stns = [
                    [0.14, 0.045, 0.032, 0.55],
                    [0.24, 0.095, 0.024, 0.42],
                    [0.36, 0.105, 0.018, 0.30],
                    [0.46, 0.075, 0.014, 0.22],
                    [0.50, 0.028, 0.010, 0.18]
                ];
                for (const [r, chord, thick, pitch] of stns) {
                    const cp = Math.cos(pitch), sp = Math.sin(pitch);
                    const rx = ca * r, ry = sa * r;
                    const ring = [];
                    for (let s = 0; s < 8; s++) {
                        const ang = (s / 8) * TAU;
                        const u = Math.cos(ang) * chord, v = Math.sin(ang) * thick;
                        const lu = u * cp - v * sp, lz = u * sp + v * cp;
                        ring.push([rx + tx * lu, ry + ty * lu, lz]);
                    }
                    bladeRings.push(ring);
                }
                addM('main', loftRings(bladeRings, true));
                addM('trim', makeSphere([ca * 0.16, sa * 0.16, 0], 0.065, 10, 6));
            }
        } else if (id === 'handlebar') {
            // Dual telescopic motorcycle suspension forks, lower sliders, triple-tree clamps, swept grips, instrument cluster & twin cowl headlight
            for (const sx of [-0.20, 0.20]) {
                addM('trim', beamBetween([sx, -0.46, 0.28], [sx, -0.02, 0.04], 0.11, 0.11));
                addM('main', beamBetween([sx, -0.02, 0.04], [sx, 0.38, -0.16], 0.075, 0.075));
                addM('trim', CM.chamferBox([sx, -0.42, 0.28], [0.14, 0.14, 0.16], 0.025));
            }
            for (const [y, z] of [[-0.02, 0.04], [0.28, -0.12]]) {
                addM('trim', CM.chamferBox([0, y, z], [0.50, 0.08, 0.16], 0.02));
            }
            // Swept handlebars, rubber grips, brake levers & mirrors
            for (const sx of [-1, 1]) {
                addM('trim', beamBetween([sx * 0.14, 0.34, -0.14], [sx * 0.46, 0.36, -0.26], 0.055, 0.055));
                addM('main', beamBetween([sx * 0.34, 0.35, -0.21], [sx * 0.49, 0.36, -0.27], 0.075, 0.075));
                addM('trim', beamBetween([sx * 0.34, 0.34, -0.16], [sx * 0.44, 0.33, -0.19], 0.028, 0.028));
            }
            // Sculpted headlight cowl + glowing twin headlamp bezel + mini angled speedometer dash
            addM('main', CM.chamferBox([0, 0.16, 0.12], [0.34, 0.24, 0.28], 0.05));
            addM('trim', CM.chamferBox([0, 0.16, 0.25], [0.30, 0.18, 0.08], 0.02));
            addM('glow', CM.chamferBox([0, 0.16, 0.29], [0.24, 0.12, 0.05], 0.015));
            addM('trim', CM.chamferBox([0, 0.36, -0.02], [0.26, 0.10, 0.14], 0.02));
            addM('glow', CM.chamferBox([0, 0.41, -0.02], [0.18, 0.04, 0.09], 0.01));
        } else if (id === 'spoiler_wing') {
            // Cambered curved airfoil rear wing + upper Gurney flap + sculpted swan-neck pylons + slotted aero endplates
            const airfoil = [[0.22, -0.26], [0.27, -0.10], [0.25, 0.16], [0.20, 0.30], [0.16, 0.14], [0.15, -0.12], [0.18, -0.28]];
            addM('main', extrudeX(airfoil, 0.46));
            const upperFlap = [[0.34, -0.34], [0.39, -0.20], [0.36, -0.08], [0.31, -0.22]];
            addM('trim', extrudeX(upperFlap, 0.45));
            const endplate = [[0.06, 0.34], [0.42, 0.16], [0.46, -0.38], [0.12, -0.36]];
            for (const sx of [-0.46, 0.46]) {
                const ep = extrudeX(endplate, 0.032);
                CM.transform(ep, p => [p[0] + sx, p[1], p[2]]);
                addM('trim', ep);
            }
            for (const sx of [-0.26, 0.26]) {
                addM('trim', beamBetween([sx, -0.46, 0.18], [sx, -0.02, 0.04], 0.06, 0.18));
                addM('trim', beamBetween([sx, -0.02, 0.04], [sx, 0.26, -0.04], 0.06, 0.16));
                addM('trim', CM.chamferBox([sx, -0.46, 0.18], [0.16, 0.07, 0.30], 0.015));
            }
            addM('glow', CM.chamferBox([0, 0.22, -0.28], [0.48, 0.05, 0.05], 0.01));

        // ── EXPANDED ARCHITECTURE ───────────────────────────────────────────
        } else if (id === 'arch_bridge') {
            // Arched stone bridge with clean extruded vault spandrels, stone parapet walls, keystone & deck
            addM('main', CM.chamferBox([0, 0.28, 0], [0.94, 0.16, 0.98], 0.02));
            for (const sx of [-0.44, 0.44]) {
                addM('trim', CM.chamferBox([sx, 0.43, 0], [0.12, 0.18, 0.98], 0.02));
                for (const sz of [-0.42, 0, 0.42]) {
                    addM('trim', CM.chamferBox([sx, 0.46, sz], [0.15, 0.24, 0.14], 0.02));
                }
            }
            // Side masonry spandrel + semicircular arch cut out cleanly in YZ extruded across X
            const segs = 12;
            const spandrel = [[-0.48, -0.48], [0.24, -0.48], [0.24, 0.48], [-0.48, 0.48], [-0.48, 0.34]];
            for (let k = 0; k <= segs; k++) {
                const a = (k / segs) * Math.PI;
                spandrel.push([-0.48 + Math.sin(a) * 0.58, Math.cos(a) * 0.34]);
            }
            addM('main', extrudeX(spandrel, 0.44));
            // Protruding trim arch-ring voussoirs on both outer bridge faces + central keystone
            for (let k = 0; k < segs; k++) {
                const a0 = (k / segs) * Math.PI, a1 = ((k + 1) / segs) * Math.PI;
                const rIn = 0.33, rOut = 0.40;
                const vPoly = [
                    [-0.48 + Math.sin(a0) * (rIn * 1.72), Math.cos(a0) * rIn],
                    [-0.48 + Math.sin(a1) * (rIn * 1.72), Math.cos(a1) * rIn],
                    [-0.48 + Math.sin(a1) * (rOut * 1.66), Math.cos(a1) * rOut],
                    [-0.48 + Math.sin(a0) * (rOut * 1.66), Math.cos(a0) * rOut]
                ];
                addM('trim', extrudeX(vPoly, 0.47));
            }
            addM('trim', CM.chamferBox([0, 0.19, 0], [0.98, 0.14, 0.13], 0.02));
        } else if (id === 'gate_portcullis') {
            // Medieval arched stone fortress gate with carved keystone, iron-studded portcullis spikes, overhead winch & twin wall torches
            out.glowColor = '#ff7b24';
            for (const sx of [-0.42, 0.42]) {
                addM('main', CM.chamferBox([sx, -0.02, 0], [0.20, 0.94, 0.88], 0.025));
                addM('trim', CM.chamferBox([sx, -0.45, 0], [0.26, 0.10, 0.96], 0.02));
                // Wall torch sconce on both outer piers
                addM('trim', beamBetween([sx, 0.06, 0.44], [sx, 0.22, 0.54], 0.055, 0.055));
                addM('glow', makeSphere([sx, 0.26, 0.54], 0.065, 8, 6));
            }
            addM('main', CM.chamferBox([0, 0.42, 0], [1.0, 0.18, 0.92], 0.025));
            addM('trim', CM.chamferBox([0, 0.38, 0.44], [0.16, 0.22, 0.10], 0.02));
            addM('trim', CM.chamferBox([0, 0.30, 0], [0.74, 0.09, 0.36], 0.02));
            for (let k = -2; k <= 2; k++) {
                addM('trim', CM.chamferBox([k * 0.14, -0.05, 0], [0.052, 0.78, 0.12], 0.01));
                const spike = CM.revolve([[0, -0.50], [0.036, -0.38], [0, -0.38]], 6);
                CM.transform(spike, p => [p[0] + k * 0.14, p[1], p[2]]);
                addM('trim', spike);
            }
            for (const y of [-0.28, -0.04, 0.20]) {
                addM('trim', CM.chamferBox([0, y, 0], [0.74, 0.06, 0.16], 0.01));
                for (let k = -2; k <= 2; k++) addM('trim', makeSphere([k * 0.14, y, 0.09], 0.032, 6, 5));
            }
        } else if (id === 'dome_cupola') {
            // Classical ribbed temple cupola with drum colonnade pilasters, glowing clerestory arcade, ogee ribs & gilded lantern finial
            out.glowColor = '#ffcf73';
            addM('trim', CM.revolve([[0, -0.48], [0.47, -0.48], [0.47, -0.18], [0, -0.18]], 24));
            addM('main', CM.revolve([[0, -0.20], [0.45, -0.20], [0.43, 0.02], [0.34, 0.20], [0.18, 0.32], [0, 0.36]], 28));
            for (let k = 0; k < 8; k++) {
                const a = (k / 8) * TAU, aMid = ((k + 0.5) / 8) * TAU;
                addM('trim', CM.chamferBox([Math.cos(a) * 0.46, -0.33, Math.sin(a) * 0.46], [0.07, 0.30, 0.07], 0.012));
                addM('glow', CM.chamferBox([Math.cos(aMid) * 0.45, -0.33, Math.sin(aMid) * 0.45], [0.08, 0.16, 0.08], 0.012));
                addM('trim', beamBetween([Math.cos(a) * 0.45, -0.18, Math.sin(a) * 0.45], [Math.cos(a) * 0.33, 0.20, Math.sin(a) * 0.33], 0.045, 0.045));
                addM('trim', beamBetween([Math.cos(a) * 0.33, 0.20, Math.sin(a) * 0.33], [Math.cos(a) * 0.14, 0.34, Math.sin(a) * 0.14], 0.042, 0.042));
            }
            // Ornate upper lantern cupola with 4 mini pillars + spire finial
            addM('trim', CM.revolve([[0, 0.32], [0.16, 0.32], [0.16, 0.37], [0, 0.37]], 16));
            addM('glow', CM.revolve([[0, 0.36], [0.09, 0.36], [0.09, 0.44], [0, 0.44]], 12));
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU;
                addM('trim', CM.chamferBox([Math.cos(a) * 0.12, 0.40, Math.sin(a) * 0.12], [0.035, 0.10, 0.035], 0.006));
            }
            addM('trim', CM.revolve([[0, 0.44], [0.15, 0.44], [0.06, 0.50], [0, 0.56]], 14));
        } else if (id === 'roof_dormer') {
            // Detailed timber-framed roof dormer with bargeboard eaves, sill corbels, louvered shutters, warm glowing mullioned glass & ridge finial
            out.glowColor = '#ffcf70';
            addM('main', CM.chamferBox([0, -0.10, -0.04], [0.74, 0.66, 0.82], 0.025));
            const tri = [[-0.50, 0.20], [0.50, 0.20], [0, 0.48]];
            addM('trim', extrudeZ(tri, 0.48));
            for (const sx of [-1, 1]) {
                addM('trim', beamBetween([sx * 0.50, 0.20, 0.47], [0, 0.49, 0.47], 0.065, 0.065));
                addM('trim', CM.chamferBox([sx * 0.34, -0.10, 0.42], [0.11, 0.48, 0.07], 0.012));
            }
            addM('trim', CM.chamferBox([0, 0.48, 0.46], [0.08, 0.14, 0.08], 0.015));
            addM('trim', CM.chamferBox([0, -0.36, 0.42], [0.68, 0.08, 0.16], 0.015));
            addM('trim', CM.chamferBox([0, -0.10, 0.39], [0.54, 0.50, 0.10], 0.02));
            addM('glow', CM.chamferBox([0, -0.10, 0.44], [0.42, 0.38, 0.05], 0.01));
            addM('trim', CM.chamferBox([0, -0.10, 0.46], [0.44, 0.04, 0.045], 0.008));
            addM('trim', CM.chamferBox([0, -0.10, 0.46], [0.04, 0.40, 0.045], 0.008));
        } else if (id === 'pillar_buttress') {
            // Gothic stone flying buttress with stepped plinth, outer turret pier + crocketed pinnacle & curved flying stone arch
            addM('main', CM.chamferBox([0, 0, -0.34], [0.84, 0.96, 0.30], 0.025));
            addM('main', CM.chamferBox([0, -0.12, 0.28], [0.68, 0.72, 0.38], 0.025));
            addM('trim', CM.chamferBox([0, -0.45, 0], [0.96, 0.10, 0.98], 0.02));
            addM('trim', CM.chamferBox([0, -0.16, 0.28], [0.76, 0.07, 0.46], 0.015));
            addM('trim', CM.chamferBox([0, 0.24, 0.28], [0.74, 0.08, 0.44], 0.018));
            // Crocketed Gothic pinnacle spire crowning the outer pier
            const pin = CM.revolve([[0, 0.26], [0.24, 0.26], [0.16, 0.38], [0, 0.52]], 4);
            CM.transform(pin, p => [p[0], p[1], p[2] + 0.28]);
            addM('trim', pin);
            // Curved stone flying arch spanning from outer pier up into the main wall
            for (let k = 0; k < 5; k++) {
                const t0 = k / 5, t1 = (k + 1) / 5;
                const p0 = [0, -0.02 + Math.sin(t0 * Math.PI * 0.5) * 0.38, 0.24 - t0 * 0.54];
                const p1 = [0, -0.02 + Math.sin(t1 * Math.PI * 0.5) * 0.38, 0.24 - t1 * 0.54];
                addM('main', beamBetween(p0, p1, 0.44, 0.14));
                addM('trim', beamBetween([0, p0[1] + 0.09, p0[2]], [0, p1[1] + 0.09, p1[2]], 0.50, 0.055));
            }
        } else if (id === 'ac_unit') {
            // Industrial HVAC condenser unit with recessed 5-blade fan behind wire guard rings, louvered grille, copper pipes & rubber mounts
            addM('main', CM.chamferBox([0, 0.02, -0.02], [0.94, 0.82, 0.80], 0.035));
            for (const sx of [-0.36, 0.36]) addM('trim', CM.chamferBox([sx, -0.44, 0], [0.14, 0.10, 0.90], 0.015));
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            // Recessed fan shroud + concentric wire guard rings + 5 fan blades
            addM('trim', CM.revolveOn(F, -0.16, 0.02, [[0.24, 0.34], [0.30, 0.34], [0.30, 0.45], [0.24, 0.45]], 20, 0.5));
            addM('trim', CM.revolveOn(F, -0.16, 0.02, [[0.14, 0.42], [0.17, 0.42], [0.17, 0.45], [0.14, 0.45]], 18, 0.5));
            addM('trim', CM.revolveOn(F, -0.16, 0.02, [[0, 0.34], [0.08, 0.34], [0.08, 0.44], [0, 0.44]], 12, 0.5));
            for (let k = 0; k < 5; k++) {
                const a = (k / 5) * TAU;
                addM('main', beamBetween([-0.16, 0.02, 0.38], [-0.16 + Math.cos(a) * 0.24, 0.02 + Math.sin(a) * 0.24, 0.38], 0.06, 0.03));
            }
            for (let k = 0; k < 5; k++) {
                addM('trim', CM.chamferBox([0.28, -0.24 + k * 0.13, 0.40], [0.26, 0.04, 0.06], 0.008));
            }
            // Side copper coolant manifold pipes
            for (const sy of [-0.18, -0.06]) addM('trim', CM.chamferBox([0.48, sy, 0.04], [0.08, 0.06, 0.42], 0.015));
            addM('trim', CM.chamferBox([0, 0.45, -0.02], [0.98, 0.065, 0.86], 0.015));

        // ── EXPANDED FURNITURE & INTERIORS ──────────────────────────────────
        } else if (id === 'counter_bar') {
            // Crafted tavern/shop bar counter with coffered panels, corbel overhang brackets, beveled top & brass footrail
            addM('main', CM.chamferBox([0, -0.04, -0.02], [0.94, 0.80, 0.68], 0.025));
            addM('trim', CM.chamferBox([0, 0.42, 0.04], [1.0, 0.11, 0.94], 0.025));
            addM('trim', CM.chamferBox([0, -0.44, 0], [0.98, 0.10, 0.78], 0.02));
            for (const sx of [-0.30, 0, 0.30]) {
                addM('trim', CM.chamferBox([sx, 0, 0.35], [0.24, 0.56, 0.055], 0.015));
                addM('main', CM.chamferBox([sx, 0, 0.38], [0.16, 0.42, 0.04], 0.01));
                addM('trim', beamBetween([sx, 0.26, 0.34], [sx, 0.38, 0.46], 0.075, 0.08));
            }
            addM('trim', CM.chamferBox([0, -0.34, 0.45], [0.94, 0.048, 0.055], 0.015));
            for (const sx of [-0.34, 0, 0.34]) addM('trim', CM.chamferBox([sx, -0.36, 0.40], [0.05, 0.09, 0.14], 0.01));
        } else if (id === 'stool') {
            // Turned wood & brass bar stool with contoured dished seat, splayed tapered legs, foot ferrules & dual stretcher rings
            addM('main', CM.revolve([[0, 0.30], [0.45, 0.30], [0.48, 0.40], [0.43, 0.48], [0.24, 0.46], [0, 0.45]], 24));
            addM('trim', CM.revolve([[0.43, 0.32], [0.49, 0.32], [0.49, 0.37], [0.43, 0.37]], 24));
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU + Math.PI * 0.25;
                const cx = Math.cos(a), cz = Math.sin(a);
                addM('trim', beamBetween([cx * 0.26, 0.30, cz * 0.26], [cx * 0.43, -0.48, cz * 0.43], 0.085, 0.085));
                addM('main', makeSphere([cx * 0.43, -0.45, cz * 0.43], 0.052, 8, 6));
            }
            for (const [y, r] of [[-0.24, 0.36], [0.04, 0.30]]) {
                addM('trim', CM.revolve([[r - 0.035, y - 0.03], [r + 0.025, y - 0.03], [r + 0.025, y + 0.03], [r - 0.035, y + 0.03]], 20));
            }
        } else if (id === 'chandelier') {
            // Grand wrought-iron & brass chandelier with turned central baluster, finial drop, 6 S-curved candle arms, wax candles & teardrop flames
            out.glowColor = '#ffcb6b';
            addM('trim', CM.revolve([[0, 0.04], [0.045, 0.04], [0.045, 0.48], [0, 0.48]], 12));
            addM('trim', CM.revolve([[0, -0.34], [0.04, -0.30], [0.16, -0.20], [0.11, -0.06], [0.15, 0.04], [0.06, 0.12], [0, 0.14]], 18));
            addM('main', CM.revolve([[0.36, -0.17], [0.45, -0.17], [0.45, -0.08], [0.36, -0.08]], 28));
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * TAU;
                const cx = Math.cos(a), cz = Math.sin(a);
                const armPts = [
                    [cx * 0.11, -0.18, cz * 0.11], [cx * 0.26, -0.24, cz * 0.26],
                    [cx * 0.38, -0.18, cz * 0.38], [cx * 0.44, -0.08, cz * 0.44]
                ];
                addM('trim', CM.sweep(armPts, 0.028, 8, true));
                // Drip saucer + wax candle + teardrop flame
                const cup = CM.revolve([[0, -0.09], [0.085, -0.06], [0.07, -0.04], [0, -0.06]], 12);
                CM.transform(cup, p => [p[0] + cx * 0.44, p[1], p[2] + cz * 0.44]);
                addM('trim', cup);
                const candle = CM.revolve([[0, -0.06], [0.036, -0.06], [0.034, 0.06], [0, 0.06]], 10);
                CM.transform(candle, p => [p[0] + cx * 0.44, p[1], p[2] + cz * 0.44]);
                addM('main', candle);
                const flame = CM.revolve([[0, 0.06], [0.035, 0.09], [0.022, 0.14], [0, 0.18]], 8);
                CM.transform(flame, p => [p[0] + cx * 0.44, p[1], p[2] + cz * 0.44]);
                addM('glow', flame);
            }
        } else if (id === 'pedestal') {
            // Classical museum/altar pedestal with stepped plinth, fluted shaft, recessed inscription plaques, carved capital & velvet cushion
            addM('trim', CM.chamferBox([0, -0.43, 0], [0.98, 0.12, 0.98], 0.025));
            addM('main', CM.chamferBox([0, -0.32, 0], [0.84, 0.11, 0.84], 0.02));
            addM('main', CM.chamferBox([0, 0.01, 0], [0.64, 0.56, 0.64], 0.03));
            for (const sx of [-0.30, 0.30]) for (const sz of [-0.30, 0.30]) {
                addM('trim', CM.chamferBox([sx, 0.01, sz], [0.10, 0.58, 0.10], 0.018));
            }
            for (const sx of [-0.34, 0.34]) addM('trim', CM.chamferBox([sx, 0.01, 0], [0.05, 0.38, 0.38], 0.01));
            for (const sz of [-0.34, 0.34]) addM('trim', CM.chamferBox([0, 0.01, sz], [0.38, 0.38, 0.05], 0.01));
            addM('trim', CM.chamferBox([0, 0.34, 0], [0.86, 0.11, 0.86], 0.02));
            addM('trim', CM.chamferBox([0, 0.44, 0], [0.98, 0.09, 0.98], 0.025));
        } else if (id === 'cauldron') {
            // Cast-iron alchemy cauldron with belly rivet band, curved claw feet, hanging bail rings & bubbling glowing potion surface
            out.glowColor = '#5ef278';
            addM('main', CM.revolve([[0, -0.34], [0.30, -0.30], [0.48, -0.06], [0.46, 0.22], [0.36, 0.36], [0.44, 0.42], [0.34, 0.44], [0.28, 0.28], [0, 0.28]], 26));
            addM('trim', CM.revolve([[0.46, 0.0], [0.51, 0.0], [0.51, 0.08], [0.46, 0.08]], 26));
            addBoltRingY(addM, 'trim', 0.50, 0.04, 10, 0.042);
            addM('glow', CM.revolve([[0, 0.26], [0.33, 0.26], [0.33, 0.35], [0, 0.35]], 20));
            for (const [bx, bz, br] of [[0.10, 0.08, 0.065], [-0.14, -0.04, 0.055], [0.02, -0.16, 0.05], [-0.04, 0.18, 0.045]]) {
                addM('glow', makeSphere([bx, 0.35 + br * 0.4, bz], br, 10, 6));
            }
            for (let k = 0; k < 3; k++) {
                const a = (k / 3) * TAU;
                addM('trim', beamBetween([Math.cos(a) * 0.24, -0.26, Math.sin(a) * 0.24], [Math.cos(a) * 0.36, -0.48, Math.sin(a) * 0.36], 0.11, 0.11));
                addM('trim', makeSphere([Math.cos(a) * 0.36, -0.46, Math.sin(a) * 0.36], 0.07, 8, 6));
            }
            for (const sx of [-0.47, 0.47]) {
                addM('trim', CM.chamferBox([sx, 0.18, 0], [0.10, 0.12, 0.18], 0.02));
                const ringPts = [];
                for (let s = 0; s <= 12; s++) {
                    const ang = (s / 12) * TAU;
                    ringPts.push([sx + (sx > 0 ? 0.04 : -0.04), 0.08 + Math.sin(ang) * 0.10, Math.cos(ang) * 0.10]);
                }
                addM('trim', CM.sweep(ringPts, 0.024, 8, false));
            }
        } else if (id === 'cryo_pod') {
            // Sci-fi stasis / cryo chamber with octagonal base & manifold crown, curved glass cylinder, bio-pedestal, keypad & vertical conduits
            addM('main', CM.revolve([[0, -0.48], [0.49, -0.48], [0.46, -0.34], [0.36, -0.30], [0, -0.30]], 24));
            addM('main', CM.revolve([[0, 0.32], [0.44, 0.32], [0.49, 0.44], [0.40, 0.48], [0, 0.48]], 24));
            addM('trim', CM.revolve([[0.42, -0.38], [0.51, -0.38], [0.51, -0.32], [0.42, -0.32]], 24));
            addM('trim', CM.revolve([[0.42, 0.32], [0.51, 0.32], [0.51, 0.38], [0.42, 0.38]], 24));
            addM('glass', CM.revolve([[0, -0.32], [0.38, -0.32], [0.38, 0.32], [0, 0.32]], 24));
            addM('glow', CM.revolve([[0, -0.28], [0.22, -0.28], [0.22, 0.26], [0, 0.26]], 18));
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU + Math.PI * 0.25;
                addM('trim', CM.chamferBox([Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42], [0.095, 0.78, 0.095], 0.02));
                addM('glow', CM.chamferBox([Math.cos(a) * 0.45, 0, Math.sin(a) * 0.45], [0.035, 0.56, 0.035], 0.008));
            }
            addM('trim', CM.chamferBox([0, -0.34, 0.45], [0.26, 0.16, 0.12], 0.02));
            addM('glow', CM.chamferBox([0, -0.32, 0.51], [0.18, 0.08, 0.03], 0.008));

        // ── EXPANDED BATTLE BOTS, MECHS & MOBILE SUITS ──────────────────────
        } else if (id === 'rotary_cannon') {
            // Heavy 6-barrel Gatling rotary cannon with side ammo drum, receiver shroud, muzzle clamp crown & laser sight
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('trim', CM.revolveOn(F, 0, 0, [[0, -0.49], [0.45, -0.49], [0.45, -0.16], [0, -0.16]], 22, 0.5));
            addM('main', CM.chamferBox([0, 0.32, -0.34], [0.44, 0.22, 0.32], 0.03));
            addM('trim', CM.chamferBox([0.38, -0.12, -0.32], [0.24, 0.36, 0.30], 0.04));
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * TAU;
                addM('main', CM.revolveOn(F, Math.cos(a) * 0.25, Math.sin(a) * 0.25, [[0, -0.18], [0.085, -0.18], [0.085, 0.49], [0, 0.49]], 12, 0.5));
            }
            for (const z of [-0.04, 0.20, 0.42]) {
                addM('trim', CM.revolveOn(F, 0, 0, [[0.14, z - 0.045], [0.40, z - 0.045], [0.40, z + 0.045], [0.14, z + 0.045]], 20, 0.5));
            }
            addM('glow', CM.chamferBox([0, 0.42, -0.26], [0.22, 0.09, 0.24], 0.015));
        } else if (id === 'missile_pod') {
            // Armored 6-tube missile launcher pod with hinged top blast-lid, cooling fins, targeting laser & recessed warheads
            out.glowColor = '#ff5436';
            addM('main', CM.chamferBox([0, 0, -0.04], [0.96, 0.84, 0.82], 0.05));
            addM('trim', CM.chamferBox([0, 0, 0.38], [0.92, 0.78, 0.10], 0.02));
            addM('trim', CM.chamferBox([0, 0.44, 0.04], [0.96, 0.08, 0.86], 0.02));
            for (const sx of [-0.48, 0.48]) for (const sz of [-0.24, 0, 0.24]) {
                addM('trim', CM.chamferBox([sx, 0, sz], [0.06, 0.62, 0.10], 0.012));
            }
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            for (const sx of [-0.28, 0, 0.28]) for (const sy of [-0.18, 0.18]) {
                addM('trim', CM.revolveOn(F, sx, sy, [[0.09, 0.34], [0.13, 0.34], [0.13, 0.46], [0.09, 0.46]], 14, 0.5));
                addM('glow', CM.revolveOn(F, sx, sy, [[0, 0.34], [0.085, 0.34], [0.06, 0.46], [0, 0.49]], 12, 0.5));
            }
            addM('trim', CM.chamferBox([0, 0, -0.46], [0.76, 0.62, 0.08], 0.02));
        } else if (id === 'shield_emitter') {
            // Hexagonal hard-light energy shield projector with rear arm gimbal, 6 perimeter emitter nodes & glowing hex energy barrier
            addM('trim', CM.chamferBox([0, 0, -0.32], [0.34, 0.46, 0.34], 0.04));
            const hexPts = [];
            for (let k = 0; k < 6; k++) {
                const a = (k / 6) * TAU + Math.PI / 6;
                hexPts.push([Math.cos(a) * 0.46, Math.sin(a) * 0.46]);
            }
            addM('main', extrudeZ(hexPts.map(([x, y]) => [x * 0.90, y * 0.90]), 0.08));
            for (let k = 0; k < 6; k++) {
                const a = hexPts[k], b = hexPts[(k + 1) % 6];
                addM('trim', beamBetween([a[0], a[1], 0.06], [b[0], b[1], 0.06], 0.10, 0.16));
                addM('trim', CM.chamferBox([a[0], a[1], 0.06], [0.14, 0.14, 0.22], 0.025));
                addM('glow', makeSphere([a[0] * 0.92, a[1] * 0.92, 0.16], 0.048, 8, 6));
            }
            addM('glow', extrudeZ(hexPts.map(([x, y]) => [x * 0.54, y * 0.54]), 0.11));
        } else if (id === 'rotor_blades') {
            // Articulated helicopter / VTOL swashplate rotor hub with pitch-link rods, blade root grips & 4 tapered airfoil blades
            addM('trim', CM.revolve([[0, -0.46], [0.11, -0.46], [0.13, 0.12], [0.18, 0.24], [0.14, 0.38], [0.06, 0.48], [0, 0.50]], 20));
            addM('trim', CM.revolve([[0.12, -0.14], [0.22, -0.14], [0.22, -0.04], [0.12, -0.04]], 18));
            for (let k = 0; k < 4; k++) {
                const a = (k / 4) * TAU;
                const ca = Math.cos(a), sa = Math.sin(a), tx = -sa, tz = ca;
                addM('trim', beamBetween([ca * 0.17, -0.06, sa * 0.17], [ca * 0.14, 0.18, sa * 0.14], 0.032, 0.032));
                addM('trim', beamBetween([ca * 0.08, 0.20, sa * 0.08], [ca * 0.20, 0.20, sa * 0.20], 0.085, 0.09));
                const rings = [
                    [[ca * 0.18 + tx * 0.045, 0.22, sa * 0.18 + tz * 0.045], [ca * 0.18 - tx * 0.045, 0.21, sa * 0.18 - tz * 0.045], [ca * 0.18 - tx * 0.045, 0.17, sa * 0.18 - tz * 0.045], [ca * 0.18 + tx * 0.045, 0.18, sa * 0.18 + tz * 0.045]],
                    [[ca * 0.44 + tx * 0.055, 0.22, sa * 0.44 + tz * 0.055], [ca * 0.44 - tx * 0.055, 0.20, sa * 0.44 - tz * 0.055], [ca * 0.44 - tx * 0.055, 0.17, sa * 0.44 - tz * 0.055], [ca * 0.44 + tx * 0.055, 0.19, sa * 0.44 + tz * 0.055]],
                    [[ca * 0.50 + tx * 0.032, 0.21, sa * 0.50 + tz * 0.032], [ca * 0.50 - tx * 0.032, 0.20, sa * 0.50 - tz * 0.032], [ca * 0.50 - tx * 0.032, 0.18, sa * 0.50 - tz * 0.032], [ca * 0.50 + tx * 0.032, 0.19, sa * 0.50 + tz * 0.032]]
                ];
                addM('main', loftRings(rings, true));
                addM('glow', CM.chamferBox([ca * 0.47, 0.20, sa * 0.47], [0.05, 0.04, 0.05], 0.008));
            }
        } else if (id === 'gundam_head') {
            // Iconic angular mobile-suit V-fin helmet: swept V-crest, forehead camera crest, dual recessed glowing eyes, cheek guards & face vents
            out.glowColor = '#46ff88';
            addM('main', CM.chamferBox([0, 0.06, -0.04], [0.68, 0.62, 0.72], 0.08));
            // Raised central mohawk camera crest + twin glowing front/rear optical sensors
            addM('main', CM.chamferBox([0, 0.36, -0.02], [0.20, 0.24, 0.76], 0.03));
            addM('glow', CM.chamferBox([0, 0.38, 0.37], [0.12, 0.12, 0.04], 0.01));
            addM('glow', CM.chamferBox([0, 0.38, -0.40], [0.12, 0.10, 0.04], 0.01));
            // Swept iconic V-fin antenna blades + central forehead jewel block
            addM('trim', CM.chamferBox([0, 0.22, 0.38], [0.16, 0.16, 0.10], 0.02));
            for (const sx of [-1, 1]) {
                addM('trim', beamBetween([sx * 0.05, 0.21, 0.42], [sx * 0.48, 0.46, 0.22], 0.085, 0.045));
                addM('trim', beamBetween([sx * 0.06, 0.24, 0.41], [sx * 0.34, 0.48, 0.18], 0.055, 0.038));
                // Sculpted cheek armor guards & twin head vulcan cannon barrels
                addM('main', CM.chamferBox([sx * 0.34, -0.10, 0.10], [0.16, 0.44, 0.48], 0.03));
                addM('trim', CM.chamferBox([sx * 0.22, 0.26, 0.32], [0.06, 0.06, 0.12], 0.01));
                // Recessed glowing twin mobile-suit eyes beneath shadowed brow cowl
                addM('glow', CM.chamferBox([sx * 0.14, 0.01, 0.36], [0.15, 0.08, 0.055], 0.01));
            }
            addM('trim', CM.chamferBox([0, 0.11, 0.34], [0.56, 0.065, 0.12], 0.015));
            // Sloped faceplate mask with twin vent slits + armored chin guard
            addM('main', CM.chamferBox([0, -0.14, 0.28], [0.36, 0.24, 0.24], 0.04));
            for (const y of [-0.14, -0.20]) addM('trim', CM.chamferBox([0, y, 0.40], [0.18, 0.025, 0.03], 0.005));
            addM('trim', CM.chamferBox([0, -0.28, 0.32], [0.16, 0.10, 0.16], 0.02));
            addM('trim', CM.revolve([[0, -0.46], [0.20, -0.46], [0.22, -0.26], [0, -0.26]], 14));
        } else if (id === 'mech_chest_vent') {
            // Angular faceted mobile-suit cockpit chest with recessed armored hatch, twin angled intake louvers, collar cowl & glowing core
            out.glowColor = '#46e8ff';
            addM('main', loftRings([
                octRingZ(0, 0.32, 0.28, 0.26).map(([x, z]) => [x, -0.46, z]),
                octRingZ(0, 0.48, 0.42, 0.22).map(([x, z]) => [x, 0.04, z]),
                octRingZ(0, 0.44, 0.38, 0.26).map(([x, z]) => [x, 0.40, z])
            ], true));
            // Central protruding armored cockpit hatch block + glowing top sensor
            addM('trim', CM.chamferBox([0, 0.02, 0.42], [0.30, 0.56, 0.22], 0.04));
            addM('glow', CM.chamferBox([0, 0.22, 0.52], [0.16, 0.12, 0.05], 0.015));
            // Twin iconic chest intake vents with horizontal slats + raised armored neck collar
            for (const sx of [-0.30, 0.30]) {
                addM('trim', CM.chamferBox([sx, 0.08, 0.38], [0.24, 0.26, 0.18], 0.025));
                for (const y of [-0.01, 0.07, 0.15]) addM('main', CM.chamferBox([sx, y, 0.46], [0.18, 0.035, 0.05], 0.008));
                addM('main', CM.chamferBox([sx * 1.18, 0.40, 0], [0.24, 0.14, 0.56], 0.03));
            }
            addM('trim', CM.chamferBox([0, 0.44, -0.10], [0.46, 0.16, 0.38], 0.03));
        } else if (id === 'mech_skirt') {
            // Segmented mobile-suit waist armor assembly: central armored codpiece, twin hinged front tassets, side hip skirts & rear stabilizer
            addM('trim', CM.chamferBox([0, 0.28, 0], [0.68, 0.34, 0.62], 0.05));
            addM('main', CM.chamferBox([0, -0.02, 0.26], [0.30, 0.72, 0.42], 0.05));
            addM('trim', CM.chamferBox([0, 0.10, 0.46], [0.18, 0.24, 0.08], 0.02));
            for (const sx of [-1, 1]) {
                // Beveled front skirt plates
                addM('main', CM.chamferBox([sx * 0.30, -0.12, 0.34], [0.30, 0.62, 0.16], 0.035));
                addM('trim', CM.chamferBox([sx * 0.30, -0.34, 0.40], [0.22, 0.12, 0.08], 0.015));
                // Flared side hip armor skirts with vernier slits
                addM('main', CM.chamferBox([sx * 0.46, -0.08, 0], [0.14, 0.58, 0.54], 0.035));
                addM('trim', CM.chamferBox([sx * 0.50, -0.24, 0], [0.08, 0.14, 0.32], 0.015));
            }
            addM('main', CM.chamferBox([0, -0.10, -0.38], [0.76, 0.64, 0.18], 0.04));
            addM('trim', CM.chamferBox([0, -0.26, -0.46], [0.54, 0.16, 0.08], 0.015));
        } else if (id === 'mech_backpack') {
            // Angular mobile-suit thruster backpack with twin vernier nozzles, twin angled beam-saber racks & radiator spine
            out.glowColor = '#46e8ff';
            addM('main', CM.chamferBox([0, 0.04, 0], [0.88, 0.72, 0.64], 0.06));
            addM('trim', CM.chamferBox([0, 0.14, -0.34], [0.46, 0.54, 0.14], 0.03));
            for (const y of [-0.02, 0.12, 0.26]) addM('trim', CM.chamferBox([0, y, -0.42], [0.34, 0.05, 0.06], 0.01));
            for (const sx of [-0.28, 0.28]) {
                // Twin lower thruster bells with glowing plasma interiors
                const bell = CM.revolve([[0, -0.48], [0.18, -0.48], [0.13, -0.20], [0, -0.20]], 16);
                CM.transform(bell, p => [p[0] + sx, p[1], p[2] - 0.14]);
                addM('trim', bell);
                const gl = CM.revolve([[0, -0.45], [0.13, -0.45], [0.10, -0.26], [0, -0.26]], 12);
                CM.transform(gl, p => [p[0] + sx, p[1], p[2] - 0.14]);
                addM('glow', gl);
                // Twin dorsal angled beam-saber hilts slotted into shoulder racks
                addM('trim', beamBetween([sx * 1.15, 0.26, -0.06], [sx * 1.38, 0.52, -0.24], 0.10, 0.10));
                addM('main', beamBetween([sx * 1.18, 0.30, -0.08], [sx * 1.42, 0.56, -0.26], 0.07, 0.07));
            }
            addM('glow', CM.chamferBox([0, 0.36, -0.28], [0.22, 0.08, 0.10], 0.015));
        } else if (id === 'wing_binder') {
            // Swept multi-layered angular mecha wing-binder (super-robot / mobile-suit feather-blade thruster wing)
            out.glowColor = '#46e8ff';
            addM('trim', CM.chamferBox([-0.44, 0.08, 0], [0.16, 0.34, 0.56], 0.035));
            const upperBlade = [[-0.44, 0.18], [0.10, 0.48], [0.50, 0.38], [0.26, 0.06], [-0.44, -0.04]];
            addM('main', extrudeZ(upperBlade, 0.20));
            const midBlade = [[-0.36, -0.02], [0.34, 0.12], [0.46, -0.14], [0.06, -0.24], [-0.36, -0.18]];
            addM('main', extrudeZ(midBlade, 0.16));
            const lowBlade = [[-0.30, -0.16], [0.26, -0.18], [0.34, -0.46], [-0.10, -0.40], [-0.30, -0.30]];
            addM('trim', extrudeZ(lowBlade, 0.14));
            addM('trim', beamBetween([-0.44, 0.18, 0], [0.48, 0.38, 0], 0.12, 0.46));
            addM('glow', beamBetween([-0.30, 0.06, 0], [0.32, 0.22, 0], 0.06, 0.44));
            addM('glow', beamBetween([-0.24, -0.14, 0], [0.28, -0.10, 0], 0.05, 0.36));
        } else if (id === 'vernier_thruster') {
            // Armored triple-bell mecha vernier thruster fairing with cowling shroud, louvers & glowing plasma cones
            out.glowColor = '#50ecff';
            addM('main', loftRings([
                octRingZ(-0.44, 0.46, 0.44, 0.28),
                octRingZ(0.10, 0.44, 0.40, 0.28),
                octRingZ(0.46, 0.28, 0.26, 0.34)
            ], true));
            addM('trim', CM.chamferBox([0, 0.42, -0.06], [0.32, 0.12, 0.62], 0.025));
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            for (const [bx, by] of [[-0.22, -0.12], [0.22, -0.12], [0, 0.18]]) {
                const bell = CM.revolveOn(F, bx, by, [[0, -0.50], [0.16, -0.50], [0.11, -0.24], [0, -0.24]], 14, 0.5);
                addM('trim', bell);
                const gl = CM.revolveOn(F, bx, by, [[0, -0.47], [0.11, -0.47], [0.08, -0.28], [0, -0.28]], 12, 0.5);
                addM('glow', gl);
            }
        } else if (id === 'funnel_pod') {
            // Sleek hexagonal remote bit / fin-funnel weapon drone with folded side blades, glowing core emitter & rear vernier
            out.glowColor = '#46f0ff';
            addM('main', loftRings([
                octRingZ(0, 0.24, 0.32, 0.32).map(([x, z]) => [x, -0.46, z]),
                octRingZ(0, 0.36, 0.44, 0.28).map(([x, z]) => [x, 0.18, z]),
                octRingZ(0, 0.20, 0.26, 0.34).map(([x, z]) => [x, 0.48, z])
            ], true));
            for (const sx of [-0.38, 0.38]) addM('trim', CM.chamferBox([sx, 0.04, 0], [0.10, 0.82, 0.54], 0.02));
            addM('glow', CM.chamferBox([0, 0.22, 0.38], [0.16, 0.42, 0.08], 0.015));
            addM('trim', CM.revolve([[0, -0.50], [0.22, -0.50], [0.16, -0.38], [0, -0.38]], 12));
        } else if (id === 'beam_saber') {
            // Mobile-suit energy beam saber: knurled cylindrical mechanical hilt (trim) & user-recolorable glowing plasma blade (main)
            addM('trim', CM.revolve([[0, -0.48], [0.19, -0.48], [0.19, -0.14], [0.25, -0.10], [0.25, -0.04], [0.15, -0.04], [0, -0.04]], 18));
            for (const y of [-0.42, -0.34, -0.26, -0.18]) {
                addM('trim', CM.revolve([[0.18, y - 0.02], [0.225, y - 0.02], [0.225, y + 0.02], [0.18, y + 0.02]], 16));
            }
            for (const sx of [-0.28, 0.28]) addM('trim', CM.chamferBox([sx, -0.07, 0], [0.10, 0.10, 0.14], 0.015));
            addM('main', CM.revolve([[0, -0.06], [0.15, 0.02], [0.13, 0.34], [0.06, 0.46], [0, 0.50]], 16));
        } else if (id === 'mech_rifle') {
            // Iconic mobile-suit beam rifle with top optical sensor scope, heat-sink rails, underslung e-pac mag, barrel shroud & flared muzzle
            out.glowColor = '#ffe052';
            addM('main', CM.chamferBox([0, 0.02, -0.06], [0.56, 0.38, 0.64], 0.05));
            addM('trim', CM.chamferBox([0, -0.28, -0.22], [0.34, 0.32, 0.24], 0.03));
            addM('trim', CM.chamferBox([0, -0.24, 0.08], [0.38, 0.28, 0.26], 0.03));
            // Top optical targeting scope with glowing lens
            addM('trim', CM.chamferBox([0, 0.34, -0.02], [0.30, 0.24, 0.40], 0.035));
            addM('glow', CM.chamferBox([0, 0.34, 0.19], [0.20, 0.15, 0.05], 0.015));
            // Elongated barrel shroud + side cooling vents + flared beam emitter muzzle
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('main', CM.chamferBox([0, 0.04, 0.28], [0.40, 0.28, 0.32], 0.03));
            addM('trim', CM.revolveOn(F, 0, 0.04, [[0, 0.22], [0.14, 0.22], [0.13, 0.42], [0.20, 0.45], [0.20, 0.50], [0, 0.50]], 16, 0.5));
            addM('glow', CM.revolveOn(F, 0, 0.04, [[0, 0.46], [0.12, 0.46], [0.12, 0.51], [0, 0.51]], 12, 0.5));
            addM('trim', CM.chamferBox([0, -0.08, -0.42], [0.42, 0.28, 0.18], 0.03));
        } else if (id === 'mech_shield') {
            // Iconic angular mobile-suit kite shield with central raised spine, upper view slit, embossed emblem & rear arm mount
            const outer = [[-0.46, 0.42], [-0.28, 0.50], [0.28, 0.50], [0.46, 0.42], [0.44, -0.14], [0, -0.50], [-0.44, -0.14]];
            addM('trim', extrudeZ(outer, 0.16));
            const inner = [[-0.38, 0.36], [-0.22, 0.43], [0.22, 0.43], [0.38, 0.36], [0.36, -0.12], [0, -0.42], [-0.36, -0.12]];
            addM('main', extrudeZ(inner, 0.24));
            // Raised central angular spine + upper viewing slit + embossed cross emblem
            addM('trim', CM.chamferBox([0, 0.02, 0.26], [0.14, 0.82, 0.16], 0.025));
            addM('trim', CM.chamferBox([0, 0.12, 0.28], [0.52, 0.12, 0.14], 0.02));
            addM('glow', CM.chamferBox([0, 0.32, 0.25], [0.44, 0.06, 0.08], 0.01));
            addM('trim', CM.chamferBox([0, 0.02, -0.26], [0.42, 0.54, 0.24], 0.03));
        } else if (id === 'shoulder_cannon') {
            // Heavy over-the-shoulder mech beam cannon with rear power capacitor, pivot mount, cooling rails & glowing muzzle coils
            out.glowColor = '#ff9238';
            addM('main', CM.chamferBox([0, 0.04, -0.24], [0.76, 0.62, 0.50], 0.06));
            addM('trim', CM.chamferBox([0, -0.34, -0.24], [0.54, 0.24, 0.42], 0.03));
            const F = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('main', CM.revolveOn(F, 0, 0.06, [[0, -0.02], [0.24, -0.02], [0.20, 0.42], [0.26, 0.44], [0.26, 0.50], [0, 0.50]], 18, 0.5));
            for (const z of [0.08, 0.22, 0.36]) {
                addM('trim', CM.chamferBox([0, 0.06, z], [0.64, 0.48, 0.055], 0.012));
                addM('glow', CM.chamferBox([0, 0.32, z], [0.24, 0.06, 0.045], 0.01));
            }
            addM('glow', CM.revolveOn(F, 0, 0.06, [[0, 0.46], [0.15, 0.46], [0.15, 0.51], [0, 0.51]], 14, 0.5));
        } else if (id === 'mech_shin_greave') {
            // Iconic flared mobile-suit lower leg armor greave with tall knee guard fin, beveled shin ridge, side verniers & ankle cuffs
            out.glowColor = '#46e8ff';
            addM('main', loftRings([
                octRingZ(0, 0.48, 0.46, 0.22).map(([x, z]) => [x, -0.44, z]),
                octRingZ(0, 0.38, 0.38, 0.26).map(([x, z]) => [x, 0.08, z]),
                octRingZ(0, 0.34, 0.34, 0.28).map(([x, z]) => [x, 0.38, z])
            ], true));
            // Protruding tall angular knee-guard crest + beveled front shin ridge
            addM('main', CM.chamferBox([0, 0.32, 0.34], [0.46, 0.36, 0.22], 0.04));
            addM('trim', CM.chamferBox([0, 0.44, 0.38], [0.24, 0.16, 0.14], 0.025));
            addM('trim', CM.chamferBox([0, -0.06, 0.38], [0.22, 0.62, 0.14], 0.025));
            // Side vernier thruster vents + flared ankle cuff
            for (const sx of [-0.44, 0.44]) {
                addM('trim', CM.chamferBox([sx, -0.14, -0.04], [0.14, 0.36, 0.34], 0.025));
                addM('glow', CM.chamferBox([sx * 1.08, -0.18, -0.04], [0.05, 0.18, 0.14], 0.01));
            }
            addM('trim', CM.chamferBox([0, -0.42, 0], [0.96, 0.14, 0.92], 0.03));
            addM('trim', CM.chamferBox([0, 0.06, -0.38], [0.42, 0.44, 0.18], 0.035));

        // ── CREATURES & ORGANIC ─────────────────────────────────────────────
        } else if (id === 'horn_curved') {
            // Swept curved beast/dragon horn with natural ridged growth annuli rings, flared skull-boss collar & sharp point
            const pts = [];
            for (let k = 0; k <= 16; k++) {
                const t = k / 16;
                const ang = t * Math.PI * 0.76;
                pts.push([0, -0.42 + Math.sin(ang) * 0.84, -0.36 + (1 - Math.cos(ang)) * 0.70]);
            }
            const rings = pts.map((pt, idx) => {
                const t = idx / (pts.length - 1);
                const ridge = 1 + (idx > 0 && idx < pts.length - 2 ? ((idx & 1) ? 0.11 : -0.05) : 0);
                const r = Math.max(0.012, 0.27 * (1 - t * 0.94) * ridge);
                const ring = [];
                for (let s = 0; s < 12; s++) {
                    const a = (s / 12) * TAU;
                    ring.push([pt[0] + Math.cos(a) * r, pt[1] + Math.sin(a) * r * 0.72, pt[2] + Math.sin(a) * r * 0.72]);
                }
                return ring;
            });
            addM('main', loftRings(rings, true));
            addM('trim', CM.revolve([[0, -0.48], [0.32, -0.48], [0.34, -0.36], [0.27, -0.28], [0, -0.28]], 14));
            CM.transform(out.trim[out.trim.length - 1], p => [p[0], p[1], p[2] - 0.36]);
        } else if (id === 'dragon_wing') {
            // Swept skeletal dragon/bat wing: bone arm, wrist knuckle + hooked thumb claw, full-length finger ribs & thin scalloped membrane
            const p0 = [-0.46, -0.06, 0.02], p1 = [-0.10, 0.40, 0.03], p2 = [0.46, 0.44, 0.0];
            const t1 = [0.44, -0.22, 0.0], t2 = [0.14, -0.44, 0.0], t3 = [-0.18, -0.38, 0.0];
            addM('trim', makeSphere(p0, 0.09, 10, 6));
            addM('trim', beamBetween(p0, p1, 0.11, 0.15));
            addM('trim', makeSphere(p1, 0.10, 10, 6));
            addM('trim', beamBetween(p1, [-0.14, 0.52, 0.06], 0.06, 0.07));
            addM('trim', beamBetween(p1, p2, 0.085, 0.12));
            for (const tip of [t1, t2, t3]) {
                const mid = [(p1[0] + tip[0]) * 0.52, (p1[1] + tip[1]) * 0.52 + 0.04, 0.02];
                addM('trim', beamBetween(p1, mid, 0.055, 0.11));
                addM('trim', beamBetween(mid, tip, 0.04, 0.095));
            }
            const web = [[-0.44, -0.06], [-0.10, 0.37], [0.44, 0.41], [0.43, -0.20], [0.27, -0.14], [0.14, -0.42], [-0.03, -0.19], [-0.18, -0.36], [-0.31, -0.16]];
            addM('main', extrudeZ(web, 0.032));
        } else if (id === 'beast_claw') {
            // Sculpted beast/dragon talon foot with muscular metacarpal pad, ankle cuff, 3 arched knuckle toes, curved sickle talons & rear dewclaw
            addM('main', makeSphere([0, -0.02, -0.06], 0.32, 14, 9));
            addM('trim', CM.revolve([[0, 0.14], [0.24, 0.14], [0.28, 0.46], [0, 0.46]], 14));
            for (const sx of [-0.26, 0, 0.26]) {
                const p0 = [sx * 0.72, -0.10, 0.08], p1 = [sx * 1.10, -0.04, 0.28], p2 = [sx * 1.18, -0.24, 0.40], p3 = [sx * 1.20, -0.46, 0.50];
                addM('main', beamBetween(p0, p1, 0.16, 0.18));
                addM('main', makeSphere(p1, 0.10, 10, 6));
                addM('trim', beamBetween(p1, p2, 0.11, 0.12));
                addM('trim', beamBetween(p2, p3, 0.06, 0.075));
            }
            addM('main', beamBetween([0, -0.08, -0.22], [0, -0.22, -0.38], 0.14, 0.14));
            addM('trim', beamBetween([0, -0.22, -0.38], [0, -0.44, -0.48], 0.075, 0.08));
        } else if (id === 'spiked_tail') {
            // Continuous smoothly-lofted S-curved dragon tail with dorsal armor scutes, twin spine spikes & barbed spade tip
            const segs = 16;
            const rings = [];
            const centers = [];
            for (let k = 0; k <= segs; k++) {
                const t = k / segs;
                const z = -0.46 + t * 0.88;
                const y = Math.sin(t * Math.PI * 1.25) * 0.18 - 0.06;
                const x = Math.sin(t * Math.PI * 1.6) * 0.10;
                const r = Math.max(0.028, 0.32 * (1 - t * 0.86));
                centers.push([x, y, z, r]);
                const ring = [];
                for (let s = 0; s < 12; s++) {
                    const a = (s / 12) * TAU;
                    ring.push([x + Math.cos(a) * r, y + Math.sin(a) * r * 0.88, z]);
                }
                rings.push(ring);
            }
            addM('main', loftRings(rings, true));
            for (let k = 1; k < segs - 1; k += 2) {
                const [x, y, z, r] = centers[k];
                addM('trim', beamBetween([x, y + r * 0.72, z], [x, y + r * 1.55, z - 0.06], 0.065, 0.085));
            }
            // Barbed spade tail tip
            const tip = centers[centers.length - 1];
            const spade = [[tip[0], tip[2] - 0.04], [tip[0] + 0.18, tip[2] + 0.02], [tip[0], tip[2] + 0.18], [tip[0] - 0.18, tip[2] + 0.02]];
            addM('trim', extrudeXZ(spade, tip[1] - 0.04, tip[1] + 0.04));
        } else if (id === 'fang_jaw') {
            // Sculpted mid-poly dragon/beast skull: lofted tapered snout, fierce brow ridges, recessed glowing eyes, curved horns & snarling fangs
            out.glowColor = '#ff9d26';
            const skullRings = [
                [[-0.30, 0.24, -0.44], [0.30, 0.24, -0.44], [0.38, 0.02, -0.44], [0.26, -0.18, -0.44], [-0.26, -0.18, -0.44], [-0.38, 0.02, -0.44]],
                [[-0.32, 0.30, -0.08], [0.32, 0.30, -0.08], [0.40, 0.04, -0.08], [0.30, -0.14, -0.08], [-0.30, -0.14, -0.08], [-0.40, 0.04, -0.08]],
                [[-0.20, 0.18, 0.22], [0.20, 0.18, 0.22], [0.26, 0.02, 0.22], [0.22, -0.12, 0.22], [-0.22, -0.12, 0.22], [-0.26, 0.02, 0.22]],
                [[-0.14, 0.12, 0.48], [0.14, 0.12, 0.48], [0.18, -0.02, 0.48], [0.14, -0.10, 0.48], [-0.14, -0.10, 0.48], [-0.18, -0.02, 0.48]]
            ];
            addM('main', loftRings(skullRings, true));
            addM('trim', beamBetween([0, 0.28, -0.26], [0, 0.18, 0.24], 0.14, 0.10));
            addM('trim', beamBetween([0, 0.16, 0.20], [0, 0.13, 0.46], 0.10, 0.08));
            const jawRings = [
                [[-0.22, -0.16, -0.24], [0.22, -0.16, -0.24], [0.18, -0.32, -0.24], [-0.18, -0.32, -0.24]],
                [[-0.18, -0.24, 0.14], [0.18, -0.24, 0.14], [0.14, -0.38, 0.14], [-0.14, -0.38, 0.14]],
                [[-0.12, -0.30, 0.44], [0.12, -0.30, 0.44], [0.08, -0.40, 0.44], [-0.08, -0.40, 0.44]]
            ];
            addM('main', loftRings(jawRings, true));
            addM('trim', beamBetween([0, -0.38, 0.26], [0, -0.46, 0.44], 0.08, 0.08));
            for (const sx of [-1, 1]) {
                addM('main', beamBetween([sx * 0.20, 0.26, 0.18], [sx * 0.34, 0.24, -0.04], 0.10, 0.09));
                addM('glow', makeSphere([sx * 0.25, 0.14, 0.10], 0.058, 10, 6));
                const h0 = [sx * 0.22, 0.26, -0.14], h1 = [sx * 0.36, 0.40, -0.32], h2 = [sx * 0.44, 0.48, -0.48];
                addM('trim', beamBetween(h0, h1, 0.12, 0.12));
                addM('trim', beamBetween(h1, h2, 0.075, 0.075));
                addM('trim', beamBetween([sx * 0.34, -0.04, -0.12], [sx * 0.46, -0.08, -0.38], 0.08, 0.08));
                addM('trim', beamBetween([sx * 0.14, -0.08, 0.40], [sx * 0.14, -0.22, 0.42], 0.045, 0.045));
                addM('trim', beamBetween([sx * 0.18, -0.10, 0.26], [sx * 0.18, -0.21, 0.27], 0.04, 0.04));
                addM('trim', beamBetween([sx * 0.11, -0.30, 0.34], [sx * 0.11, -0.21, 0.35], 0.038, 0.038));
            }
        } else if (id === 'tentacle') {
            // Sinuous curling cephalopod tentacle with 18 smooth loft rings & twin alternating rows of sculpted suction discs
            const pts = [];
            for (let k = 0; k <= 18; k++) {
                const t = k / 18;
                const y = -0.46 + t * 0.92;
                const z = Math.sin(t * Math.PI * 1.7) * 0.32;
                const x = Math.cos(t * Math.PI * 1.25) * 0.11;
                pts.push([x, y, z]);
            }
            const rings = pts.map((pt, idx) => {
                const t = idx / (pts.length - 1);
                const r = Math.max(0.018, 0.26 * (1 - t * 0.88));
                const ring = [];
                for (let s = 0; s < 12; s++) {
                    const a = (s / 12) * TAU;
                    ring.push([pt[0] + Math.cos(a) * r, pt[1], pt[2] + Math.sin(a) * r]);
                }
                return ring;
            });
            addM('main', loftRings(rings, true));
            for (let k = 1; k < pts.length - 3; k += 2) {
                const pt = pts[k], r = 0.25 * (1 - (k / pts.length) * 0.85);
                for (const sx of [-1, 1]) {
                    addM('trim', makeSphere([pt[0] + sx * r * 0.46, pt[1] + sx * 0.02, pt[2] + r * 0.82], r * 0.34, 8, 6));
                }
            }
        } else if (id === 'dorsal_fin') {
            // Sculpted curved dragon/kaiju spinal fin crest: armored scale base, 5 swept bone spines & scalloped webbed fin membrane
            addM('trim', CM.chamferBox([0, -0.40, 0], [0.70, 0.16, 0.94], 0.04));
            const web = [[-0.44, -0.42]];
            for (let k = 0; k < 5; k++) {
                const t = k / 4;
                const z = -0.38 + t * 0.76;
                const h = 0.50 + Math.sin(((k + 0.5) / 5) * Math.PI) * 0.38;
                const tipY = -0.38 + h, tipZ = z - 0.16;
                addM('trim', beamBetween([0, -0.36, z], [0, tipY, tipZ], 0.14, 0.11));
                web.push([tipY, tipZ]);
                if (k < 4) web.push([tipY - 0.22, tipZ + 0.14]);
            }
            web.push([-0.44, 0.42]);
            addM('main', extrudeX(web, 0.06));
        } else if (id === 'shell_carapace') {
            // Organically arched overlapping chitinous armor carapace with dorsal keel ridge & beveled lateral edge plates
            for (let k = 0; k < 5; k++) {
                const t = k / 4;
                const z = -0.36 + t * 0.72;
                const archScale = 1 - Math.abs(t - 0.5) * 0.34;
                const segPts = [];
                for (let s = 0; s <= 10; s++) {
                    const a = (s / 10) * Math.PI;
                    segPts.push([Math.cos(a) * 0.48 * archScale, -0.26 + Math.sin(a) * 0.64 * archScale]);
                }
                const m = extrudeZ(segPts, 0.11);
                CM.transform(m, p => [p[0], p[1], p[2] + z]);
                addM('main', m);
                addM('trim', CM.chamferBox([0, -0.26 + 0.64 * archScale, z], [0.16, 0.11, 0.20], 0.025));
            }
            addM('trim', CM.chamferBox([0, -0.34, 0], [0.84, 0.14, 0.88], 0.04));

        // ── EXPANDED PROPS, FANTASY & NATURE ────────────────────────────────
        } else if (id === 'axe_head') {
            // Double-bit bearded battle axe with curved crescent bevel blades, riveted socket collar, wrapped haft & weighted pommel
            addM('trim', CM.revolve([[0, -0.48], [0.065, -0.48], [0.065, 0.42], [0, 0.46]], 14));
            for (const y of [-0.36, -0.28, -0.20]) addM('main', CM.revolve([[0.06, y - 0.025], [0.085, y - 0.025], [0.085, y + 0.025], [0.06, y + 0.025]], 12));
            addM('trim', CM.chamferBox([0, 0.22, 0], [0.22, 0.28, 0.64], 0.04));
            for (const sx of [-1, 1]) {
                const blade = [
                    [sx * 0.08, 0.14], [sx * 0.28, 0.08], [sx * 0.44, -0.02], [sx * 0.50, 0.18],
                    [sx * 0.46, 0.42], [sx * 0.28, 0.34], [sx * 0.08, 0.32]
                ];
                addM('main', extrudeZ(blade, 0.14));
                const edge = [[sx * 0.41, 0.00], [sx * 0.50, 0.18], [sx * 0.44, 0.40], [sx * 0.37, 0.36], [sx * 0.42, 0.18], [sx * 0.35, 0.04]];
                addM('trim', extrudeZ(edge, 0.06));
            }
            addM('trim', CM.revolve([[0, 0.34], [0.09, 0.36], [0, 0.52]], 8));
            addM('trim', makeSphere([0, -0.46, 0], 0.10, 10, 6));
        } else if (id === 'pine_tree') {
            // Layered alpine evergreen conifer with flared root trunk & 5 overlapping star-scalloped drooping bough tiers
            addM('trim', CM.revolve([[0, -0.48], [0.16, -0.48], [0.11, -0.30], [0.08, -0.02], [0, -0.02]], 12));
            const tiers = [[-0.28, 0.48, -0.02], [-0.12, 0.42, 0.12], [0.04, 0.34, 0.26], [0.18, 0.26, 0.38], [0.32, 0.17, 0.50]];
            tiers.forEach(([y0, r, y1], ti) => {
                const lobes = 14;
                const botRing = [], midRing = [], topRing = [];
                const ym = y0 + (y1 - y0) * 0.48;
                for (let k = 0; k < lobes; k++) {
                    const a = (k / lobes) * TAU + ti * 0.45;
                    const star = (k & 1) ? 1.0 : 0.72;
                    botRing.push([Math.cos(a) * r * star, y0 - ((k & 1) ? 0.04 : 0), Math.sin(a) * r * star]);
                    midRing.push([Math.cos(a) * r * 0.58 * star, ym, Math.sin(a) * r * 0.58 * star]);
                    topRing.push([Math.cos(a) * 0.02, y1, Math.sin(a) * 0.02]);
                }
                addM('main', loftRings([botRing, midRing, topRing], true));
            });
        } else if (id === 'mushroom') {
            // Giant fantasy toadstool with curved tapered stalk, delicate ring collar, domed cap, raised spots & sprouting mini-shroom
            addM('trim', CM.revolve([[0, -0.48], [0.23, -0.48], [0.17, -0.22], [0.15, 0.02], [0.22, 0.08], [0, 0.08]], 18));
            addM('trim', CM.revolve([[0.15, -0.10], [0.24, -0.14], [0.22, -0.06], [0.15, -0.06]], 16));
            addM('main', CM.revolve([[0, 0.04], [0.48, 0.04], [0.46, 0.22], [0.30, 0.40], [0, 0.48]], 22));
            const spots = [
                [0.0, 0.45, 0.0, 0.075], [0.28, 0.34, 0.14, 0.072], [-0.26, 0.35, 0.16, 0.068],
                [0.14, 0.34, -0.28, 0.07], [-0.22, 0.33, -0.22, 0.068], [0.36, 0.22, -0.18, 0.064],
                [-0.36, 0.22, -0.02, 0.062], [0.06, 0.23, 0.37, 0.064]
            ];
            for (const [sx, sy, sz, sr] of spots) addM('trim', makeSphere([sx, sy, sz], sr, 8, 6));
            // Mini companion mushroom sprouting at base
            const mStem = CM.revolve([[0, -0.48], [0.07, -0.48], [0.055, -0.32], [0, -0.32]], 10);
            CM.transform(mStem, p => [p[0] + 0.30, p[1], p[2] + 0.24]);
            addM('trim', mStem);
            const mCap = CM.revolve([[0, -0.34], [0.14, -0.34], [0.11, -0.24], [0, -0.20]], 12);
            CM.transform(mCap, p => [p[0] + 0.30, p[1], p[2] + 0.24]);
            addM('main', mCap);
        } else if (id === 'campfire') {
            out.glowColor = '#ff6a1a';
            for (let k = 0; k < 10; k++) {
                const a = (k / 10) * TAU;
                addM('main', makeSphere([Math.cos(a) * 0.40, -0.34, Math.sin(a) * 0.40], 0.12 + (k % 3) * 0.015, 8, 6));
            }
            for (let k = 0; k < 5; k++) {
                const a = (k / 5) * TAU + 0.2;
                addM('trim', beamBetween([Math.cos(a) * 0.34, -0.38, Math.sin(a) * 0.34], [-Math.cos(a) * 0.12, -0.14, -Math.sin(a) * 0.12], 0.095, 0.095));
            }
            addM('glow', CM.revolve([[0, -0.42], [0.26, -0.40], [0.22, -0.30], [0, -0.26]], 12));
            const flameTongue = (ox, oz, baseR, h, leanX, leanZ) => {
                const m = CM.revolve([[0, 0], [baseR, 0.04], [baseR * 0.85, h * 0.34], [baseR * 0.42, h * 0.70], [0, h]], 8);
                CM.transform(m, p => {
                    const t = Math.max(0, p[1] / Math.max(0.01, h));
                    const sway = t * t;
                    return [p[0] + ox + leanX * sway, p[1] - 0.30, p[2] + oz + leanZ * sway];
                });
                return m;
            };
            addM('glow', flameTongue(0, 0, 0.14, 0.78, 0.07, -0.05));
            addM('glow', flameTongue(0.11, 0.08, 0.10, 0.56, 0.10, 0.08));
            addM('glow', flameTongue(-0.12, 0.06, 0.10, 0.52, -0.11, 0.05));
            addM('glow', flameTongue(0.04, -0.12, 0.09, 0.48, -0.05, -0.10));
            addM('glow', flameTongue(-0.08, -0.09, 0.08, 0.40, -0.08, -0.06));
        } else if (id === 'well_frame') {
            // Medieval stone wishing well with capstone ring, glossy water interior, timber posts + braces, windlass crank, bucket & shingled roof
            addM('main', CM.revolve([[0.28, -0.48], [0.44, -0.48], [0.44, -0.08], [0.28, -0.08], [0.28, -0.48]], 20));
            addM('trim', CM.revolve([[0.26, -0.10], [0.48, -0.10], [0.48, -0.02], [0.26, -0.02]], 20));
            addM('glass', CM.revolve([[0, -0.24], [0.29, -0.24], [0.29, -0.20], [0, -0.20]], 16));
            for (const sx of [-0.38, 0.38]) {
                addM('trim', CM.chamferBox([sx, 0.10, 0], [0.09, 0.54, 0.09], 0.015));
                addM('trim', beamBetween([sx, 0.16, 0], [sx * 0.62, 0.30, 0], 0.055, 0.055));
            }
            // Windlass drum, iron crank handle & hanging wooden bucket
            addM('trim', CM.chamferBox([0, 0.10, 0], [0.88, 0.065, 0.065], 0.015));
            addM('main', CM.chamferBox([0, 0.10, 0], [0.36, 0.11, 0.11], 0.025));
            addM('trim', beamBetween([0.44, 0.10, 0], [0.44, 0.22, 0.12], 0.04, 0.04));
            addM('trim', CM.chamferBox([0, 0.0, 0], [0.03, 0.20, 0.03], 0.006));
            addM('main', CM.revolve([[0, -0.16], [0.10, -0.16], [0.12, -0.02], [0, -0.02]], 12));
            const roof = [[-0.50, 0.28], [0.50, 0.28], [0, 0.50]];
            addM('trim', extrudeZ(roof, 0.44));
            addM('main', CM.chamferBox([0, 0.49, 0], [0.09, 0.06, 0.90], 0.015));
        } else if (id === 'tombstone') {
            // Gothic carved memorial stele with 2-tier plinth, arched tablet, recessed inscription panel, flanking mini-columns & relief cross
            addM('trim', CM.chamferBox([0, -0.44, 0], [0.98, 0.11, 0.98], 0.025));
            addM('trim', CM.chamferBox([0, -0.34, 0], [0.84, 0.09, 0.80], 0.02));
            const poly = [[-0.38, -0.32], [0.38, -0.32], [0.38, 0.16]];
            for (let k = 0; k <= 12; k++) {
                const a = (k / 12) * Math.PI;
                poly.push([Math.cos(a) * 0.38, 0.16 + Math.sin(a) * 0.32]);
            }
            addM('main', extrudeZ(poly, 0.30));
            for (const sx of [-0.36, 0.36]) addM('trim', CM.chamferBox([sx, -0.06, 0.26], [0.09, 0.52, 0.14], 0.02));
            addM('trim', CM.chamferBox([0, 0.12, 0.31], [0.38, 0.08, 0.08], 0.015));
            addM('trim', CM.chamferBox([0, 0.04, 0.31], [0.095, 0.36, 0.08], 0.015));
            addM('trim', CM.chamferBox([0, -0.18, 0.31], [0.46, 0.04, 0.06], 0.008));
        } else if (id === 'potion_flask') {
            // Sculpted alchemy glass flask with cork stopper, leather neck wrap, glowing inner elixir + bubbles & metal filigree harness
            out.glowColor = '#3ef2b8';
            addM('main', CM.revolve([[0, -0.46], [0.34, -0.44], [0.46, -0.20], [0.44, 0.02], [0.18, 0.18], [0.16, 0.34], [0.23, 0.38], [0.14, 0.38], [0, 0.34]], 24));
            addM('glow', CM.revolve([[0, -0.40], [0.28, -0.38], [0.38, -0.18], [0.34, -0.02], [0, -0.02]], 18));
            addM('trim', CM.revolve([[0.15, 0.18], [0.21, 0.18], [0.21, 0.28], [0.15, 0.28]], 16));
            addM('trim', CM.revolve([[0.42, -0.16], [0.48, -0.16], [0.48, -0.08], [0.42, -0.08]], 22));
            addM('trim', CM.revolve([[0, 0.34], [0.15, 0.34], [0.18, 0.48], [0, 0.48]], 16));
        } else if (id === 'chain_link') {
            // Forged heavy oval iron anchor chain: 4 alternating 90°-twisted smooth swept oval links with center stud bars
            for (let k = 0; k < 4; k++) {
                const yc = -0.34 + k * 0.225;
                const turn = (k & 1) === 1;
                const pts = [];
                for (let s = 0; s <= 16; s++) {
                    const a = (s / 16) * TAU;
                    const u = Math.cos(a) * 0.24, v = Math.sin(a) * 0.14;
                    pts.push(turn ? [0, yc + v, u] : [u, yc + v, 0]);
                }
                addM(turn ? 'trim' : 'main', CM.sweep(pts, 0.068, 10, false));
                addM(turn ? 'trim' : 'main', CM.chamferBox([0, yc, 0], turn ? [0.10, 0.10, 0.36] : [0.36, 0.10, 0.10], 0.02));
            }
        } else if (id === 'street_hydrant') {
            // Cast-iron municipal fire hydrant with bolted octagonal base flange, fluted barrel, domed bonnet, operating nut & chained hose caps
            addM('trim', CM.revolve([[0, -0.48], [0.45, -0.48], [0.43, -0.35], [0, -0.35]], 16));
            addBoltRingY(addM, 'trim', 0.39, -0.34, 8, 0.048);
            addM('main', CM.revolve([[0, -0.36], [0.29, -0.36], [0.27, 0.22], [0.37, 0.26], [0.28, 0.38], [0.12, 0.43], [0, 0.45]], 20));
            addM('trim', CM.revolve([[0, 0.43], [0.11, 0.43], [0.11, 0.50], [0, 0.50]], 6));
            const FX = CM.frame([0, 0, 0], [0, 0, -1], [0, 1, 0]);
            addM('trim', CM.revolveOn(FX, 0, 0.06, [[0, -0.44], [0.11, -0.44], [0.11, 0.44], [0, 0.44]], 12, 0.5));
            const FZ = CM.frame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
            addM('trim', CM.revolveOn(FZ, 0, -0.02, [[0, 0.22], [0.14, 0.22], [0.14, 0.40], [0, 0.40]], 14, 0.5));
        } else if (id === 'dumpster') {
            // Urban commercial steel dumpster with sloped bin profile, stamped corrugation ribs, forklift sleeves, twin ribbed hinged lids & casters
            addM('main', CM.chamferBox([0, -0.04, 0], [0.94, 0.68, 0.86], 0.035));
            addM('trim', CM.chamferBox([0, 0.28, 0], [0.99, 0.075, 0.92], 0.02));
            for (let k = -2; k <= 2; k++) {
                addM('trim', CM.chamferBox([k * 0.20, -0.05, 0.44], [0.055, 0.58, 0.05], 0.01));
                addM('trim', CM.chamferBox([k * 0.20, -0.05, -0.44], [0.055, 0.58, 0.05], 0.01));
            }
            for (const sx of [-0.48, 0.48]) {
                addM('trim', CM.chamferBox([sx, 0.04, 0], [0.09, 0.22, 0.60], 0.02));
                addM('trim', CM.chamferBox([sx, 0.34, -0.40], [0.08, 0.08, 0.14], 0.015));
            }
            for (const sx of [-0.23, 0.23]) {
                addM('trim', CM.chamferBox([sx, 0.35, -0.01], [0.44, 0.09, 0.90], 0.025));
                addM('main', CM.chamferBox([sx, 0.40, -0.01], [0.34, 0.04, 0.72], 0.012));
                addM('trim', CM.chamferBox([sx, 0.34, 0.46], [0.18, 0.05, 0.06], 0.01));
            }
            for (const sx of [-0.36, 0.36]) for (const sz of [-0.32, 0.32]) {
                addM('trim', CM.chamferBox([sx, -0.40, sz], [0.11, 0.08, 0.11], 0.015));
                addM('trim', makeSphere([sx, -0.45, sz], 0.065, 10, 6));
            }
        } else {
            addM('main', CM.chamferBox([0, 0, 0], [1, 1, 1], 0.07));
        }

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

    const api = { CATEGORIES, MATERIALS, BLOCKS, BLOCK_MAP, ICONS, TEMPLATES, iconSvg, buildUnit };
    root.RRAssemblyBlocks = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
