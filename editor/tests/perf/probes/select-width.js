(async () => {
    // Database > System 2 > Advanced Settings in a real browser: whether choosing another Graphics Backend changes
    // the width of the fields above it. The editor's stylesheet is loaded into this page, a table like the editor's
    // is built at a few panel widths, with the select as it was and held in a box that gives the column no width of
    // its own, and the first field's width is read for each choice.
    const args = Object.assign({ css: "" }, globalThis.__probeArgs || {});
    const fs = require("fs");
    const style = document.createElement("style"); style.textContent = fs.readFileSync(args.css, "utf8"); document.head.appendChild(style);
    const options = [["auto", "Auto (best for each machine)"], ["d3d11", "Direct3D 11"], ["d3d11on12", "Direct3D 11 on 12"], ["gl", "OpenGL"], ["vulkan", "Vulkan"]];
    const field = "width: 100%; font-size: 12px; box-sizing: border-box;";
    const build = (held, width) => {
        const host = document.createElement("div");
        host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;z-index:99999;background:#222;`;
        const select = `<select class="database-field-value" style="${field}">${options.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select>`;
        host.innerHTML = `<table class="traits-table" style="width: 100%;"><thead><tr><th>Setting</th><th>Value</th></tr></thead><tbody>
            <tr><td style="font-size:12px;white-space:nowrap;">Screen Width</td><td><input type="number" class="database-field-value first" value="816" style="${field}"></td></tr>
            <tr><td style="font-size:12px;white-space:nowrap;">Main Font</td><td><input type="text" class="database-field-value" value="" style="${field}"></td></tr>
            <tr><td style="font-size:12px;white-space:nowrap;">Graphics Backend (Windows)</td><td>${held ? `<div style="contain: inline-size;">${select}</div>` : select}</td></tr></tbody></table>`;
        document.body.appendChild(host);
        return host;
    };
    const rows = [];
    for (const width of [300, 380, 520]) for (const held of [false, true]) {
        const host = build(held, width), select = host.querySelector("select"), first = host.querySelector(".first"), widths = {};
        for (const [value] of options) { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); await new Promise(res => requestAnimationFrame(res)); widths[value] = +first.getBoundingClientRect().width.toFixed(1); }
        rows.push({ panel: width, held, firstFieldWidth: widths, selectWidth: +select.getBoundingClientRect().width.toFixed(1), tableWidth: +host.querySelector("table").getBoundingClientRect().width.toFixed(1) });
        host.remove();
    }
    style.remove();
    return { chrome: navigator.userAgent.replace(/.*Chrome\/([\d.]+).*/, "$1"), rows };
})()
