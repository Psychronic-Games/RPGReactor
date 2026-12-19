/**
 * RPG Reactor's link to Steam: achievements and the Workshop, through steamworks.js (a Node-API addon with Valve's
 * steam_api library beside it, in node_modules/steamworks.js).
 *
 * It wakes only under NW.js and only when Steam launched the editor (Steam sets SteamAppId for what it starts), or
 * with RR_STEAM=1 for a developer run with the Steam client open. Everywhere else (the web editor, the release zips
 * run on their own, tests) every call answers "not available" and nothing is loaded. It never calls
 * RestartAppIfNecessary: the same editor ships outside Steam, and must open there without it.
 */
(function(root) {
    'use strict';
    const APP_ID = 4817110;
    const WORKSHOP_LEGAL = 'https://steamcommunity.com/sharedfiles/workshoplegalagreement';
    const VISIBILITY = { public: 0, friends: 1, private: 2, unlisted: 3 };
    // Steamworks UGCQueryType enum values for in-app Workshop browsing.
    const BROWSE_SORTS = { popular: 0, recent: 1, trending: 3, search: 11, subscribed: 12, updated: 19 };
    let client = null, why = '', tried = false;

    /** Steam started this editor (or a developer asked for Steam with RR_STEAM=1; RR_STEAM=0 turns it off). */
    function launchedBySteam(env) {
        const e = env || (typeof process !== 'undefined' && process.env) || {};
        if (e.RR_STEAM === '0') return false;
        return e.RR_STEAM === '1' || String(e.SteamAppId || '') === String(APP_ID) || String(e.SteamGameId || '') === String(APP_ID);
    }

    /**
     * On Windows, whether the addon is the build that finds Node-API in NW.js's node.dll (build-scripts/steamworks-nw).
     * The npm build ends the whole process as it loads, past any catch, so it is never required.
     */
    function loadsInNw() {
        if (typeof process === 'undefined' || process.platform !== 'win32') return true;
        try {
            const fs = require('fs'), path = require('path');
            const file = path.join(path.dirname(require.resolve('steamworks.js')), 'dist', 'win64', 'steamworksjs.win32-x64-msvc.node');
            return fs.readFileSync(file).includes('node.dll');
        } catch (_) { return false; }
    }

    function init() {
        if (tried) return client;
        tried = true;
        if (typeof require !== 'function' || typeof nw === 'undefined') { why = 'not-desktop'; return null; }
        if (!launchedBySteam()) { why = 'not-steam'; return null; }
        if (!loadsInNw()) { why = 'init-failed'; console.warn('[Steam] the Windows addon is the npm build, which stops NW.js; see build-scripts/steamworks-nw'); return null; }
        try {
            client = require('steamworks.js').init(APP_ID);
            why = '';
        } catch (error) {
            // Steam isn't running, the account doesn't own the app, or the addon is missing from this build.
            client = null; why = 'init-failed';
            console.warn('[Steam] could not connect:', error && error.message);
        }
        return client;
    }

    function need() {
        const c = init();
        if (!c) throw new Error('Steam is not available.');
        return c;
    }

    /** A steam:// link opens in the Steam client; without Steam the same page opens in the browser. */
    function open(steamUrl, webUrl) {
        const url = init() ? steamUrl : webUrl;
        if (typeof nw !== 'undefined' && nw.Shell && nw.Shell.openExternal) nw.Shell.openExternal(url);
        else if (typeof window !== 'undefined' && window.open) window.open(webUrl, '_blank', 'noopener');
    }

    const api = {
        APP_ID, WORKSHOP_LEGAL, VISIBILITY, BROWSE_SORTS, launchedBySteam,

        available() { return !!init(); },
        /** Why Steam isn't available: 'not-desktop', 'not-steam', 'init-failed', or '' when it is. */
        reason() { init(); return why; },
        playerName() { try { return init() ? client.localplayer.getName() : ''; } catch (_) { return ''; } },

        /** Unlock an achievement by its API name. Answers whether Steam has it unlocked. */
        unlock(name) {
            const c = init();
            if (!c) return false;
            try { return c.achievement.isActivated(name) || c.achievement.activate(name); } catch (error) { console.warn('[Steam] achievement', name, error && error.message); return false; }
        },

        /**
         * Create (when no itemId) and upload a Workshop item. `onCreated(id)` hears the new item's id before the
         * upload starts, so a failed upload can be retried as an update instead of leaving an empty item behind.
         * Answers { itemId, needsAgreement }: needsAgreement means the author hasn't accepted the Workshop terms,
         * and the item stays hidden until they do.
         */
        async publish(details, { onCreated, onProgress } = {}) {
            const c = need();
            let id = details.itemId ? BigInt(details.itemId) : null, agreement = false;
            if (id === null) {
                const made = await c.workshop.createItem(APP_ID);
                id = made.itemId; agreement = !!made.needsToAcceptAgreement;
                if (onCreated) onCreated(String(id));
            }
            const update = {};
            for (const key of ['title', 'description', 'changeNote', 'contentPath', 'previewPath', 'tags']) if (details[key]) update[key] = details[key];
            if (details.visibility in VISIBILITY) update.visibility = VISIBILITY[details.visibility];
            const done = await new Promise((resolve, reject) => c.workshop.updateItemWithCallback(id, update, APP_ID, resolve, reject,
                progress => { if (onProgress) onProgress({ status: progress.status, done: Number(progress.progress), total: Number(progress.total) }); }, 250));
            return { itemId: String(id), needsAgreement: agreement || !!(done && done.needsToAcceptAgreement) };
        },

        /** The items this account subscribes to: { id, installed, folder, downloading }. */
        subscribed() {
            const c = need();
            return c.workshop.getSubscribedItems().map(id => {
                const state = c.workshop.state(id), info = c.workshop.installInfo(id);
                // EItemState: 4 installed, 8 needs update, 16 downloading, 32 download pending.
                return { id: String(id), installed: !!(state & 4) && !!info, folder: info ? info.folder : '', downloading: !!(state & 48) };
            });
        },

        /** Titles, tags and preview links of items, by id: { [id]: { title, tags, previewUrl, owner } }. */
        async details(ids) {
            const c = need(), out = {};
            if (!ids.length) return out;
            const result = await c.workshop.getItems(ids.map(id => BigInt(id)), { includeLongDescription: false });
            for (const item of result.items || []) {
                if (item) out[String(item.publishedFileId)] = { title: item.title, tags: item.tags || [], previewUrl: item.previewUrl || '', description: item.description || '' };
            }
            return out;
        },

        /**
         * Steam Cloud (ISteamRemoteStorage), text files only. Steam keeps them in its own folder, sends them up when the
         * editor closes and brings them down before it starts. Off when the account or the player (the game's
         * Properties in the library) has Steam Cloud turned off.
         */
        cloud: {
            enabled() {
                const c = init();
                if (!c) return false;
                try { return c.cloud.isEnabledForAccount() && c.cloud.isEnabledForApp(); } catch (_) { return false; }
            },
            /** The file's text, or null when it isn't there. */
            read(name) {
                try { const c = need(); return c.cloud.fileExists(name) ? c.cloud.readFile(name) : null; } catch (_) { return null; }
            },
            write(name, text) {
                try { return !!need().cloud.writeFile(name, String(text)); } catch (error) { console.warn('[Steam] cloud write', name, error && error.message); return false; }
            }
        },

        /** Query the live Steam Workshop catalog in-app: { items, total, page, hasMore }. */
        async browse({ page = 1, sort = 'popular', tag = '', search = '' } = {}) {
            const c = need();
            const pageNum = Math.max(1, Math.floor(Number(page) || 1));
            const trimmedSearch = typeof search === 'string' ? search.trim() : '';
            const trimmedTag = typeof tag === 'string' ? tag.trim() : '';
            const queryType = trimmedSearch && sort === 'popular'
                ? BROWSE_SORTS.search
                : (Object.hasOwn(BROWSE_SORTS, sort) ? BROWSE_SORTS[sort] : BROWSE_SORTS.popular);
            const config = { includeLongDescription: false, cachedResponseMaxAge: 60 };
            if (trimmedTag) config.requiredTags = [trimmedTag];
            if (trimmedSearch) config.searchText = trimmedSearch;
            const result = await c.workshop.getAllItems(pageNum, queryType, 0, APP_ID, APP_ID, config);
            const items = [];
            for (const item of (result && result.items) || []) {
                if (!item || item.banned) continue;
                const stats = item.statistics || {};
                items.push({
                    id: String(item.publishedFileId),
                    title: item.title || '',
                    description: item.description || '',
                    tags: Array.isArray(item.tags) ? item.tags : [],
                    previewUrl: item.previewUrl || '',
                    upvotes: Number(item.numUpvotes || 0),
                    downvotes: Number(item.numDownvotes || 0),
                    subscriptions: Number(stats.numUniqueSubscriptions ?? stats.numSubscriptions ?? 0),
                    created: Number(item.timeCreated || 0),
                    updated: Number(item.timeUpdated || 0),
                    ownerId: item.owner && item.owner.steamId64 ? String(item.owner.steamId64) : ''
                });
            }
            const total = Number((result && result.totalResults) || 0);
            const returned = Number((result && result.returnedResults) || items.length);
            return { items, total, page: pageNum, hasMore: total > 0 ? (pageNum - 1) * 50 + returned < total : false };
        },

        /** Current local state of a Workshop item (works for both subscribed and auditioned items). */
        itemState(id) {
            const c = need(), big = BigInt(id);
            const state = c.workshop.state(big), info = c.workshop.installInfo(big);
            const dl = (state & 48) && typeof c.workshop.downloadInfo === 'function' ? c.workshop.downloadInfo(big) : null;
            return {
                id: String(id),
                subscribed: !!(state & 1),
                installed: !!(state & 4) && !!info && !!info.folder,
                folder: info && info.folder ? info.folder : '',
                downloading: !!(state & 48),
                progress: dl ? { current: Number(dl.current || 0), total: Number(dl.total || 0) } : null
            };
        },

        /** Fetch a Workshop item on demand (even before subscribing) and wait until its folder is ready. */
        async ensureDownloaded(id, { timeoutMs = 45000, pollMs = 250, onProgress, signal } = {}) {
            let st = this.itemState(id);
            if (st.installed && st.folder) return st;
            this.download(id);
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                if (signal && signal.aborted) throw new Error('Cancelled.');
                await new Promise(resolve => setTimeout(resolve, pollMs));
                st = this.itemState(id);
                if (onProgress && st.progress && st.progress.total > 0) onProgress(st.progress);
                if (st.installed && st.folder) return st;
            }
            throw new Error('Timed out waiting for Steam to download the item.');
        },

        download(id) { try { return need().workshop.download(BigInt(id), true); } catch (_) { return false; } },
        async subscribe(id) { await need().workshop.subscribe(BigInt(id)); },
        async unsubscribe(id) { await need().workshop.unsubscribe(BigInt(id)); },

        openWorkshop() { open('steam://url/SteamWorkshopPage/' + APP_ID, `https://steamcommunity.com/app/${APP_ID}/workshop/`); },
        openItem(id) { open('steam://url/CommunityFilePage/' + id, `https://steamcommunity.com/sharedfiles/filedetails/?id=${encodeURIComponent(id)}`); },
        /** The Workshop terms: a web page, opened in the Steam client's browser when Steam is there. */
        openAgreement() { open('steam://openurl/' + WORKSHOP_LEGAL, WORKSHOP_LEGAL); }
    };

    root.RRSteam = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
