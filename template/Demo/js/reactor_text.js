//=============================================================================
// reactor_text.js - RPG Reactor's own words in the game's language
//
// The words a game takes from its database (Terms, names, messages) are the
// maker's. This file is for the rest: the words RPG Reactor's own screens
// write - the online sign-in and chat, the character creator, the options
// RPG Reactor adds, map battles, the quest log, the victory screen - and the
// messages the online server sends to players.
//
//   ReactorText.t(english, ...args)   the words in the game's language; %1, %2 … filled from args
//   ReactorText.word(english)         the same, %1 … left for the caller
//   ReactorText.language()            the game's language: System.json `locale` ("ja_JP" → "ja")
//
// Each word is looked up by its English:
//   1. the project's own (Database › Terms › RPG Reactor's Words: System.json `reactorTexts`)
//   2. js/text/<language>.json, the language of System.json `locale` (Database › Terms › Game Language)
//   3. the English
// Only the game's own language is loaded, once System.json is, and the database counts as loaded
// when it is (a missing or broken file leaves the words in English). A plugin can add words:
//   Object.assign(ReactorText.table("ja"), { "My words": "私の言葉" });
//=============================================================================

(function(root) {
    "use strict";

    const ReactorText = root.ReactorText || {};
    root.ReactorText = ReactorText;
    const own = (object, key) => !!object && Object.prototype.hasOwnProperty.call(object, key);

    /** The languages js/text/ has (English needs no file). */
    ReactorText.LANGUAGES = ["en", "ja", "zh-Hant", "zh-Hans", "ko", "es", "pt", "fr", "it", "de", "ru", "pl", "el", "ar", "tr", "id", "vi", "th"];
    /** The locale Database › Terms writes for each. */
    ReactorText.LOCALES = {
        en: "en_US", ja: "ja_JP", "zh-Hant": "zh_TW", "zh-Hans": "zh_CN", ko: "ko_KR", es: "es_ES", pt: "pt_BR", fr: "fr_FR",
        it: "it_IT", de: "de_DE", ru: "ru_RU", pl: "pl_PL", el: "el_GR", ar: "ar_SA", tr: "tr_TR", id: "id_ID", vi: "vi_VN", th: "th_TH"
    };
    /** Where the files are, from the game's folder. */
    ReactorText.FOLDER = "js/text/";

    /** The language of a locale: "ja_JP" → "ja", "zh_TW" → "zh-Hant", "zh_CN" → "zh-Hans"; "" for one js/text/ does not have. */
    ReactorText.languageOf = function(locale) {
        const lower = String(locale || "").trim().replace(/-/g, "_").toLowerCase();
        if (/^zh/.test(lower)) return /^zh_(tw|hk|mo|hant)/.test(lower) ? "zh-Hant" : "zh-Hans";
        const prefix = lower.split("_")[0];
        return ReactorText.LANGUAGES.includes(prefix) ? prefix : "";
    };

    ReactorText.system = function() {
        return typeof $dataSystem !== "undefined" && $dataSystem ? $dataSystem : null;
    };

    ReactorText.language = function() {
        const system = ReactorText.system();
        return (system && ReactorText.languageOf(system.locale)) || "en";
    };

    /** The words of a language, by their English: what js/text/ gave, and what plugins added. */
    ReactorText.tables = ReactorText.tables || {};
    ReactorText.table = function(language) {
        return (ReactorText.tables[language] ||= {});
    };

    /** The words as the game shows them, %1 … still in them. */
    ReactorText.word = function(english) {
        const text = english === undefined || english === null ? "" : String(english);
        if (!text) return text;
        const system = ReactorText.system();
        const mine = system && system.reactorTexts;
        if (mine && typeof mine === "object" && own(mine, text) && typeof mine[text] === "string" && mine[text].trim()) return mine[text];
        const language = ReactorText.language();
        if (language === "en") return text;
        const table = ReactorText.tables[language];
        return (own(table, text) && typeof table[text] === "string" && table[text]) || text;
    };

    ReactorText.t = function(english, ...args) {
        let word = ReactorText.word(english);
        // Words that arrive written out, numbers and all (the server's "A password needs at least 8 characters."),
        // are looked up with their numbers as %1, %2 …
        if (!args.length && word === english && typeof english === "string" && /\d/.test(english) && ReactorText.language() !== "en") {
            const numbers = [];
            const template = english.replace(/\d+/g, number => { numbers.push(number); return "%" + numbers.length; });
            const found = ReactorText.word(template);
            if (found !== template) { word = found; args = numbers; }
        }
        if (!args.length) return word;
        return word.replace(/%(\d+)/g, (token, n) => {
            const value = args[Number(n) - 1];
            return value === undefined ? token : String(value);
        });
    };

    //-------------------------------------------------------------------------
    // Loading: js/text/<language>.json, once System.json says which.

    ReactorText._loading = ReactorText._loading || {};

    /** True once the game's language is loaded (or failed to, or needs no file); starts the load the first time. */
    ReactorText.ensureLoaded = function() {
        const language = ReactorText.language();
        if (language === "en") return true;
        const state = ReactorText._loading[language];
        if (state === "done") return true;
        if (!state) ReactorText.load(language);
        return ReactorText._loading[language] === "done";
    };

    ReactorText.load = function(language) {
        ReactorText._loading[language] = "loading";
        const finish = words => {
            if (words && typeof words === "object" && !Array.isArray(words)) {
                // What a plugin put in first stays: it is the game's own word.
                ReactorText.tables[language] = Object.assign({}, words, ReactorText.tables[language] || {});
            }
            ReactorText._loading[language] = "done";
        };
        try {
            if (typeof XMLHttpRequest === "undefined") return finish(null);
            const xhr = new XMLHttpRequest();
            xhr.open("GET", ReactorText.FOLDER + encodeURIComponent(language) + ".json");
            xhr.overrideMimeType("application/json");
            xhr.onload = () => {
                let words = null;
                if (xhr.status < 400) {
                    try { words = JSON.parse(xhr.responseText); } catch (error) { console.warn("ReactorText: js/text/" + language + ".json is not valid JSON", error); }
                }
                finish(words);
            };
            xhr.onerror = () => finish(null);
            xhr.send();
        } catch (error) {
            finish(null);
        }
    };

    // The database counts as loaded once the game's words are: the title screen's first word is already in its language.
    if (typeof DataManager !== "undefined" && typeof DataManager.isDatabaseLoaded === "function" && !DataManager.isDatabaseLoaded.__reactorText) {
        const isDatabaseLoaded = DataManager.isDatabaseLoaded;
        DataManager.isDatabaseLoaded = function() {
            if (!isDatabaseLoaded.apply(this, arguments)) return false;
            return ReactorText.ensureLoaded();
        };
        DataManager.isDatabaseLoaded.__reactorText = true;
    }
})(typeof globalThis !== "undefined" ? globalThis : this);
