#!/usr/bin/env node
"use strict";
// Two .cpuprofiles compared by function: self and inclusive time as ms per second profiled, the largest differences first.
//   node prof-diff.cjs <a.cpuprofile> <b.cpuprofile> [--top=40]     (a minus b)
const fs = require("node:fs");
const top = Number((process.argv.find(a => a.startsWith("--top=")) || "--top=40").slice(6));
function sums(file) {
    const p = JSON.parse(fs.readFileSync(file, "utf8")), byId = new Map(p.nodes.map(n => [n.id, n])), parent = new Map();
    for (const n of p.nodes) for (const c of n.children || []) parent.set(c, n.id);
    const label = n => { const f = n.callFrame; return (f.functionName || "(anon)") + " " + (f.url || "").split(/[\\/]/).pop() + ":" + (f.lineNumber + 1); };
    const selfById = new Map(), dts = p.timeDeltas || []; let total = 0;
    for (let i = 0; i < p.samples.length; i++) { const dt = (dts[i + 1] || dts[i] || 0) / 1000; selfById.set(p.samples[i], (selfById.get(p.samples[i]) || 0) + dt); total += dt; }
    const self = new Map(), incl = new Map(), seconds = total / 1000;
    for (const [id, ms] of selfById) { const n = byId.get(id), k = label(n); self.set(k, (self.get(k) || 0) + ms / seconds);
        const seen = new Set(); for (let at = id; at != null; at = parent.get(at)) { const kk = label(byId.get(at)); if (seen.has(kk)) continue; seen.add(kk); incl.set(kk, (incl.get(kk) || 0) + ms / seconds); } }
    return { self, incl, seconds };
}
const a = sums(process.argv[2]), b = sums(process.argv[3]);
const diff = (x, y) => { const out = []; for (const k of new Set([...x.keys(), ...y.keys()])) out.push([k, (x.get(k) || 0), (y.get(k) || 0)]); return out.sort((p, q) => Math.abs(q[1] - q[2]) - Math.abs(p[1] - p[2])).slice(0, top); };
const print = (title, rows) => { console.log(title); for (const [k, x, y] of rows) console.log(`${(x - y).toFixed(1).padStart(8)}  ${x.toFixed(1).padStart(7)} ${y.toFixed(1).padStart(7)}  ${k}`); };
console.log(`a ${a.seconds.toFixed(1)} s, b ${b.seconds.toFixed(1)} s; columns: a - b, a, b (ms per second)`);
print("-- self", diff(a.self, b.self));
print("-- inclusive", diff(a.incl, b.incl));
