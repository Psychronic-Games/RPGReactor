/**
 * RRHdrSidecar - an HDR effect's `.hdr.json` sidecar as the editor edits it.
 *
 * `check` says, field by field, what the game would refuse; a sidecar with
 * no problems is one RR_isValidHdrSidecar (and the runtime's `valid`)
 * accepts, and hdr-sidecar-model.test.cjs holds the three to the same
 * answers. `format` writes the fields in a fixed order, number lists on one
 * line, and keeps any field the editor does not know at the end.
 *
 * Messages are English, for the editor's tt().
 */
(function (root) {
    'use strict';

    const DEFAULT_GRADE = 'vec3 tmOut = hdr / (hdr + vec3(1.0));';
    const DEFAULT_BLOOM = Object.freeze({
        intensity: 0.675,
        sizes: Object.freeze([0.3, 1, 2, 10, 30, 64]),
        tints: Object.freeze([0.3465, 0.138, 0.1176, 0.066, 0.066, 0.061]),
        radiusScale: 2.4
    });
    // Unity's default prefilter clamp, used when a prefilter names none.
    const PREFILTER_CLAMP = 65472;

    const finite = Number.isFinite;
    const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

    /** A new sidecar with the defaults, for an HDR effect whose twin is `fallback`. */
    function create(fallback) {
        return {
            version: 1,
            gradeInput: 'hdr',
            grade: DEFAULT_GRADE,
            bloom: { intensity: DEFAULT_BLOOM.intensity, sizes: DEFAULT_BLOOM.sizes.slice(), tints: DEFAULT_BLOOM.tints.slice(), radiusScale: DEFAULT_BLOOM.radiusScale },
            fallback: fallback || ''
        };
    }

    /** Where a twin or companion name points, relative to effects/: beside `self` without '/', from the root with one. */
    function resolveName(self, other) {
        if (String(other).includes('/')) return String(other);
        const at = String(self || '').lastIndexOf('/');
        return (at >= 0 ? String(self).slice(0, at + 1) : '') + other;
    }

    const gradeOk = grade => typeof grade === 'string' && /\bhdr\b/.test(grade) && /\btmOut\b/.test(grade);

    /** Keys: at least one [frame, value] pair, frames rising, values zero or more (and at most `max`). */
    function keysOk(keys, max) {
        return Array.isArray(keys) && keys.length > 0 && keys.every((k, i) => Array.isArray(k) && k.length === 2
            && finite(k[0]) && finite(k[1]) && k[1] >= 0 && (max === undefined || k[1] <= max) && (i === 0 || k[0] > keys[i - 1][0]));
    }

    // What `check` says, in English for the editor's tt(); each is translated in I18nReviewedTranslations.js.
    const SAY = {
        object: 'The file does not hold an HDR settings object.',
        version: 'The file must have version 1 and gradeInput "hdr".',
        grade: 'The grade must be GLSL that reads hdr and declares tmOut.',
        gradeB: 'The second grade must be GLSL that reads hdr and declares tmOut.',
        gradeKeys: 'Grade keys must be [frame, value] pairs, frames rising, values from 0 to 1.',
        gradeKeysAlone: 'Grade keys need a second grade.',
        fallback: 'Name the twin: the normally graded effect played where HDR cannot be drawn.',
        companion: 'Name the companion without .efkefc; it cannot be this effect or its twin.',
        occludes: 'companionOccludes must be true or false.',
        bloom: 'Bloom settings are missing.',
        intensity: 'Intensity must be zero or more.',
        intensityKeys: 'Bloom keys must be [frame, value] pairs, frames rising, values zero or more.',
        radiusScale: 'Radius scale must be more than zero.',
        sizes: 'Give six sizes, each more than zero.',
        tints: 'Give six tints, each zero or more.',
        threshold: 'The threshold must be a number.',
        prefilter: 'The prefilter needs a threshold, a knee of zero or more, and a clamp more than zero or none.',
        downsample: 'The downsample must be "low" or "high".'
    };

    /**
     * What the game would refuse in this sidecar: [{ field, message }], empty
     * when it plays. `self`, the effect's name under effects/ without
     * `.efkefc` (as an animation names it), also checks that the companion
     * is not the effect itself or its twin under another spelling.
     */
    function check(s, self) {
        const out = [];
        const add = (field, message) => out.push({ field, message });
        if (!s || typeof s !== 'object' || Array.isArray(s)) {
            add('', SAY.object);
            return out;
        }
        if (s.version !== 1 || s.gradeInput !== 'hdr') add('version', SAY.version);
        if (!gradeOk(s.grade)) add('grade', SAY.grade);
        if (typeof s.fallback !== 'string' || !s.fallback) add('fallback', SAY.fallback);
        if (s.companion !== undefined && (typeof s.companion !== 'string' || !s.companion.trim() || /\.efkefc$/i.test(s.companion)
            || s.companion === s.fallback || (self && typeof s.fallback === 'string'
                && (resolveName(self, s.companion) === self || resolveName(self, s.companion) === resolveName(self, s.fallback))))) {
            add('companion', SAY.companion);
        }
        if (s.companionOccludes !== undefined && typeof s.companionOccludes !== 'boolean') add('companionOccludes', SAY.occludes);
        if (s.gradeB !== undefined) {
            if (!gradeOk(s.gradeB)) add('gradeB', SAY.gradeB);
            if (!keysOk(s.gradeKeys, 1)) add('gradeKeys', SAY.gradeKeys);
        } else if (s.gradeKeys !== undefined) {
            add('gradeKeys', SAY.gradeKeysAlone);
        }
        const b = s.bloom;
        if (!b || typeof b !== 'object') {
            add('bloom', SAY.bloom);
            return out;
        }
        if (!finite(b.intensity) || b.intensity < 0) add('bloom.intensity', SAY.intensity);
        if (!finite(b.radiusScale) || b.radiusScale <= 0) add('bloom.radiusScale', SAY.radiusScale);
        if (!Array.isArray(b.sizes) || b.sizes.length !== 6) add('bloom.sizes', SAY.sizes);
        else b.sizes.forEach((x, i) => { if (!finite(x) || x <= 0) add(`bloom.sizes.${i}`, SAY.sizes); });
        if (!Array.isArray(b.tints) || b.tints.length !== 6) add('bloom.tints', SAY.tints);
        else b.tints.forEach((x, i) => { if (!finite(x) || x < 0) add(`bloom.tints.${i}`, SAY.tints); });
        if (b.threshold !== undefined && !finite(b.threshold)) add('bloom.threshold', SAY.threshold);
        if (b.downsample !== undefined && b.downsample !== 'low' && b.downsample !== 'high') add('bloom.downsample', SAY.downsample);
        if (b.intensityKeys !== undefined && !keysOk(b.intensityKeys)) add('bloom.intensityKeys', SAY.intensityKeys);
        if (b.prefilter !== undefined) {
            const p = b.prefilter;
            if (!p || typeof p !== 'object' || Array.isArray(p)) add('bloom.prefilter', SAY.prefilter);
            else {
                if (!finite(p.threshold)) add('bloom.prefilter.threshold', SAY.prefilter);
                if (!finite(p.knee) || p.knee < 0) add('bloom.prefilter.knee', SAY.prefilter);
                if (p.clamp !== undefined && !(finite(p.clamp) && p.clamp > 0)) add('bloom.prefilter.clamp', SAY.prefilter);
            }
        }
        return out;
    }

    /** Which bloom cutoff a sidecar uses: 'prefilter' replaces the threshold where both are given. */
    function cutoff(s) {
        const b = s && s.bloom;
        if (!b) return 'none';
        if (b.prefilter !== undefined) return 'prefilter';
        if (b.threshold !== undefined) return 'threshold';
        return 'none';
    }

    const TOP = ['version', 'gradeInput', 'grade', 'gradeB', 'gradeKeys', 'bloom', 'fallback', 'companion', 'companionOccludes'];
    const BLOOM = ['intensity', 'intensityKeys', 'sizes', 'tints', 'radiusScale', 'threshold', 'prefilter', 'downsample'];
    const PREFILTER = ['threshold', 'knee', 'clamp'];

    function ordered(object, order) {
        if (!object || typeof object !== 'object' || Array.isArray(object)) return object;
        const out = {};
        for (const key of order) if (object[key] !== undefined) out[key] = object[key];
        for (const key of Object.keys(object)) if (!(key in out) && object[key] !== undefined) out[key] = object[key];
        return out;
    }

    /** The sidecar as file text: a fixed field order, each list of numbers (or of keys) on one line. */
    function format(s) {
        const top = ordered(s, TOP);
        if (top && top.bloom) {
            top.bloom = ordered(top.bloom, BLOOM);
            if (top.bloom.prefilter) top.bloom.prefilter = ordered(top.bloom.prefilter, PREFILTER);
        }
        const flat = value => Array.isArray(value) && value.every(x => typeof x === 'number'
            || (Array.isArray(x) && x.every(y => typeof y === 'number')));
        const write = (value, indent) => {
            if (flat(value)) return JSON.stringify(value).replace(/,/g, ', ');
            if (Array.isArray(value)) {
                if (!value.length) return '[]';
                const inner = indent + '  ';
                return '[\n' + value.map(v => inner + write(v, inner)).join(',\n') + '\n' + indent + ']';
            }
            if (value && typeof value === 'object') {
                const keys = Object.keys(value);
                if (!keys.length) return '{}';
                const inner = indent + '  ';
                return '{\n' + keys.map(k => inner + JSON.stringify(k) + ': ' + write(value[k], inner)).join(',\n') + '\n' + indent + '}';
            }
            return JSON.stringify(value);
        };
        return write(top, '') + '\n';
    }

    /** Parse file text: { sidecar } or { error } (the JSON parser's message). */
    function parse(text) {
        try {
            return { sidecar: JSON.parse(String(text).replace(/^﻿/, '')) };
        } catch (error) {
            return { error: error.message };
        }
    }

    /** Whether two sidecars hold the same settings. */
    function same(a, b) {
        return format(a) === format(b);
    }

    /** Whether two sidecars' bloom would draw alike (the game takes a grade group's bloom from its first sidecar). */
    function sameBloom(a, b) {
        return JSON.stringify(ordered(a && a.bloom, BLOOM)) === JSON.stringify(ordered(b && b.bloom, BLOOM));
    }

    root.RRHdrSidecar = {
        DEFAULT_GRADE, DEFAULT_BLOOM, PREFILTER_CLAMP, MESSAGES: Object.freeze(Object.values(SAY)),
        create, check, cutoff, format, parse, same, sameBloom, resolveName, clone
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = root.RRHdrSidecar;
})(typeof window !== 'undefined' ? window : globalThis);
