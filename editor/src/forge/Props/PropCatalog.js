/**
 * RRPropCatalog - what the 3D Prop Builder offers to make, in the left
 * column: categories, and in them the types a person picks.
 *
 * A category: { id, label, order, parent? }: one with no parent is a top
 * section of the list (Weapons), one with a parent a short group inside it
 * (Firearms). A type: { id, category, label, icon, kind, start(),
 * matches(recipe), keywords?, hidden? }: `kind` is a model kind
 * registered with RRPropModel (its normalize and build), `start` gives
 * the recipe the type starts from, `matches` says which type a recipe is;
 * a hidden type is not listed (another type makes the same thing) but still
 * names the recipes it matches.
 * A kind's page is registered once with `ui(kind, page)`: { placeholder,
 * tabs: [[id, label]], panel(tab), act?(act, button), choose?(path, value),
 * moves?(recipe), reset(recipe) }, its functions called on the builder (so
 * `this._slider`, `this._select`, `this._color`, `this._check`,
 * `this._tiles` and `this._section` are at hand).
 *
 * A new kind is a file of its own that registers its model, its types and
 * its page here; nothing else changes.
 */
(function(root) {
    'use strict';

    const CATEGORIES = [];
    const TYPES = [];
    const UI = {};

    function category(c) {
        const i = CATEGORIES.findIndex(x => x.id === c.id);
        const entry = Object.assign({ order: 100 }, c);
        if (i >= 0) CATEGORIES[i] = entry; else CATEGORIES.push(entry);
        CATEGORIES.sort((a, b) => a.order - b.order);
        return entry;
    }

    const GENRES={modern:'Modern',fantasy:'Fantasy',historical:'Historical',scifi:'Sci-fi',wasteland:'Wasteland'};
    function add(type) {
        if(type.genre&&GENRES[type.genre]){
            const parent=type.category,id=parent+'-'+type.genre;
            if(!CATEGORIES.some(c=>c.id===id))category({id,label:GENRES[type.genre],parent,order:{historical:1,fantasy:2,modern:3,wasteland:4,scifi:5}[type.genre]});
            type={...type,category:id};
        }
        const i = TYPES.findIndex(x => x.id === type.id);
        const entry = Object.assign({ matches: () => false, keywords: '' }, type);
        if (i >= 0) TYPES[i] = entry; else TYPES.push(entry);
        return entry;
    }

    function ui(kind, page) { UI[kind] = page; return page; }

    /** The type a recipe is: the first of its kind that says so, else the first of its kind. */
    function typeOf(recipe) {
        const kind = recipe && recipe.kind;
        return TYPES.find(t => t.kind === kind && t.matches(recipe)) || TYPES.find(t => t.kind === kind) || null;
    }

    /**
     * The list as shown: each top category with the types right in it and
     * its groups ({ category, types }), only types matching `query` (by
     * label, keywords, group or section), empty groups and sections left out.
     * `types` of a section is every type it shows, its groups' included.
     */
    function grouped(query, translate) {
        const t = translate || (s => s);
        const q = String(query || '').trim().toLowerCase();
        const fits = (x, ...cats) => {
            if (x.hidden) return false;
            if (!q) return true;
            const words = [t(x.label), x.label, x.keywords, ...cats.flatMap(c => [t(c.label), c.label])].join(' ').toLowerCase();
            return q.split(/\s+/).every(w => words.includes(w));
        };
        const node=(category,parents=[])=>{
            if(parents.some(p=>p.id===category.id))return null;
            const chain=parents.concat(category),own=TYPES.filter(x=>x.category===category.id&&fits(x,...chain));
            const groups=CATEGORIES.filter(c=>c.parent===category.id).map(c=>node(c,chain)).filter(g=>g&&g.types.length);
            return {category,own,groups,types:own.concat(...groups.map(g=>g.types))};
        };
        return CATEGORIES.filter(c=>!c.parent).map(c=>node(c)).filter(g=>g.types.length);
    }

    /** The top section a category sits in. */
    function topOf(id) { let c = CATEGORIES.find(x => x.id === id); const seen=new Set(); while(c&&c.parent){if(seen.has(c.id))return null;seen.add(c.id);c=CATEGORIES.find(x=>x.id===c.parent);} return c || null; }

    /** Small line icons (24 x 24, currentColor) the types are shown with. */
    const ICONS = {
        car: '<path d="M3 12l2-5h14l2 5v6H3zM3 12h18M7 18v3m10-3v3M6 15h2m8 0h2"/>',
        motorcycle: '<circle cx="5" cy="17" r="4"/><circle cx="19" cy="17" r="4"/><path d="M5 17l5-8 5 8H5m9-13h3l2 13M7 9h6"/>',
        aircraft: '<path d="M12 2l3 8 7 4v3l-8-2v5l3 2H7l3-2v-5l-8 2v-3l7-4z"/>',
        walker: '<path d="M8 3h8l3 8H5zM9 11v5l-3 5H3m12-10v5l3 5h3M5 7H2v8m17-8h3v8"/>',
        chair: '<path d="M6 13V4h12v9M4 13h16v4H4zM6 17v4m12-4v4"/>',
        sofa: '<path d="M5 11V6h14v5M3 10h3v7h12v-7h3v9H3zM5 19v2m14-2v2M6 14h12m-6-8v8"/>',
        table: '<path d="M2 8h20v4H2zM5 12v9m14-9v9M5 17h14"/>',
        bed: '<path d="M3 19V5h18v14M3 12h18v5H3m3-5V8h5v4m2 0V8h5v4M5 19v2m14-2v2"/>',
        cabinet: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M12 3v18M9 11v3m6-3v3"/>',
        appliance: '<rect x="5" y="2" width="14" height="20" rx="1"/><path d="M5 9h14M8 5v2m0 5v4"/>',
        screen: '<rect x="2" y="3" width="20" height="14" rx="1"/><path d="M12 17v4m-5 0h10M6 8h7m-7 4h12"/>',
        console: '<path d="M4 3h7v7H4zm9 0h7v7h-7zM4 12h16l2 5H2zM4 17v5m16-5v5M7 14h2m3 0h2m3 0h1"/>',
        elevator: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M12 7v14M4 7h16M9 5l1.5-1.5L12 5m2 0l1.5 1.5L17 5"/>',
        server: '<rect x="5" y="2" width="14" height="20" rx="1"/><path d="M5 8h14M5 15h14M8 5h5m-5 6h5m-5 7h5m3-13h.1m-.1 6h.1m-.1 7h.1"/>',
        crate: '<path d="M3 6l9-4 9 4v13l-9 3-9-3zM3 6l9 4 9-4M12 10v12M3 12l9 4 9-4"/>',
        equipment: '<path d="M8 5l4-2 4 2 5 4-3 4-2-1v9H8v-9l-2 1-3-4z"/>',
        flag: '<path d="M5 21V3"/><path d="M5 4c3-1.5 5 1.5 8 0s4.5-.5 6 .5v8c-1.5-1-3-1.5-6 0s-5-1.5-8 0"/>',
        streamer: '<path d="M5 21V3"/><path d="M5 4c4 0 7 2 15 4-8 1-11 3-15 4"/>',
        banner: '<path d="M5 21V3"/><path d="M5 4h7v15l-3.5-3L5 19z"/>',
        hanging: '<path d="M2 5h20"/><path d="M5 5v9l2-2 2 2V5"/><path d="M11 5v12l2-2 2 2V5"/><path d="M17 5v8l2-2 2 2V5"/>',
        cutout: '<path d="M7 20l2-6-4-4 5-1 2-5 2 5 5 1-4 4 2 6-5-3z"/>',
        turned: '<path d="M9 3h6"/><path d="M10 3c0 3-4 5-4 10s3 8 6 8 6-3 6-8-4-7-4-10"/>',
        framed: '<rect x="3" y="4" width="18" height="16" rx="1"/><rect x="7" y="8" width="10" height="8"/>',
        sword: '<path d="M14 4l6-1-1 6-9 9"/><path d="M6 14l4 4"/><path d="M8 16l-4 4"/>',
        dagger: '<path d="M15 5l4-1-1 4-6 6"/><path d="M9 12l3 3"/><path d="M10.5 13.5L6 18"/>',
        curved: '<path d="M19 3c-1 6-5 10-10 12"/><path d="M7 13l4 4"/><path d="M9 15l-4 4"/>',
        pistol: '<path d="M3 8h17v4H11l-1 2H8l-1 5H4l1-7H3z"/>',
        rifle: '<path d="M2 10h14l6-1v3H12l-2 2H7l-1 3H3l1-4H2z"/>',
        shotgun: '<path d="M2 9h20v2H2z"/><path d="M8 11v2l-3 4H3l2-6"/>',
        blaster: '<path d="M3 8h14l3 2-3 2H11l-1 2H8l-1 5H4l1-7H3z"/><path d="M20 10h2"/>',
        cannon: '<rect x="3" y="8" width="14" height="6" rx="2"/><path d="M17 10h5v2h-5"/><path d="M7 14l-1 5h3l1-5"/>',
        skyscraper: '<path d="M12 2v3M8 7h8v14H8zM5 12h3v9H5zm11-2h3v11h-3zM10 10h1m2 0h1m-4 3h1m2 0h1m-4 3h1m2 0h1"/>',
        dome: '<path d="M3 18a9 9 0 0 1 18 0zM3 18h18M12 9v9M7.5 10.5c1 2.2 1.5 4.8 1.5 7.5m7.5-7.5c-1 2.2-1.5 4.8-1.5 7.5M5 14h14"/>',
        skywalk: '<path d="M2 14h20M4 14v6m16-6v6M4 14a8 8 0 0 1 16 0M8 10v4m4-5v5m4-4v4"/>',
        kiosk: '<path d="M3 8l18-2v3H3zM5 9v11m14-11v11M3 20h18M7 13h10v7H7z"/>',
        pipes: '<path d="M3 9h10a4 4 0 0 1 4 4v8M3 13h9a1 1 0 0 1 1 1v7M7 7v8m6 1h6"/>',
        tracks: '<path d="M7 3l-3 18M17 3l3 18M6 7h12M5 12h14M4 17h16"/>',
        pool: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M6 11c1.5-1 3 1 4.5 0s3 1 4.5 0 2.5 1 3 0M6 15c1.5-1 3 1 4.5 0s3 1 4.5 0 2.5 1 3 0"/>',
        dumpster: '<path d="M4 9l1 10h14l1-10zM3 9h18l-2-4H5zM9 12v4m6-4v4M7 19v2m10-2v2"/>',
        trashcan: '<path d="M6 7h12l-1 14H7zM5 7h14M9 7V4h6v3M10 11v6m4-6v6"/>',
        streetlight: '<path d="M8 21V6a4 4 0 0 1 4-4h5v3h-3M5 21h6M16 7v2"/>',
        billboard: '<rect x="3" y="4" width="18" height="10" rx="1"/><path d="M12 14v7M8 21h8M6 8h5m-5 3h9"/>',
        planter: '<path d="M4 13h16l-1.5 7h-13zM2 13h20M8 13c0-3 2-5 4-5s4 2 4 5"/>',
        drum: '<ellipse cx="12" cy="5" rx="6" ry="2.2"/><path d="M6 5v14c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2V5M6 10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2M6 15c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2"/>',
        burnbarrel: '<path d="M7 10h10v11H7zM7 14h10M7 18h10M12 3c1.5 2 2.5 3.5 1.5 5.5C12.5 9.5 10 9 10 7c0-1.5 1-2.5 2-4z"/>',
        toxic: '<circle cx="12" cy="12" r="2.2"/><path d="M12 3a9 9 0 0 1 7.8 4.5L15 10.3a3.5 3.5 0 0 0-6 0L4.2 7.5A9 9 0 0 1 12 3zm0 18a9 9 0 0 1-7.8-4.5l4.8-2.8a3.5 3.5 0 0 0 6 0l4.8 2.8A9 9 0 0 1 12 21z"/>',
        rubble: '<path d="M2 20l4-6 5 2 3-5 5 3 3 6zM8 10l4-6m2 4l4-4"/>',
        barricade: '<path d="M3 20l2-12h14l2 12M4 11h16M4 16h16M7 8l-3 12m13-12l3 12M7 4l3 4m4-4l-2 4m5-4l1 4"/>',
        vending: '<rect x="5" y="2" width="14" height="20" rx="1"/><path d="M8 5h8v8H8zM8 17h6M16 14v3M9 6l5 6"/>',
        botwreck: '<polygon points="12,5 17,8 17,14 12,17 7,14 7,8"/><path d="M7 9L3 6l-1 4M17 9l4-3 1 4M7 14l-4 3 1 3M17 14l4 3-1 3M10 11h4"/>',
        neonsign: '<path d="M6 21L9 4M7 7l12 3-1.5 7-12-3zM11 10l5 1.3"/>',
        ewaste: '<rect x="3" y="4" width="11" height="9" rx="1"/><path d="M6 13v3h5v-3M14 10h6v9h-8v-3M5 7l4 4m6 4h3"/>'
    };
    function icon(name, size) {
        const body = ICONS[name] || ICONS.flag, s = size || 16;
        return `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
    }

    // The categories this builder starts with; more slot in by order (furniture, containers, lights...).
    category({ id: 'banners', label: 'Banners & Flags', order: 10 });
    category({ id: 'picture', label: 'From Picture', order: 20 });
    category({ id: 'weapons', label: 'Weapons', order: 40 });
    category({ id: 'swords', label: 'Swords & Blades', order: 41, parent: 'weapons' });
    category({ id: 'firearms', label: 'Firearms', order: 42, parent: 'weapons' });
    category({ id: 'scifi', label: 'Sci-fi', order: 43, parent: 'weapons' });
    category({ id: 'wearables', label: 'Wearables', order: 60 });
    category({ id: 'acc-hats', label: 'Headwear', order: 61, parent: 'wearables' });
    category({ id: 'acc-face', label: 'Eyewear & Headsets', order: 62, parent: 'wearables' });
    category({ id: 'acc-masks', label: 'Masks', order: 63, parent: 'wearables' });
    category({ id: 'acc-back', label: 'Capes & Scarves', order: 65, parent: 'wearables' });
    category({ id: 'acc-packs', label: 'Packs & Harnesses', order: 65.5, parent: 'wearables' });
    category({ id: 'gear', label: 'Tools & Gear', order: 70 });
    category({ id: 'instruments', label: 'Instruments', order: 75 });

    const api = { CATEGORIES, TYPES, UI, ICONS, category, add, ui, typeOf, grouped, topOf, icon };
    root.RRPropCatalog = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
