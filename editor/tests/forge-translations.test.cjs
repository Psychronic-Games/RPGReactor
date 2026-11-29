'use strict';
// Forge labels in all seventeen languages. These lived in the Character Builder and Prop Builder sweeps, where reading
// the translation tables made a sweep of a minute or more run again for any word added anywhere in the editor
// (2026-11-28). Here they cost under a second.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const dir = path.join(root, 'src', 'forge', 'Character3D');
const Mer = require(path.join(dir, 'MerfolkBody.js'));
const Q = require('./helpers/character-quality-matrix.cjs');

// From character-3d-merfolk.test.cjs.
test('every label the merfolk controls and poses show is translated into all 17 languages', () => {
    const src = ['I18nDeepTranslations.js', 'I18nReviewedTranslations.js', 'I18nManager.js'].map(f => { const p = path.join(root, 'src', f); return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : ''; }).join('\n');
    const sandbox = { window: { dispatchEvent() {} }, document: { readyState: 'complete', documentElement: {}, addEventListener() {}, querySelectorAll() { return []; } }, localStorage: { getItem() { return null; }, setItem() {} }, CustomEvent: class {} };
    sandbox.window.document = sandbox.document; sandbox.window.localStorage = sandbox.localStorage;
    const text = vm.runInNewContext(src + '\n(RR_TEXT_TRANSLATIONS)', sandbox);
    const html = [];
    const fake = { _section: l => html.push(l) || '', _select: (p, l, c) => { html.push(l, ...c.map(x => x[1])); return ''; }, _slider: s => html.push(s.label) || '', _check: (p, l) => html.push(l) || '' };
    Mer.panel(fake);
    const labels = [...new Set(html.concat(Mer.POSES.map(p => p.label)))];
    for (const locale of ['ja', 'es', 'zh-Hant', 'zh-Hans', 'ru', 'pt', 'de', 'fr', 'el', 'ko', 'ar', 'it', 'pl', 'id', 'vi', 'th', 'tr']) {
        for (const l of labels) assert.ok(text[locale] && text[locale][l], `${locale}: "${l}"`);
    }
});

// From prop-quality-20261030.test.cjs.
test('new prop names, fabric patterns and controls are translated in all seventeen locales',()=>{require('../src/I18nReviewedTranslations.js');const locales=globalThis.RR_REVIEWED_TRANSLATIONS.text;for(const key of ['Tactical trousers','Honeycomb shirt','Circuit shirt','Honeycomb','Circuit board','Curved bar counter','IV infusion stand','Patient monitor','Medical instrument trolley','Surgical examination lamp','Diagnostic scanner','Medical treatment station','Mail color','Embroidery color','Fabric contrast','Cushion material','Backrest recline','Vital signs'])for(const [locale,phrases]of Object.entries(locales))assert.ok(typeof phrases[key]==='string'&&phrases[key].length>0,locale+': '+key);assert.equal(Object.keys(locales).length,17);});

// From character-catalog-detail.test.cjs.
test('the additional garment and companion-wear choices have explicit locale labels',()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),scope={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/I18nReviewedTranslations.js'),'utf8'),scope);
 for(const [locale,catalog]of Object.entries(scope.RR_REVIEWED_TRANSLATIONS.text))for(const label of ['Bandana','Weather coat','Companion wear','Travel companion','Gambeson','Heraldic tabard','Gem brooch'])assert.ok(catalog[label]?.length,locale+'/'+label);
});

// From character-reference-and-hydrata.test.cjs.
test('cat type labels and Hydrata have explicit translations in every supported locale',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),scope={};vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/I18nReviewedTranslations.js'),'utf8'),scope);
 const labels=['Hydrata','Cat type',...Q.Creature.variantsFor(Q.Creature.kindRecipe('cat'))[0].choices.map(c=>c[1])];
 for(const [locale,catalog]of Object.entries(scope.RR_REVIEWED_TRANSLATIONS.text))for(const label of labels)assert.ok(typeof catalog[label]==='string'&&catalog[label].length>0,locale+'/'+label);
});
