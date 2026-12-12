/*
 * Save As for the Forge's tools: a file, or a folder of files, written anywhere on this computer, not only into the
 * project. A file through NW.js's save dialog (an <input type="file"> with `nwsaveas`); a folder through the editor's
 * own folder browser (RRFolderPicker: NW.js's folder dialog closes the whole editor on 0.117 and later).
 *
 *   RRForgeSaveAs.pick(suggestedName, startDir, extension, onPicked(targetPath))
 *   RRForgeSaveAs.folder(startDir, onPicked(folderPath))
 *   RRForgeSaveAs.writeFiles(folder, files: [{ name, data }]) → the paths written (subfolders made as needed)
 */
(function(root) {
    'use strict';
    /** The dialog's answer with the extension it should have (a name typed without one gets it). */
    function withExtension(filePath, extension) {
        if (!extension) return filePath;
        return filePath.toLowerCase().endsWith(extension.toLowerCase()) ? filePath : filePath + extension;
    }
    function picker(attributes, onPicked) {
        const input = document.createElement('input');
        input.type = 'file';
        input.style.display = 'none';
        for (const [k, v] of Object.entries(attributes)) if (v !== undefined && v !== null) input.setAttribute(k, v);
        input.addEventListener('change', () => {
            const file = input.files && input.files[0];
            const chosen = file && (file.path || input.value);
            input.remove();
            if (chosen) onPicked(chosen);
        });
        // Dismissing the dialog fires `cancel`, not `change`.
        input.addEventListener('cancel', () => input.remove());
        document.body.appendChild(input);
        input.click();
    }
    function pick(suggestedName, startDir, extension, onPicked) {
        picker({ nwsaveas: suggestedName, nwworkingdir: startDir || undefined, accept: extension || undefined }, chosen => onPicked(withExtension(chosen, extension)));
    }
    async function folder(startDir, onPicked) {
        const pick = root.RRFolderPicker && root.RRFolderPicker.pick;
        if (!pick) return;
        const tt = text => (root.I18n && typeof root.I18n.tText === 'function') ? root.I18n.tText(text) : text;
        const chosen = await pick({ title: tt('Export To Folder…'), startIn: startDir || undefined });
        if (chosen) onPicked(chosen);
    }
    function writeFiles(folderPath, files) {
        const fs = require('fs'), path = require('path'), written = [];
        for (const file of files) {
            const target = path.join(folderPath, file.name);
            if (path.relative(folderPath, target).startsWith('..')) throw new Error('A file would land outside the chosen folder: ' + file.name);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, file.data);
            written.push(target);
        }
        return written;
    }
    root.RRForgeSaveAs = { pick, folder, writeFiles, withExtension };
    if (typeof module !== 'undefined' && module.exports) module.exports = root.RRForgeSaveAs;
})(typeof window !== 'undefined' ? window : globalThis);
