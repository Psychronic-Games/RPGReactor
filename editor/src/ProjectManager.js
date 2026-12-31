// RPG Reactor - Project Manager
// Handles project creation, loading, and saving

class ProjectManager {
    _t(text, params = {}) {
        let value = typeof window !== 'undefined' && window.I18n
            ? window.I18n.tText(text)
            : text;
        for (const [key, replacement] of Object.entries(params)) {
            value = value.split(`{${key}}`).join(String(replacement));
        }
        return value;
    }

    // Atomic write for project data: write a temp sibling then rename over
    // the destination, so a crash/kill/full-disk mid-write can never destroy
    // the previous good file. Falls back to a plain write when the fs
    // implementation has no renameSync (test mocks, web host shims).
    _writeFileAtomic(fs, filePath, data, options) {
        const atomic = (typeof window !== 'undefined' && window.RRWriteFileAtomicSync) || null;
        if (atomic && fs && typeof fs.renameSync === 'function') {
            atomic(fs, filePath, data, options);
        } else {
            fs.writeFileSync(filePath, data, options);
        }
    }

    constructor() {
        this.fs = null;
        this.path = null;
        this.lastLoadError = null;
        this.lastCreateError = null;

        const host = typeof window !== 'undefined' ? window.RPGReactorHost : null;
        if (host?.fs && host?.path) {
            this.fs = host.fs;
            this.path = host.path;
        }

        // Initialize Node.js modules if running in NW.js
        if (!this.fs && typeof nw !== 'undefined') {
            this.fs = require('fs');
            this.path = require('path');
        }
    }

    async _readJsonWithRetry(filePath, attempts = 3) {
        let lastError = null;
        for (let attempt = 0; attempt < attempts; attempt++) {
            try {
                return RRJson.read(this.fs, filePath);
            } catch (error) {
                lastError = error;
                if (attempt + 1 < attempts && typeof setTimeout === 'function') {
                    await new Promise(resolve => setTimeout(resolve, 25 * (attempt + 1)));
                }
            }
        }

        const error = new Error(this._t('Could not read {file}: {error}', {
            file: this.path.basename(filePath),
            error: lastError?.message || lastError
        }));
        error.code = lastError?.code;
        error.filePath = filePath;
        throw error;
    }

    getEngineVersion() {
        if (typeof window !== 'undefined' && window.RPGReactorHost?.version) {
            return window.RPGReactorHost.version;
        }
        if (!this.fs || !this.path || typeof process === 'undefined') {
            return '0.0.0';
        }

        try {
            const packagePath = this.path.join(process.cwd(), 'package.json');
            const packageData = RRJson.parse(this.fs.readFileSync(packagePath));
            return packageData.version || '0.0.0';
        } catch (error) {
            console.warn('Could not read RPG Reactor version from package.json:', error);
            return '0.0.0';
        }
    }

    /**
     * Create a project at targetPath. By default the bundled Demo template is
     * copied; `options.blank` writes the starter scaffold instead (an empty
     * database and one map).
     */
    async createNewProject(targetPath, projectName, options = {}) {
        this.lastCreateError = null;
        if (!this.fs || !this.path) {
            console.error('File system not available');
            this.lastCreateError = 'File system not available';
            return false;
        }

        try {
            if (!this.isSafeProjectName(projectName)) {
                throw new Error('Project name must be a safe single folder name.');
            }
            const resolvedTarget = this.path.resolve(targetPath);

            console.debug(`Creating new project: ${projectName} at ${targetPath}`);

            const engineVersion = this.getEngineVersion();
            const templatePath = options.blank ? null : this.getTemplateProjectPath();
            const runtimePath = this.getRuntimePath();

            if (this.fs.existsSync(resolvedTarget)) {
                const stat = this.fs.lstatSync ? this.fs.lstatSync(resolvedTarget) : this.fs.statSync(resolvedTarget);
                if (!stat.isDirectory() || stat.isSymbolicLink?.()) {
                    throw new Error(this._t('Project target must be an ordinary directory.'));
                }
                if (this.fs.readdirSync(resolvedTarget).length > 0) {
                    throw new Error(this._t('Project target already exists and is not empty.'));
                }
            } else {
                this.fs.mkdirSync(resolvedTarget);
            }
            targetPath = resolvedTarget;

            if (templatePath) {
                await this.copyDirectory(templatePath, targetPath, relPath => ProjectManager.isTemplateCopyExcluded(relPath));
                if (runtimePath) {
                    await this.copyRuntimeIntoProject(runtimePath, this.path.join(targetPath, 'js'), true);
                }
                this.updateCopiedTemplateProject(targetPath, projectName, engineVersion);
            } else {
                if (!runtimePath) {
                    console.error('Runtime corescript directory not found. Expected runtime/ beside the editor source.');
                    console.error('Current working directory:', process.cwd());
                    return false;
                }

                await this.createStarterProject(targetPath, projectName, engineVersion, runtimePath);
                this.writeProjectMetadata(targetPath, projectName, engineVersion);
            }

            console.debug('Project created successfully!');
            return true;
        } catch (error) {
            console.error('Error creating project:', error);
            this.lastCreateError = error.message || String(error);
            return false;
        }
    }

    isSafeProjectName(projectName) {
        if (typeof projectName !== 'string' || !projectName || projectName !== projectName.trim()) return false;
        if (projectName === '.' || projectName === '..' || /[\\/\0-\x1f]/.test(projectName)) return false;
        if (/[. ]$/.test(projectName)) return false;
        return !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(projectName);
    }

    /**
     * A game's GPU switches: the discrete GPU on a dual-GPU Windows laptop, and
     * hardware WebGL on a GPU Chromium's blocklist would leave without it.
     */
    static GPU_CHROMIUM_ARGS = Object.freeze(['--force-high-performance-gpu', '--ignore-gpu-blocklist']);

    /**
     * No vsync and no frame-rate limit: the game draws as fast as the machine allows (its logic still runs at 60),
     * each frame shown the moment it is drawn, which can tear. Only for a project with V-Sync off (Database >
     * System 2 > Advanced Settings; `"reactorVsync": false` in the manifest). V-Sync is on by default since
     * 2026-11-17, as in NW.js itself: players reported tearing, and the owner found it more even on a 180 Hz monitor.
     * (From 2026-11-07 to then every project carried these.)
     */
    static UNCAPPED_CHROMIUM_ARGS = Object.freeze(['--disable-gpu-vsync', '--disable-frame-rate-limit']);

    /**
     * The graphics backends a project can fix for its game under Windows (Database > System 2 > Advanced Settings >
     * Graphics Backend, kept as System.json `advanced.graphicsBackend`); anything else is Auto, where each machine
     * finds its own by playing (runtime/reactor_main.js, ReactorBackend). The browser takes its backend from its
     * command line before any of the game runs, so a fixed choice is carried into the manifest's chromium-args as
     * `--use-angle=<name>`, with `"reactorAngle": "<name>"` beside it to say the editor wrote it
     * (applyGpuChromiumArgs). The game's own learning stands down for a project that names its backend.
     * Vulkan can be named and is never tried by Auto: on the Iris Xe laptop the game ran on it and the window
     * stayed blank (2026-11-08 and 2026-11-15; two causes, both answered 2026-11-16: WINDOW_PRESENT_ARG here and
     * Graphics.LayerUploads in the runtime; and PIPELINE_LIBRARY_ARG for the snow it then showed), so it is for
     * whoever has seen it draw on the machines they ship to.
     */
    static GRAPHICS_BACKENDS = Object.freeze(['d3d11', 'd3d11on12', 'gl', 'vulkan']);
    static RENDERERS_3D = Object.freeze(['webgpu', 'webgl']);
    static normalizeRenderer3D(value) {
        return value === 'webgl' ? 'webgl' : 'webgpu';
    }
    /** The project's 3D Renderer choice (System.json `advanced.renderer3d`): "webgpu" (default) or "webgl". */
    projectRenderer3D(projectPath) {
        try {
            if (!this.fs || !this.path || !projectPath) return 'webgpu';
            const file = this.path.join(projectPath, 'data', 'System.json');
            if (!this.fs.existsSync(file)) return 'webgpu';
            const system = RRJson.parse(this.fs.readFileSync(file, 'utf8'));
            return ProjectManager.normalizeRenderer3D(system && system.advanced && system.advanced.renderer3d);
        } catch (error) { return 'webgpu'; }
    }
    static SOFTWARE_VIDEO_ARG = '--disable-accelerated-video-decode';
    // Vulkan builds shaders on its own threads only when asked: without this the browser reports no
    // KHR_parallel_shader_compile, the game cannot hold a thing back until its shader is ready, and each build stops
    // the frame that first draws it (RTX 5070 on Linux, first room of the Demo: the game's thread waited 170 to 515 ms
    // and one frame took 0.9 to 1.15 s; with it 25 to 35 ms and 0.2 s, 2026-11-15).
    static PARALLEL_SHADERS_ARG = '--enable-angle-features=enableParallelCompileAndLink';
    // Under Windows the browser hands its window's picture to DirectComposition, which takes it from Direct3D. On
    // Vulkan nothing reaches the screen that way: the game runs and its window is one flat dark grey, title bar and
    // all (Iris Xe laptop, NW.js 0.107, 2026-11-16: the Demo, and a bare WebGL page of a triangle just the same;
    // a picture taken through the debugger showed the page drawn, a picture of the screen did not). With this the
    // browser presents straight to the window, as it does on Linux. Another system does not know the switch.
    static WINDOW_PRESENT_ARG = '--disable-direct-composition';
    // Vulkan's pipeline libraries (draw state linked from parts, ANGLE's supportsGraphicsPipelineLibrary) fill a
    // triangle's edges twice on the Iris Xe under Windows: whatever is blended shows its triangles as a net, and the
    // lights' glow, drawn small and filtered up, as snow over the lit floor (2026-11-16; the glow's small picture
    // had 500 texels standing out of its neighbours where OpenGL's had 30, and 30 with the libraries off). Without
    // them the first room ran no slower (42.0 and 41.5 frames a second against 40.1 and 40.5) with fewer long frames.
    // Not measured on another card; unless the project names ANGLE features to disable itself.
    // The same switch turns off the swapchain's maintenance extension (ANGLE's supportsSwapchainMaintenance1): with it
    // on, the RTX 3060 laptop (NVIDIA 32.0.16.1742, Optimus beside an Intel UHD) crashes the graphics process at the
    // first resize of a Vulkan window, and the process started again cannot take the window back ("already connected
    // to a VkSurfaceKHR"): the Demo's window stays black from its title on, since the game sizes its window at start.
    // A bare WebGL page of a triangle does the same on a resizeTo (not on a maximize); Direct3D 11 and OpenGL do not,
    // nor Vulkan with this feature off (2026-11-17: the title, the first map and a resize in play all drawn on the
    // screen). Its surface twin, supportsSurfaceMaintenance1, off alone still crashed.
    static PIPELINE_LIBRARY_ARG = '--disable-angle-features=supportsGraphicsPipelineLibrary,supportsSwapchainMaintenance1';
    // Written by the editor of 2026-11-16 into a Vulkan project's manifest: taken for ours, replaced and removed as ours.
    static OLDER_PIPELINE_LIBRARY_ARGS = Object.freeze(['--disable-angle-features=supportsGraphicsPipelineLibrary']);
    static normalizeGraphicsBackend(value) {
        return ProjectManager.GRAPHICS_BACKENDS.includes(value) ? value : 'auto';
    }
    /** The project's own choice, read from its System.json: one of GRAPHICS_BACKENDS or "auto"; undefined where it cannot be read. */
    projectGraphicsBackend(projectPath) {
        try {
            if (!this.fs || !this.path || !projectPath) return undefined;
            const file = this.path.join(projectPath, 'data', 'System.json');
            if (!this.fs.existsSync(file)) return undefined;
            const system = RRJson.parse(this.fs.readFileSync(file, 'utf8'));
            return ProjectManager.normalizeGraphicsBackend(system && system.advanced && system.advanced.graphicsBackend);
        } catch (error) { return undefined; }
    }

    /**
     * What a new project leaves behind when it copies the template: the template's own
     * editor lock (held while the template is open), its saves, backups, screenshots and
     * battle-test copies of the database.
     */
    static isTemplateCopyExcluded(relPath) {
        const parts = String(relPath || '').split(/[\\/]+/).filter(Boolean);
        if (parts.length === 1) {
            return ['.rpgreactor.lock', 'save', 'Backup', 'BACKUP', 'backup', 'Screenshots'].includes(parts[0]);
        }
        // What the Demo's author shared on the Steam Workshop (its item ids) and the pictures chosen for it: a new
        // project would take those items for its own and try to update them, which Steam refuses.
        if (parts[0] === 'forge' && ((parts.length === 2 && parts[1] === 'workshop.json') || parts[1] === 'workshop-pictures')) return true;
        return parts.length === 2 && parts[0] === 'data' && /^Test_.*\.json$/.test(parts[1]);
    }

    /**
     * Save As: copy the project at `sourcePath` to `targetPath`, a folder that
     * is not there yet and not inside the project, and give the copy
     * `projectName`. The copy is made under a temporary name beside the target
     * and renamed once whole, so a failed copy leaves nothing at the target.
     * The project's editor lock stays behind. Throws with a reason on failure.
     */
    async copyProjectTo(sourcePath, targetPath, projectName) {
        if (!this.fs || !this.path) throw new Error('File system not available');
        if (!this.isSafeProjectName(projectName)) throw new Error(this._t('Project name must be a safe single folder name.'));
        const source = this.path.resolve(sourcePath);
        const target = this.path.resolve(targetPath);
        const inside = this.path.relative(source, target);
        if (!inside || (!inside.startsWith('..') && !this.path.isAbsolute(inside))) {
            throw new Error(this._t('The copy cannot go inside the project it copies.'));
        }
        if (this.fs.existsSync(target)) throw new Error(this._t('Project target already exists and is not empty.'));
        const partial = `${target}.partial-${Date.now()}`;
        const fsp = this.fs.promises;
        // File by file, awaiting each, so the editor keeps drawing through a large project.
        const copy = async (from, to, rel) => {
            await fsp.mkdir(to, { recursive: true });
            for (const name of await fsp.readdir(from)) {
                const relPath = rel ? `${rel}/${name}` : name;
                if (relPath === '.rpgreactor.lock') continue;
                const fromPath = this.path.join(from, name);
                const toPath = this.path.join(to, name);
                const stat = await fsp.stat(fromPath);
                if (stat.isDirectory()) await copy(fromPath, toPath, relPath);
                else await fsp.copyFile(fromPath, toPath);
            }
        };
        try {
            await copy(source, partial, '');
            const projectFile = this.path.join(partial, 'project.rpgreactor');
            if (this.fs.existsSync(projectFile)) {
                const data = RRJson.parse(this.fs.readFileSync(projectFile));
                if (data && typeof data === 'object' && !Array.isArray(data)) {
                    data.name = projectName;
                    data.modified = new Date().toISOString();
                    this.writeJson(projectFile, data);
                }
            }
            if (this.fs.existsSync(target)) throw new Error(this._t('Project target already exists and is not empty.'));
            await fsp.rename(partial, target);
        } catch (error) {
            try { await fsp.rm(partial, { recursive: true, force: true }); } catch (cleanup) { /* left for the author */ }
            throw error;
        }
        return target;
    }

    async copyDirectory(source, target, exclude = null, relBase = '') {
        if (!this.fs || !this.path) return;

        // Create target directory
        if (!this.fs.existsSync(target)) {
            this.fs.mkdirSync(target, { recursive: true });
        }

        // Read source directory
        const files = this.fs.readdirSync(source);

        for (const file of files) {
            const relPath = relBase ? `${relBase}/${file}` : file;
            if (exclude && exclude(relPath)) continue;
            const sourcePath = this.path.join(source, file);
            const targetPath = this.path.join(target, file);
            const stat = this.fs.statSync(sourcePath);

            if (stat.isDirectory()) {
                // Recursively copy subdirectories
                await this.copyDirectory(sourcePath, targetPath, exclude, relPath);
            } else {
                // Copy file
                this.fs.copyFileSync(sourcePath, targetPath);
            }
        }
    }

    async copyRuntimeIntoProject(runtimePath, jsPath, preservePluginConfig = false) {
        if (!this.fs.existsSync(jsPath)) this.fs.mkdirSync(jsPath, { recursive: true });
        const entries = this.fs.readdirSync(runtimePath, { withFileTypes: true });
        // The revision in reactor_main.js is the completion marker. Copy it
        // last so an interrupted refresh is retried on the next project open.
        entries.sort((a, b) => Number(a.name === 'reactor_main.js') - Number(b.name === 'reactor_main.js'));
        for (const entry of entries) {
            if (preservePluginConfig && entry.name === 'reactor_plugins.js') continue;
            const sourcePath = this.path.join(runtimePath, entry.name);
            const targetPath = this.path.join(jsPath, entry.name);
            if (entry.isDirectory()) {
                await this.copyDirectory(sourcePath, targetPath);
            } else {
                this.fs.copyFileSync(sourcePath, targetPath);
            }
        }
    }

    writeZipArchive(zipPath, entries) {
        const zlib = require('zlib');
        const Buffer = require('buffer').Buffer;
        const now = new Date();
        const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)) & 0xffff;
        const dosDate = ((Math.max(0, now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;
        const localParts = [];
        const centralParts = [];
        let offset = 0;
        for (const entry of entries) {
            const name = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
            const data = entry.data;
            const deflated = zlib.deflateRawSync(data);
            const method = deflated.length < data.length ? 8 : 0;
            const compressed = method === 8 ? deflated : data;
            const crc = this.crc32(data);
            const local = Buffer.alloc(30);
            local.writeUInt32LE(0x04034b50, 0);
            local.writeUInt16LE(20, 4);
            local.writeUInt16LE(0x0800, 6); // UTF-8 file names
            local.writeUInt16LE(method, 8);
            local.writeUInt16LE(dosTime, 10);
            local.writeUInt16LE(dosDate, 12);
            local.writeUInt32LE(crc, 14);
            local.writeUInt32LE(compressed.length, 18);
            local.writeUInt32LE(data.length, 22);
            local.writeUInt16LE(name.length, 26);
            localParts.push(local, name, compressed);
            const central = Buffer.alloc(46);
            central.writeUInt32LE(0x02014b50, 0);
            central.writeUInt16LE(20, 4);
            central.writeUInt16LE(20, 6);
            central.writeUInt16LE(0x0800, 8);
            central.writeUInt16LE(method, 10);
            central.writeUInt16LE(dosTime, 12);
            central.writeUInt16LE(dosDate, 14);
            central.writeUInt32LE(crc, 16);
            central.writeUInt32LE(compressed.length, 20);
            central.writeUInt32LE(data.length, 24);
            central.writeUInt16LE(name.length, 28);
            central.writeUInt32LE(offset, 42);
            centralParts.push(central, name);
            offset += 30 + name.length + compressed.length;
        }
        const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
        const eocd = Buffer.alloc(22);
        eocd.writeUInt32LE(0x06054b50, 0);
        eocd.writeUInt16LE(entries.length, 8);
        eocd.writeUInt16LE(entries.length, 10);
        eocd.writeUInt32LE(centralSize, 12);
        eocd.writeUInt32LE(offset, 16);
        this.fs.writeFileSync(zipPath, Buffer.concat([...localParts, ...centralParts, eocd]));
    }

    collectRpgMakerRuntimeFiles(projectPath) {
        const jsPath = this.path.join(projectPath, 'js');
        const files = [];
        if (!this.fs.existsSync(jsPath)) return files;
        for (const entry of this.fs.readdirSync(jsPath, { withFileTypes: true })) {
            if (entry.isFile() && (entry.name === 'main.js' || /^(rmmz|rpg)_[\w.-]*\.js$/.test(entry.name))) {
                files.push(this.path.join('js', entry.name));
            }
        }
        // No corescript means nothing to quarantine: an already-converted
        // project's js/libs belongs to the Reactor runtime and stays put.
        if (!files.length) return files;
        const addLibs = (dir, rel) => {
            if (!this.fs.existsSync(dir)) return;
            for (const entry of this.fs.readdirSync(dir, { withFileTypes: true })) {
                const fullPath = this.path.join(dir, entry.name);
                const relPath = this.path.join(rel, entry.name);
                if (entry.isDirectory()) addLibs(fullPath, relPath);
                else files.push(relPath);
            }
        };
        addLibs(this.path.join(jsPath, 'libs'), this.path.join('js', 'libs'));
        return files;
    }

    removeEmptyDirs(dir) {
        if (!this.fs.existsSync(dir)) return;
        for (const entry of this.fs.readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) this.removeEmptyDirs(this.path.join(dir, entry.name));
        }
        if (!this.fs.readdirSync(dir).length) this.fs.rmdirSync(dir);
    }

    /**
     * Whether a project was made in RPG Maker MV: its Game.rpgproject marker, or, in a
     * deployed game that ships without one, MV's corescript (js/rpg_core.js; MZ's is
     * rmmz_core.js). The corescript wins over an MZ marker someone dropped in to open it.
     */
    isRpgMakerMvProject(projectPath) {
        const has = name => this.fs.existsSync(this.path.join(projectPath, name));
        if (has(this.path.join('js', 'rpg_core.js'))) return true;
        if (has(this.path.join('js', 'rmmz_core.js'))) return false;
        return has('Game.rpgproject') || has('game.rpgproject');
    }

    async installReactorRuntime(projectPath, projectName, options = {}) {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        if (!this.fs || !this.path) {
            return { ok: false, error: tt('File system not available.') };
        }
        const runtimePath = this.getRuntimePath();
        if (!runtimePath) {
            return { ok: false, error: tt('Runtime corescript directory not found. Expected runtime/ beside the editor.') };
        }

        try {
            const displayName = projectName || this.path.basename(projectPath);
            const packageResult = this.ensureProjectPackageMetadata(projectPath, displayName);
            if (!packageResult.ok) return packageResult;

            const jsPath = this.path.join(projectPath, 'js');
            const indexPath = this.path.join(projectPath, 'index.html');
            let indexUsesReactor = false;
            if (this.fs.existsSync(indexPath)) {
                indexUsesReactor = /js\/reactor_main\.js/.test(this.fs.readFileSync(indexPath, 'utf8'));
            }

            // Read before the corescript is archived: a deployed MV game has
            // no project marker, but its corescript says which engine it is.
            const isMvProject = this.isRpgMakerMvProject(projectPath);

            // Quarantine the RPG Maker corescript into a zip in the project
            // root so the two runtimes never share js/. Deploy staging
            // excludes the archive.
            const oldRuntimeFiles = this.collectRpgMakerRuntimeFiles(projectPath);
            let archivedTo = null;
            if (oldRuntimeFiles.length) {
                const archiveEntries = oldRuntimeFiles.map(relPath => ({
                    name: relPath.split(this.path.sep).join('/'),
                    data: this.fs.readFileSync(this.path.join(projectPath, relPath)),
                }));
                if (!indexUsesReactor && this.fs.existsSync(indexPath)) {
                    archiveEntries.push({ name: 'index.html', data: this.fs.readFileSync(indexPath) });
                }
                let zipName = 'rpgmaker-runtime-backup.zip';
                for (let counter = 2; this.fs.existsSync(this.path.join(projectPath, zipName)); counter++) {
                    zipName = `rpgmaker-runtime-backup-${counter}.zip`;
                }
                this.writeZipArchive(this.path.join(projectPath, zipName), archiveEntries);
                for (const relPath of oldRuntimeFiles) {
                    this.fs.rmSync(this.path.join(projectPath, relPath), { force: true });
                }
                this.removeEmptyDirs(this.path.join(jsPath, 'libs'));
                archivedTo = zipName;
            }

            await this.copyRuntimeIntoProject(runtimePath, jsPath, true);
            this.ensureDefaultWoodMaterial(projectPath);

            // Seed the Reactor plugin manifest from the project's RPG Maker
            // manifest so an imported plugin configuration keeps working.
            const reactorManifest = this.path.join(jsPath, 'reactor_plugins.js');
            const rpgMakerManifest = this.path.join(jsPath, 'plugins.js');
            if (!this.fs.existsSync(reactorManifest) || options.regenerateManifest) {
                if (this.fs.existsSync(rpgMakerManifest)) {
                    this.fs.copyFileSync(rpgMakerManifest, reactorManifest);
                } else if (!this.fs.existsSync(reactorManifest)) {
                    this.writeText(reactorManifest, 'var $plugins = [];\n');
                }
            }

            if (!indexUsesReactor) {
                this.writeText(indexPath, this.getStarterIndexHtml(displayName, { mvCompat: isMvProject }));
            }

            return { ok: true, archivedTo, package: packageResult };
        } catch (error) {
            console.error('Error installing Reactor runtime:', error);
            return { ok: false, error: error.message };
        }
    }

    /**
     * Whether a project still plays on RPG Maker's runtime: its js/ holds the MV or MZ
     * corescript and its index.html does not load the Reactor runtime. Opening one offers
     * the upgrade (ProjectController._offerRuntimeUpgrade).
     */
    needsReactorRuntime(projectPath) {
        if (!this.fs || !this.path || !projectPath) return false;
        if (typeof window !== 'undefined' && window.RPGReactorHost?.mode === 'web') return false;
        try {
            const indexPath = this.path.join(projectPath, 'index.html');
            if (this.fs.existsSync(indexPath) && /js\/reactor_main\.js/.test(this.fs.readFileSync(indexPath, 'utf8'))) return false;
            const js = this.path.join(projectPath, 'js');
            return ['rpg_core.js', 'rmmz_core.js'].some(name => this.fs.existsSync(this.path.join(js, name)));
        } catch (error) {
            return false;
        }
    }

    /** The project's files for a backup, relative with forward slashes, and their total size; the editor lock is left out. */
    async listProjectFiles(projectPath) {
        const fsp = this.fs.promises;
        const files = [];
        let bytes = 0;
        const walk = async (dir, rel) => {
            for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
                const relPath = rel ? `${rel}/${entry.name}` : entry.name;
                if (relPath === '.rpgreactor.lock') continue;
                const full = this.path.join(dir, entry.name);
                if (entry.isDirectory()) { await walk(full, relPath); continue; }
                if (!entry.isFile()) continue;
                const stat = await fsp.stat(full);
                files.push({ rel: relPath, full, size: stat.size, mtime: stat.mtime });
                bytes += stat.size;
            }
        };
        await walk(projectPath, '');
        return { files, bytes };
    }

    /** Where a backup of the project goes: beside its folder, named with today's date, never over something there. */
    backupTargetPath(projectPath, kind, date = new Date()) {
        const folder = this.path.resolve(projectPath);
        const parent = this.path.dirname(folder);
        const base = this.path.basename(folder);
        const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        const name = counter => {
            const suffix = counter > 1 ? ` ${counter}` : '';
            return kind === 'zip' ? `${base} backup ${day}${suffix}.zip` : `${base} (backup ${day}${suffix})`;
        };
        let counter = 1;
        while (this.fs.existsSync(this.path.join(parent, name(counter)))) counter++;
        return this.path.join(parent, name(counter));
    }

    /**
     * A backup of the whole project beside its folder, before the runtime upgrade: `kind` is
     * "zip" (one archive holding the project's folder) or "folder" (a copy of it). Written
     * under a temporary name and renamed when whole, so a failed or stopped backup leaves
     * nothing. options.onProgress({ done, total, bytesDone, bytes }) after each file;
     * options.shouldStop() true stops it. Resolves { ok, path, files, bytes } or { ok: false, error, stopped }.
     */
    async backupProject(projectPath, kind, options = {}) {
        const tt = text => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        if (!this.fs || !this.path) return { ok: false, error: tt('File system not available.') };
        const fsp = this.fs.promises;
        const target = this.backupTargetPath(projectPath, kind);
        const partial = `${target}.partial-${Date.now()}`;
        const stopped = new Error('stopped');
        try {
            const { files, bytes } = await this.listProjectFiles(projectPath);
            if (kind === 'zip' && (files.length > 0xfffe || bytes + files.length * 200 > 0xfffffffe)) {
                return { ok: false, error: tt('The project is too large for a zip file (over 4 GB or 65,535 files). Choose the folder copy instead.') };
            }
            if (typeof fsp.statfs === 'function') {
                const disk = await fsp.statfs(this.path.dirname(target));
                if (disk.bavail * disk.bsize < bytes + 64 * 1024 * 1024) {
                    return { ok: false, error: tt('There is not enough free space beside the project for a backup.') };
                }
            }
            const progress = { done: 0, total: files.length, bytesDone: 0, bytes };
            const step = file => {
                progress.done++;
                progress.bytesDone += file.size;
                if (typeof options.onProgress === 'function') options.onProgress({ ...progress });
            };
            const top = this.path.basename(this.path.resolve(projectPath));
            if (kind === 'zip') {
                await this.writeZipStream(partial, files.map(file => ({ ...file, name: `${top}/${file.rel}` })), { onFile: step, shouldStop: options.shouldStop, stopped });
            } else {
                for (const file of files) {
                    if (options.shouldStop?.()) throw stopped;
                    const to = this.path.join(partial, ...file.rel.split('/'));
                    await fsp.mkdir(this.path.dirname(to), { recursive: true });
                    await fsp.copyFile(file.full, to);
                    step(file);
                }
                if (!files.length) await fsp.mkdir(partial, { recursive: true });
            }
            if (this.fs.existsSync(target)) throw new Error(this._t('Project target already exists and is not empty.'));
            await fsp.rename(partial, target);
            return { ok: true, path: target, files: files.length, bytes };
        } catch (error) {
            try { await fsp.rm(partial, { recursive: true, force: true }); } catch (cleanup) { /* left for the author */ }
            if (error === stopped) return { ok: false, stopped: true };
            console.error('Project backup failed:', error);
            return { ok: false, error: error.message || String(error) };
        }
    }

    /**
     * A zip written file by file, each read, compressed off the main thread and appended, so a
     * project of a few gigabytes never sits in memory whole and the editor keeps drawing.
     * Pictures, sound, video and archives are already compressed and are stored as they are.
     * entries: [{ name, full, mtime }]; options.onFile(entry) after each.
     */
    async writeZipStream(zipPath, entries, options = {}) {
        const zlib = require('zlib');
        const { promisify } = require('util');
        const deflateRaw = promisify(zlib.deflateRaw);
        const Buffer = require('buffer').Buffer;
        const fsp = this.fs.promises;
        const STORED = /\.(png|jpe?g|webp|gif|ogg|m4a|mp3|opus|wav_|webm|mp4|ogv|zip|7z|rar|gz|woff2?|rpgmvp|rpgmvo|rpgmvm|png_|ogg_|m4a_|efkefc_)$/i;
        const handle = await fsp.open(zipPath, 'w');
        const central = [];
        let offset = 0;
        const write = async buffer => { await handle.write(buffer, 0, buffer.length); offset += buffer.length; };
        try {
            for (const entry of entries) {
                if (options.shouldStop?.()) throw options.stopped || new Error('stopped');
                const data = await fsp.readFile(entry.full);
                let method = 0, body = data;
                if (!STORED.test(entry.name) && data.length) {
                    const deflated = await deflateRaw(data);
                    if (deflated.length < data.length) { method = 8; body = deflated; }
                }
                const when = entry.mtime instanceof Date ? entry.mtime : new Date();
                const dosTime = ((when.getHours() << 11) | (when.getMinutes() << 5) | Math.floor(when.getSeconds() / 2)) & 0xffff;
                const dosDate = ((Math.max(0, when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()) & 0xffff;
                const name = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
                // Node's own checksum (22.2 and later); the byte-by-byte one takes seconds a file on video.
                const crc = typeof zlib.crc32 === 'function' ? zlib.crc32(data) >>> 0 : this.crc32(data);
                const local = Buffer.alloc(30);
                local.writeUInt32LE(0x04034b50, 0);
                local.writeUInt16LE(20, 4);
                local.writeUInt16LE(0x0800, 6); // UTF-8 file names
                local.writeUInt16LE(method, 8);
                local.writeUInt16LE(dosTime, 10);
                local.writeUInt16LE(dosDate, 12);
                local.writeUInt32LE(crc, 14);
                local.writeUInt32LE(body.length, 18);
                local.writeUInt32LE(data.length, 22);
                local.writeUInt16LE(name.length, 26);
                const header = Buffer.alloc(46);
                header.writeUInt32LE(0x02014b50, 0);
                header.writeUInt16LE(20, 4);
                header.writeUInt16LE(20, 6);
                header.writeUInt16LE(0x0800, 8);
                header.writeUInt16LE(method, 10);
                header.writeUInt16LE(dosTime, 12);
                header.writeUInt16LE(dosDate, 14);
                header.writeUInt32LE(crc, 16);
                header.writeUInt32LE(body.length, 20);
                header.writeUInt32LE(data.length, 24);
                header.writeUInt16LE(name.length, 28);
                header.writeUInt32LE(offset, 42);
                central.push(header, name);
                await write(Buffer.concat([local, name]));
                await write(body);
                if (offset > 0xfffffffe) throw new Error('The zip file grew past 4 GB.');
                if (typeof options.onFile === 'function') options.onFile(entry);
            }
            const centralStart = offset;
            const directory = Buffer.concat(central);
            await write(directory);
            const end = Buffer.alloc(22);
            end.writeUInt32LE(0x06054b50, 0);
            end.writeUInt16LE(entries.length, 8);
            end.writeUInt16LE(entries.length, 10);
            end.writeUInt32LE(directory.length, 12);
            end.writeUInt32LE(centralStart, 16);
            await write(end);
        } finally {
            await handle.close();
        }
    }

    getRuntimePath() {
        if (!this.fs || !this.path || typeof process === 'undefined') return null;

        const cwd = process.cwd();
        const candidates = [
            this.path.join(cwd, 'runtime'),
            this.path.join(cwd, '..', 'runtime')
        ];

        for (const candidate of candidates) {
            if (this.fs.existsSync(this.path.join(candidate, 'reactor_main.js'))) {
                return candidate;
            }
        }

        return null;
    }

    /**
     * A deployed MV game converted before its corescript was read for the engine was
     * marked as MZ (`$reactorMvCompat = false`), which turns off every MV game rule. The
     * conversion's backup still holds the corescript it replaced: MV's means MV.
     */
    repairMvCompatFlag(projectPath) {
        try {
            const indexPath = this.path.join(projectPath, 'index.html');
            const html = this.fs.readFileSync(indexPath, 'utf8');
            const flag = /window\.\$reactorMvCompat\s*=\s*false\s*;/;
            if (!flag.test(html)) return { ok: true, repaired: false };
            const backups = this.fs.readdirSync(projectPath).filter(name => /^rpgmaker-runtime-backup(-\d+)?\.zip$/.test(name));
            const mv = backups.some(name => this.fs.readFileSync(this.path.join(projectPath, name)).includes('js/rpg_core.js'));
            if (!mv) return { ok: true, repaired: false };
            this.writeText(indexPath, html.replace(flag, 'window.$reactorMvCompat = true;'));
            return { ok: true, repaired: true };
        } catch (error) {
            return { ok: false, error: error.message };
        }
    }

    /** -1, 0 or 1 for two dotted numbers ("0.99.6", "20261117.1"); null when either is not one. */
    compareDottedNumbers(a, b) {
        const parse = value => /^\d+(\.\d+)*$/.test(String(value || '')) ? String(value).split('.').map(Number) : null;
        const left = parse(a), right = parse(b);
        if (!left || !right) return null;
        for (let i = 0; i < Math.max(left.length, right.length); i++) {
            const difference = (left[i] || 0) - (right[i] || 0);
            if (difference) return Math.sign(difference);
        }
        return 0;
    }

    /**
     * Whether a project's runtime is newer than the editor's: a later version, or the same
     * version and a later revision. False when either side cannot be read as numbers.
     */
    isProjectRuntimeNewer(project, editor) {
        const version = this.compareDottedNumbers(project.version, editor.version);
        if (version !== 0) return version === 1;
        return this.compareDottedNumbers(project.revision, editor.revision) === 1;
    }

    /**
     * Brings the project's js/ to this editor's runtime when the two differ. A project whose
     * runtime is newer than the editor's keeps it unless `options.confirmDowngrade` answers
     * true: otherwise an older editor opening the project would put its older runtime in place.
     */
    async refreshReactorRuntime(projectPath, projectData, options = {}) {
        if (!this.fs || !this.path || !projectPath || !projectData) {
            return { ok: true, updated: false };
        }

        // The web bundle bakes the current runtime in at packaging time, and
        // the browser host serves only preloaded files to synchronous reads —
        // the version probes below would throw before any check ran, and an
        // uncaught throw here left the web editor stuck on its splash screen.
        if (typeof window !== 'undefined' && window.RPGReactorHost?.mode === 'web') {
            return { ok: true, updated: false };
        }

        const indexPath = this.path.join(projectPath, 'index.html');
        if (!this.fs.existsSync(indexPath) ||
            !/js\/reactor_main\.js/.test(this.fs.readFileSync(indexPath, 'utf8'))) {
            return { ok: true, updated: false };
        }
        const gpuArgs = this.ensureGpuChromiumArgs(projectPath);
        if (!gpuArgs.ok) console.warn('Could not add the GPU switches to package.json:', gpuArgs.error);
        const mvMode = this.repairMvCompatFlag(projectPath);
        if (!mvMode.ok) console.warn('Could not correct the MV compatibility flag in index.html:', mvMode.error);

        const runtimePath = this.getRuntimePath();
        if (!runtimePath) {
            const webHost = typeof window !== 'undefined' && window.RPGReactorHost?.mode === 'web';
            return webHost
                ? { ok: true, updated: false }
                : { ok: false, updated: false, error: this._t('The current Reactor runtime could not be found.') };
        }

        try {
            const engineVersion = this.getEngineVersion();
            const targetMain = this.path.join(projectPath, 'js', 'reactor_main.js');
            const targetSource = this.fs.existsSync(targetMain)
                ? this.fs.readFileSync(targetMain, 'utf8')
                : '';
            const sourceMain = this.fs.readFileSync(
                this.path.join(runtimePath, 'reactor_main.js'), 'utf8');
            const targetVersion = targetSource.match(/RPG Reactor runtime version:\s*([\d.]+)/)?.[1] || '';
            const sourceRevision = sourceMain.match(/RPG Reactor runtime revision:\s*([\w.-]+)/)?.[1] || '';
            const targetRevision = targetSource.match(/RPG Reactor runtime revision:\s*([\w.-]+)/)?.[1] || '';
            const currentRevision = !sourceRevision || targetRevision === sourceRevision;
            if (targetVersion === engineVersion && projectData.engineVersion === engineVersion
                    && currentRevision) {
                return { ok: true, updated: false };
            }

            const project = { version: targetVersion, revision: targetRevision };
            const editor = { version: engineVersion, revision: sourceRevision };
            if (this.isProjectRuntimeNewer(project, editor)
                    && !(typeof options.confirmDowngrade === 'function' && await options.confirmDowngrade({ project, editor }))) {
                return { ok: true, updated: false, keptNewer: true, project, editor };
            }

            await this.copyRuntimeIntoProject(runtimePath, this.path.join(projectPath, 'js'), true);
            // A project set up for TypeScript keeps its types in step with the runtime.
            try { if (typeof RRPluginTypes !== 'undefined') RRPluginTypes.refresh(this.fs, this.path, projectPath); }
            catch (error) { console.warn('Could not update js/types/reactor.d.ts:', error); }
            projectData.version = engineVersion;
            projectData.engine = 'RPG Reactor';
            projectData.engineVersion = engineVersion;
            projectData.modified = new Date().toISOString();
            const { path: ignoredPath, maps: ignoredMaps, ...metadata } = projectData;
            this._writeFileAtomic(
                this.fs,
                this.path.join(projectPath, 'project.rpgreactor'),
                JSON.stringify(metadata, null, 2),
                'utf8'
            );
            return { ok: true, updated: true, fromVersion: targetVersion || null, toVersion: engineVersion };
        } catch (error) {
            console.error('Error refreshing Reactor runtime:', error);
            return { ok: false, updated: false, error: error.message || String(error) };
        }
    }

    getTemplateProjectPath() {
        if (!this.fs || !this.path || typeof process === 'undefined') return null;

        const cwd = process.cwd();
        const candidates = [
            this.path.join(cwd, 'template', 'Demo'),
            this.path.join(cwd, '..', 'template', 'Demo')
        ];

        for (const candidate of candidates) {
            if (this.fs.existsSync(this.path.join(candidate, 'project.rpgreactor'))) {
                return candidate;
            }
        }

        return null;
    }

    updateCopiedTemplateProject(targetPath, projectName, engineVersion) {
        this.writeProjectMetadata(targetPath, projectName, engineVersion);
        if(typeof ReactorBattleData!=='undefined'){
            const file=this.path.join(targetPath,'data','ActionSequences.json'),records=this.fs.existsSync(file)?RRJson.parse(this.fs.readFileSync(file)):[null];
            if(ReactorBattleData.addStarters(records).length)this.writeJson(file,records);
        }

        // The Demo is set up to play on the demo server. A new project is the author's own, single player, and not on Steam.
        for (const file of ['ReactorOnline.json', 'ReactorSteam.json', 'ReactorCharacters.json']) {
            const settings = this.path.join(targetPath, 'data', file);
            if (this.fs.existsSync(settings)) this.fs.unlinkSync(settings);
        }

        const packagePath = this.path.join(targetPath, 'package.json');
        if (this.fs.existsSync(packagePath)) {
            const packageData = RRJson.parse(this.fs.readFileSync(packagePath));
            packageData.name = this.getProjectPackageName(projectName);
            packageData.version = engineVersion;
            packageData.window = packageData.window || {};
            packageData.window.title = projectName;
            this.applyGpuChromiumArgs(packageData);
            this.writeJson(packagePath, packageData);
        }

        const systemPath = this.path.join(targetPath, 'data', 'System.json');
        if (this.fs.existsSync(systemPath)) {
            const systemData = RRJson.parse(this.fs.readFileSync(systemPath));
            systemData.gameTitle = projectName;
            // A Game ID of its own, as RPG Maker MZ gives each new project: a web build keeps its saves, its save
            // list and its settings under it, and every project made from one template shared the template's,
            // so two such games played in one browser (itch.io serves them from one address) wrote over each
            // other's saves (audit, 2026-12-06).
            systemData.advanced = Object.assign({}, systemData.advanced, { gameId: ProjectManager.newGameId() });
            // A new project shows the speaker's face in messages, unless its template says otherwise.
            if (systemData.reactorSpeakerFace === undefined) systemData.reactorSpeakerFace = true;
            // And walks diagonally with two arrow keys held.
            if (systemData.reactorDiagonalMove === undefined) systemData.reactorDiagonalMove = true;
            this.writeJson(systemPath, systemData);
        }
    }

    /** A new project's Game ID: eight digits, as RPG Maker MZ makes them. */
    static newGameId() {
        return 10000000 + Math.floor(Math.random() * 90000000);
    }

    writeProjectMetadata(targetPath, projectName, engineVersion) {
        const now = new Date().toISOString();
        const projectData = {
            name: projectName,
            version: engineVersion,
            engine: 'RPG Reactor',
            engineVersion: engineVersion,
            created: now,
            modified: now
        };

        this.writeJson(this.path.join(targetPath, 'project.rpgreactor'), projectData);
    }

    async createStarterProject(targetPath, projectName, engineVersion, runtimePath) {
        const jsPath = this.path.join(targetPath, 'js');
        const dataPath = this.path.join(targetPath, 'data');

        await this.copyDirectory(runtimePath, jsPath);
        this.writeText(this.path.join(jsPath, 'reactor_plugins.js'), 'var $plugins = [];\n');

        this.ensureDirectories(targetPath, [
            'audio/bgm', 'audio/bgs', 'audio/me', 'audio/se',
            'effects', 'fonts', 'icon', 'img/animations', 'img/battlebacks1',
            'img/battlebacks2', 'img/characters', 'img/enemies', 'img/faces',
            'img/parallaxes', 'img/pictures', 'img/sv_actors', 'img/sv_enemies',
            'img/system', 'img/tilesets', 'img/titles1', 'img/titles2', 'js/plugins'
        ]);

        this.writeText(this.path.join(targetPath, 'index.html'), this.getStarterIndexHtml(projectName));
        this.writeJson(this.path.join(targetPath, 'package.json'), this.getStarterPackage(projectName, engineVersion));
        this.writeText(this.path.join(targetPath, 'game.rmmzproject'), 'RPGMZ 1.0.0');

        if (!this.fs.existsSync(dataPath)) {
            this.fs.mkdirSync(dataPath, { recursive: true });
        }

        const dataFiles = this.getStarterData(projectName);
        for (const [fileName, data] of Object.entries(dataFiles)) {
            const filePath = this.path.join(dataPath, fileName);
            if (/^Map\d+\.json$/.test(fileName) && typeof RRMapJson !== 'undefined') {
                this.writeText(filePath, RRMapJson.stringify(data));
            } else {
                this.writeJson(filePath, data);
            }
        }

        this.writeStarterWindowSkin(this.path.join(targetPath, 'img', 'system', 'Window.png'));
        this.writeSolidPng(this.path.join(targetPath, 'img', 'system', 'IconSet.png'), 512, 512, [0, 0, 0, 0]);
        this.writeStarterSystemImages(this.path.join(targetPath, 'img', 'system'));
        this.copyEditorIcon(targetPath);
        this.ensureDefaultWoodMaterial(targetPath);
    }

    /** Door and window trim can ask for Wood even when no piece names it. */
    ensureDefaultWoodMaterial(projectPath) {
        const template = this.getTemplateProjectPath();
        if (!template) return;
        const source = this.path.join(template, 'img', 'materials', 'Wood.png');
        if (!this.fs.existsSync(source)) return;
        const folder = this.path.join(projectPath, 'img', 'materials');
        const target = this.path.join(folder, 'Wood.png');
        if (this.fs.existsSync(target) || this.fs.existsSync(target + '_')) return;
        this.fs.mkdirSync(folder, { recursive: true });
        try {
            this.fs.copyFileSync(source, target, this.fs.constants.COPYFILE_EXCL);
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
        }
    }

    ensureDirectories(rootPath, directories) {
        for (const directory of directories) {
            const fullPath = this.path.join(rootPath, directory);
            if (!this.fs.existsSync(fullPath)) {
                this.fs.mkdirSync(fullPath, { recursive: true });
            }
        }
    }

    writeText(filePath, contents) {
        this.fs.writeFileSync(filePath, contents, 'utf8');
    }

    writeJson(filePath, data) {
        this.writeText(filePath, (typeof RRJson !== 'undefined' && RRJson.stringify ? RRJson.stringify(data) : JSON.stringify(data, null, 2)));
    }

    crc32(buffer) {
        let crc = 0xffffffff;
        for (const byte of buffer) {
            crc ^= byte;
            for (let bit = 0; bit < 8; bit++) {
                crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
            }
        }
        return (crc ^ 0xffffffff) >>> 0;
    }

    /**
     * The img/system pictures every map, menu and battle loads besides the window skin and the icons.
     * A project without one of them stops at "Failed to load" the first time a scene asks for it, so
     * a blank project gets plain ones of the sizes the engine cuts them by: a clear balloon, state,
     * weapon and button sheet, soft shadows, block digits for damage, a dark Game Over.
     */
    writeStarterSystemImages(systemPath) {
        const file = name => this.path.join(systemPath, name);
        const clear = [0, 0, 0, 0];
        this.writeSolidPng(file('Balloon.png'), 384, 720, clear);
        this.writeSolidPng(file('ButtonSet.png'), 528, 96, clear);
        this.writeSolidPng(file('States.png'), 768, 960, clear);
        for (const name of ['Weapons1.png', 'Weapons2.png', 'Weapons3.png']) this.writeSolidPng(file(name), 576, 384, clear);
        this.writeSolidPng(file('GameOver.png'), 816, 624, [12, 12, 16, 255]);
        const shadow = (width, height) => this.writePng(file(width === 48 ? 'Shadow1.png' : 'Shadow2.png'), width, height, (x, y) => {
            const dx = (x + 0.5 - width / 2) / (width * 0.42), dy = (y + 0.5 - height * 0.72) / (height * 0.2);
            const d = dx * dx + dy * dy;
            return d >= 1 ? clear : [0, 0, 0, Math.round(120 * (1 - d))];
        });
        shadow(48, 48);
        shadow(160, 48);
        // Damage: ten digits across, five rows (HP damage, HP recovery, MP damage, MP recovery, Miss).
        const glyphs = {
            0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
            5: '111100111001111', 6: '111100111101111', 7: '111001001001001', 8: '111101111101111', 9: '111101111001111',
            M: '101111111101101', I: '111010010010111', S: '111100111001111'
        };
        const colours = [[255, 255, 255], [128, 255, 128], [255, 200, 128], [128, 200, 255], [255, 255, 255]];
        const lit = (x, y) => {
            const row = Math.floor(y / 40), cell = Math.floor(x / 32);
            const glyph = row < 4 ? glyphs[cell] : glyphs['MISS'[cell]];
            const gx = Math.floor((x - cell * 32 - 7) / 6), gy = Math.floor((y - row * 40 - 5) / 6);
            return !!glyph && gx >= 0 && gx < 3 && gy >= 0 && gy < 5 && x - cell * 32 >= 7 && y - row * 40 >= 5 && glyph[gy * 3 + gx] === '1';
        };
        this.writePng(file('Damage.png'), 320, 200, (x, y) => {
            if (lit(x, y)) return colours[Math.floor(y / 40)].concat(255);
            // A dark rim one pixel round each block keeps the digits readable over any map.
            for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (x + ox >= 0 && x + ox < 320 && y + oy >= 0 && y + oy < 200 && lit(x + ox, y + oy)) return [0, 0, 0, 200];
            return clear;
        });
    }

    /** The words menus and battles show: Options rows, save slots, battle messages. */
    static STARTER_MESSAGES = Object.freeze({
        alwaysDash: 'Always Dash', commandRemember: 'Command Remember', touchUI: 'Touch UI', bgmVolume: 'BGM Volume',
        bgsVolume: 'BGS Volume', meVolume: 'ME Volume', seVolume: 'SE Volume', possession: 'Possession',
        expTotal: 'Current %1', expNext: 'To Next %1', saveMessage: 'Which file would you like to save to?',
        loadMessage: 'Which file would you like to load?', file: 'File', autosave: 'Autosave',
        partyName: '%1’s Party', emerge: '%1 emerged!', preemptive: '%1 got the upper hand!',
        surprise: '%1 was surprised!', escapeStart: '%1 has started to escape!',
        escapeFailure: 'However, it was unable to escape!', victory: '%1 was victorious!', defeat: '%1 was defeated.',
        obtainExp: '%1 %2 received!', obtainGold: '%1\\G found!', obtainItem: '%1 found!',
        levelUp: '%1 is now %2 %3!', obtainSkill: '%1 learned!', useItem: '%1 uses %2!',
        criticalToEnemy: 'An excellent hit!!', criticalToActor: 'A painful blow!!', actorDamage: '%1 took %2 damage!',
        actorRecovery: '%1 recovered %2 %3!', actorGain: '%1 gained %2 %3!', actorLoss: '%1 lost %2 %3!',
        actorDrain: '%1 was drained of %2 %3!', actorNoDamage: '%1 took no damage!',
        actorNoHit: 'Miss! %1 took no damage!', enemyDamage: '%1 took %2 damage!',
        enemyRecovery: '%1 recovered %2 %3!', enemyGain: '%1 gained %2 %3!', enemyLoss: '%1 lost %2 %3!',
        enemyDrain: '%1 was drained of %2 %3!', enemyNoDamage: '%1 took no damage!',
        enemyNoHit: 'Miss! %1 took no damage!', evasion: '%1 evaded the attack!',
        magicEvasion: '%1 nullified the magic!', magicReflection: '%1 reflected the magic!',
        counterAttack: '%1 made a counterattack!', substitute: '%1 protected %2!', buffAdd: '%1’s %2 went up!',
        debuffAdd: '%1’s %2 went down!', buffRemove: '%1’s %2 returned to normal!',
        actionFailure: 'There was no effect on %1!'
    });

    /** Text colors 0-31 of a window skin, read by the engine from 12 px cells at (96, 144). */
    static STARTER_TEXT_COLORS = Object.freeze([
        '#ffffff', '#20a0d6', '#ff784c', '#66cc40', '#99ccff', '#ccc0ff', '#ffffa0', '#808080',
        '#c0c0c0', '#2080cc', '#ff3810', '#00a010', '#3e9ade', '#a098ff', '#ffcc20', '#000000',
        '#84aaff', '#ffff40', '#ff2020', '#202040', '#e08040', '#f0c040', '#4080c0', '#40c0f0',
        '#80ff80', '#c08080', '#8080ff', '#ff80ff', '#00a040', '#00e060', '#a060e0', '#c080ff'
    ]);

    /**
     * A plain 192 x 192 window skin laid out as the engine cuts it: background (0, 0), clear
     * pattern (0, 96), frame with scroll arrows (96, 0), cursor (96, 96), pause sign (144, 96)
     * and the text colors (96, 144). Menus drawn with it are readable and show their cursor.
     */
    writeStarterWindowSkin(filePath) {
        const clear = [0, 0, 0, 0];
        const colors = ProjectManager.STARTER_TEXT_COLORS.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)));
        const line = [210, 214, 230, 255];
        // A triangle 16 px wide and 8 px tall in a w x h cell, pointing down or up.
        const triangle = (lx, ly, w, h, down) => {
            const row = down ? ly - (h - 8) / 2 : (h + 8) / 2 - 1 - ly;
            const half = 8 - row;
            return row >= 0 && row < 8 && Math.abs(lx + 0.5 - w / 2) <= half;
        };
        this.writePng(filePath, 192, 192, (x, y) => {
            if (x < 96) {
                if (y >= 96) return clear;
                const t = y / 95;
                return [Math.round(36 - 14 * t), Math.round(42 - 16 * t), Math.round(64 - 24 * t), 255];
            }
            const lx = x - 96;
            if (y < 96) {
                if (lx < 2 || lx >= 94 || y < 2 || y >= 94) return line;
                if (lx >= 36 && lx < 60 && y >= 24 && y < 36) return triangle(lx - 36, y - 24, 24, 12, false) ? line : clear;
                if (lx >= 36 && lx < 60 && y >= 60 && y < 72) return triangle(lx - 36, y - 60, 24, 12, true) ? line : clear;
                return clear;
            }
            if (y < 144) {
                if (lx < 48) {
                    const cx = lx, cy = y - 96;
                    return cx < 2 || cx >= 46 || cy < 2 || cy >= 46 ? [220, 226, 255, 200] : [200, 210, 255, 64];
                }
                return triangle((x - 144) % 24, (y - 96) % 24, 24, 24, true) ? line : clear;
            }
            return colors[Math.floor((y - 144) / 12) * 8 + Math.floor(lx / 12)].concat(255);
        });
    }

    writeSolidPng(filePath, width, height, rgba) {
        this.writePng(filePath, width, height, () => rgba);
    }

    /**
     * A blank project made by 0.99.0 has a window skin of one flat dark colour (32, 32, 40), text
     * colours included: its messages draw dark on dark in the game, and its Show Text lines in the
     * event list show only when selected (itch.io, 2026-12-09). Such a file is replaced with the
     * starter skin; any other Window.png, the author's own, is left as it is.
     */
    repairStarterWindowSkin(projectPath) {
        if (typeof window !== 'undefined' && window.RPGReactorHost?.mode === 'web') return { ok: true, repaired: false };
        try {
            const file = this.path.join(projectPath, 'img', 'system', 'Window.png');
            if (!this.fs.existsSync(file) || this.fs.statSync(file).size > 4096) return { ok: true, repaired: false };
            const bytes = this.fs.readFileSync(file);
            if (!ProjectManager.isFlatPng(bytes, 192, 192, [32, 32, 40, 255])) return { ok: true, repaired: false };
            this.writeStarterWindowSkin(file);
            return { ok: true, repaired: true };
        } catch (error) {
            return { ok: false, repaired: false, error: error.message || String(error) };
        }
    }

    /** Whether `bytes` is a width x height 8-bit RGBA PNG, not interlaced, every pixel `rgba`. */
    static isFlatPng(bytes, width, height, rgba) {
        if (!bytes || bytes.length < 33 || bytes.readUInt32BE(0) !== 0x89504e47) return false;
        if (bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(16) !== width || bytes.readUInt32BE(20) !== height
            || bytes[24] !== 8 || bytes[25] !== 6 || bytes[28] !== 0) return false;
        const parts = [];
        for (let at = 8; at + 8 <= bytes.length;) {
            const length = bytes.readUInt32BE(at), type = bytes.toString('ascii', at + 4, at + 8);
            if (type === 'IDAT') parts.push(bytes.subarray(at + 8, at + 8 + length));
            if (type === 'IEND') break;
            at += 12 + length;
        }
        let pixels;
        try { pixels = require('zlib').inflateSync(require('buffer').Buffer.concat(parts)); } catch (error) { return false; }
        const rowSize = width * 4 + 1;
        if (pixels.length !== rowSize * height) return false;
        for (let y = 0; y < height; y++) {
            // Filter 0 only: what writePng writes. With a filter the bytes are not the pixels.
            if (pixels[y * rowSize] !== 0) return false;
            for (let x = 0; x < width; x++) {
                const at = y * rowSize + 1 + x * 4;
                if (pixels[at] !== rgba[0] || pixels[at + 1] !== rgba[1] || pixels[at + 2] !== rgba[2] || pixels[at + 3] !== rgba[3]) return false;
            }
        }
        return true;
    }

    /** A PNG whose pixel at (x, y) is what `pixel` answers: [red, green, blue, alpha]. */
    writePng(filePath, width, height, pixel) {
        const zlib = require('zlib');
        const Buffer = require('buffer').Buffer;
        const rowSize = width * 4 + 1;
        const pixels = Buffer.alloc(rowSize * height);
        for (let y = 0; y < height; y++) {
            const row = y * rowSize;
            pixels[row] = 0;
            for (let x = 0; x < width; x++) {
                const offset = row + 1 + x * 4;
                const rgba = pixel(x, y);
                pixels[offset] = rgba[0];
                pixels[offset + 1] = rgba[1];
                pixels[offset + 2] = rgba[2];
                pixels[offset + 3] = rgba[3];
            }
        }

        const crc32 = (buffer) => this.crc32(buffer);
        const chunk = (type, data) => {
            const name = Buffer.from(type, 'ascii');
            const length = Buffer.alloc(4);
            length.writeUInt32BE(data.length);
            const checksum = Buffer.alloc(4);
            checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
            return Buffer.concat([length, name, data, checksum]);
        };

        const header = Buffer.alloc(13);
        header.writeUInt32BE(width, 0);
        header.writeUInt32BE(height, 4);
        header[8] = 8;
        header[9] = 6;
        this.fs.writeFileSync(filePath, Buffer.concat([
            Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
            chunk('IHDR', header),
            chunk('IDAT', zlib.deflateSync(pixels)),
            chunk('IEND', Buffer.alloc(0))
        ]));
    }

    getStarterIndexHtml(projectName, options = {}) {
        // The MV compatibility layer reads this flag at boot; deployed games
        // exclude the RPG Maker project markers, so the mode must ship here.
        const mvCompatLine = typeof options.mvCompat === 'boolean'
            ? `\n        <script>window.$reactorMvCompat = ${options.mvCompat};</script>`
            : '';
        return `<!DOCTYPE html>
<html>
    <head>
        <meta charset="UTF-8">
        <meta name="apple-mobile-web-app-capable" content="yes">
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
        <meta name="viewport" content="user-scalable=no">
        <link rel="icon" href="icon/icon.png" type="image/png">
        <link rel="apple-touch-icon" href="icon/icon.png">
        <title>${this.escapeHtml(projectName)}</title>
    </head>
    <body style="background-color: black">${mvCompatLine}
        <script type="text/javascript" src="js/reactor_main.js"></script>
    </body>
</html>
`;
    }

    getStarterPackage(projectName, engineVersion) {
        return {
            name: this.getProjectPackageName(projectName),
            version: engineVersion,
            main: 'index.html',
            'chromium-args': ['--force-color-profile=srgb', '--window-size=1280,720', ...ProjectManager.GPU_CHROMIUM_ARGS].join(' '),
            window: {
                title: projectName,
                width: 1280,
                height: 720,
                min_width: 1,
                min_height: 1,
                position: 'center',
                resizable: true,
                frame: true,
                show: true,
                icon: 'icon/icon.png'
            }
        };
    }

    getStarterData(projectName) {
        const mapWidth = 17;
        const mapHeight = 13;
        const blankMapData = new Array(mapWidth * mapHeight * 6).fill(0);
        const emptyAudio = { name: '', pan: 0, pitch: 100, volume: 90 };
        const sequences=[null];if(typeof ReactorBattleData!=='undefined')ReactorBattleData.addStarters(sequences);

        return {
            'Actors.json': [null, this.getStarterActor()],
            'Animations.json': [null],
            'Armors.json': [null],
            'Classes.json': [null, this.getStarterClass()],
            'CommonEvents.json': [null],
            'Enemies.json': [null],
            'Items.json': [null],
            'Skills.json': [null],
            'States.json': [null],
            'Tilesets.json': [null, this.getStarterTileset()],
            'Troops.json': [null],
            'UserInterfaces.json': [null],
            'ReactorQuests.json': [null],
            'ActionSequences.json': sequences,
            'Weapons.json': [null],
            'MapInfos.json': [null, {
                id: 1,
                expanded: true,
                name: 'Map001',
                order: 1,
                parentId: 0,
                scrollX: 0,
                scrollY: 0
            }],
            'Map001.json': {
                autoplayBgm: false,
                autoplayBgs: false,
                battleback1Name: '',
                battleback2Name: '',
                bgm: { ...emptyAudio },
                bgs: { ...emptyAudio },
                disableDashing: false,
                displayName: '',
                encounterList: [],
                encounterStep: 30,
                height: mapHeight,
                note: '',
                parallaxLoopX: false,
                parallaxLoopY: false,
                parallaxName: '',
                parallaxShow: true,
                parallaxSx: 0,
                parallaxSy: 0,
                scrollType: 0,
                specifyBattleback: false,
                tilesetId: 1,
                width: mapWidth,
                data: blankMapData,
                events: [null]
            },
            'MapTest.json': {
                troopId: 1,
                canEscape: true,
                canLose: false,
                actor1Id: 1,
                actor1Level: 1,
                actor2Id: 0,
                actor2Level: 1,
                actor3Id: 0,
                actor3Level: 1,
                actor4Id: 0,
                actor4Level: 1
            },
            'System.json': this.getStarterSystem(projectName)
        };
    }

    /** The one party member a blank project starts with. */
    getStarterActor() {
        return {
            id: 1, name: 'Hero', nickname: '', classId: 1, initialLevel: 1, maxLevel: 99, profile: '',
            characterName: '', characterIndex: 0, faceName: '', faceIndex: 0, battlerName: '',
            equips: [0, 0, 0, 0, 0], traits: [], note: ''
        };
    }

    /**
     * The starter actor's class: a value for every level 0-99 of each of the eight parameters, and the
     * hit, evasion and critical rates without which every attack misses.
     */
    getStarterClass() {
        const curve = (base, perLevel, max) => Array.from({ length: 100 }, (_, level) =>
            Math.min(max, base + perLevel * Math.max(1, level)));
        return {
            id: 1, name: 'Hero', expParams: [30, 20, 30, 30],
            params: [curve(400, 50, 9999), curve(80, 10, 9999), curve(16, 4, 999), curve(16, 4, 999),
                curve(16, 4, 999), curve(16, 4, 999), curve(30, 2, 999), curve(30, 2, 999)],
            learnings: [],
            traits: [
                { code: 22, dataId: 0, value: 0.95 }, { code: 22, dataId: 1, value: 0.05 },
                { code: 22, dataId: 2, value: 0.04 }, { code: 31, dataId: 1, value: 0 },
                { code: 51, dataId: 1, value: 0 }, { code: 52, dataId: 1, value: 0 }
            ],
            note: ''
        };
    }

    getStarterTileset() {
        // Every tile starts with RPG Maker's flag for its sheet (utils/TilesetSheets.js). Tile 0
        // (nothing drawn) is a star (0x10): an empty upper layer never decides passage, so the tile
        // below it does.
        const flags = typeof RRTilesetSheets !== 'undefined' ? RRTilesetSheets.defaultFlags()
            : Object.assign(new Array(8192).fill(0), { 0: 0x10 });
        return {
            id: 1,
            mode: 1,
            name: 'Default',
            note: '',
            tilesetNames: ['', '', '', '', '', '', '', '', ''],
            flags
        };
    }

    getStarterSystem(projectName) {
        const emptyAudio = { name: '', pan: 0, pitch: 100, volume: 90 };
        return {
            gameTitle: projectName,
            versionId: 1,
            locale: 'en_US',
            editMapId: 1,
            startMapId: 1,
            startX: 8,
            startY: 6,
            boat: { bgm: { ...emptyAudio }, characterIndex: 0, characterName: '', startMapId: 0, startX: 0, startY: 0 },
            ship: { bgm: { ...emptyAudio }, characterIndex: 0, characterName: '', startMapId: 0, startX: 0, startY: 0 },
            airship: { bgm: { ...emptyAudio }, characterIndex: 0, characterName: '', startMapId: 0, startX: 0, startY: 0 },
            title1Name: '',
            title2Name: '',
            titleBgm: { ...emptyAudio },
            battleBgm: { ...emptyAudio },
            victoryMe: { ...emptyAudio },
            defeatMe: { ...emptyAudio },
            gameoverMe: { ...emptyAudio },
            battleSystem: 1,
            tileSize: 48,
            windowTone: [0, 0, 0, 0],
            menuCommands: [true, true, true, true, true, true],
            itemCategories: [true, true, true, true],
            magicSkills: [1],
            hasEncryptedImages: false,
            hasEncryptedAudio: false,
            encryptionKey: '',
            optDisplayTp: true,
            optDrawTitle: true,
            optExtraExp: false,
            optFloorDeath: false,
            optFollowers: true,
            optKeyItemsNumber: true,
            optSideView: true,
            optSlipDeath: false,
            optTransparent: false,
            // A Show Text with no face picture shows its speaker's face (runtime/reactor_speaker_face.js).
            reactorSpeakerFace: true,
            // Two arrow keys held together walk diagonally (Game_Player.getInputDirection).
            reactorDiagonalMove: true,
            partyMembers: [1],
            currencyUnit: 'G',
            elements: ['', 'Physical'],
            equipTypes: ['', 'Weapon', 'Shield', 'Head', 'Body', 'Accessory'],
            skillTypes: ['', 'Magic', 'Special'],
            weaponTypes: ['', 'Sword'],
            attackMotions: new Array(13).fill(null).map((_, index) => ({
                type: index === 1 ? 1 : 0,
                weaponImageId: index === 1 ? 1 : 0
            })),
            armorTypes: ['', 'General Armor'],
            switches: ['', 'Switch 1'],
            variables: ['', 'Variable 1'],
            terms: {
                basic: ['Level', 'Lv', 'HP', 'HP', 'MP', 'MP', 'TP', 'TP', 'Experience', 'EXP'],
                commands: ['Fight', 'Escape', 'Attack', 'Guard', 'Item', 'Skill', 'Equip', 'Status', 'Formation', 'Save', 'Game End', 'Options', 'Weapon', 'Armor', 'Key Item', 'Equip', 'Optimize', 'Clear', 'New Game', 'Continue', null, 'To Title', 'Cancel', null, 'Buy', 'Sell'],
                params: ['Max HP', 'Max MP', 'Attack', 'Defense', 'M.Attack', 'M.Defense', 'Agility', 'Luck', 'Hit Rate', 'Evasion Rate'],
                messages: { ...ProjectManager.STARTER_MESSAGES }
            },
            // 24, not 26, on purpose: MP Recovery (24) and TP Recovery (25)
            // fall back to Recovery while they are absent, and seeding them
            // blank would mean silence instead -- a new project would then
            // differ from every existing one.
            sounds: new Array(24).fill(null).map(() => ({ ...emptyAudio })),
            testBattlers: [{ actorId: 1, level: 1, equips: [0, 0, 0, 0, 0] }],
            testTroopId: 1,
            battleback1Name: '',
            battleback2Name: '',
            titleCommandWindow: { background: 0, offsetX: 0, offsetY: 0 },
            advanced: {
                fallbackFonts: 'Verdana, sans-serif',
                fontSize: 26,
                gameId: ProjectManager.newGameId(),
                mainFontFilename: '',
                numberFontFilename: '',
                screenHeight: 624,
                screenScale: 1,
                screenWidth: 816,
                uiAreaHeight: 624,
                uiAreaWidth: 816,
                windowOpacity: 192,
                animationFps: 30
            }
        };
    }

    copyEditorIcon(targetPath) {
        const cwd = process.cwd();
        const iconCandidates = [
            this.path.join(cwd, 'images', 'icon.png'),
            this.path.join(cwd, 'editor', 'images', 'icon.png')
        ];

        for (const iconPath of iconCandidates) {
            if (this.fs.existsSync(iconPath)) {
                this.fs.copyFileSync(iconPath, this.path.join(targetPath, 'icon', 'icon.png'));
                return;
            }
        }
    }

    slugify(value) {
        const slug = String(value || 'rpg-reactor-game')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        return slug || 'rpg-reactor-game';
    }

    getProjectPackageName(projectName) {
        const name = this.slugify(projectName);
        return name === 'rmmz-game' ? 'rpg-reactor-game' : name;
    }

    /**
     * Put the GPU switches and the no-vsync switches in a game manifest's chromium-args, after the project's own
     * arguments; `"reactorHighPerformanceGpu": false` takes the GPU ones out instead, `"reactorVsync": false` puts the
     * no-vsync ones. `backend` (the project's Graphics Backend: one of GRAPHICS_BACKENDS, or "auto") puts the
     * project's own backend in as `--use-angle=<name>` and marks it `reactorAngle`; "auto" takes out one the
     * editor put there, and leaves a `--use-angle` someone wrote by hand (no such mark) and `"reactorAngle":
     * "default"` alone; undefined changes nothing of it. Returns true when the manifest changed.
     */
    applyGpuChromiumArgs(packageData, backend) {
        if (!packageData || typeof packageData !== 'object') return false;
        const current = typeof packageData['chromium-args'] === 'string' ? packageData['chromium-args'] : '';
        const args = current.split(/\s+/).filter(Boolean);
        const wanted = ProjectManager.GPU_CHROMIUM_ARGS, uncapped = ProjectManager.UNCAPPED_CHROMIUM_ARGS;
        let next = packageData.reactorHighPerformanceGpu === false
            ? args.filter(arg => !wanted.includes(arg))
            : args.concat(wanted.filter(arg => !args.includes(arg)));
        next = packageData.reactorVsync === false
            ? next.concat(uncapped.filter(arg => !next.includes(arg)))
            : next.filter(arg => !uncapped.includes(arg));
        let marked = false;
        const fixed = ProjectManager.GRAPHICS_BACKENDS, isAngle = arg => /^--use-angle=/.test(arg);
        // Vulkan cannot take a frame from the hardware video decoder (every upload fails and a 3D map's video screens
        // stay dark: the RTX 5070 on Linux, 2026-11-15), so a project on Vulkan decodes its videos in software, which
        // plays. The switch comes and goes with the editor's own Vulkan mark.
        // Its shaders build on the driver's threads (PARALLEL_SHADERS_ARG), unless the project names ANGLE features itself.
        // And its window is presented without DirectComposition (WINDOW_PRESENT_ARG), or nothing shows under Windows.
        // And its draw state is built whole, not from pipeline libraries (PIPELINE_LIBRARY_ARG), or what is blended shows its triangles;
        // the same switch keeps the swapchain's maintenance extension off, or a resize crashes the graphics process (NVIDIA).
        const software = ProjectManager.SOFTWARE_VIDEO_ARG, parallel = ProjectManager.PARALLEL_SHADERS_ARG, present = ProjectManager.WINDOW_PRESENT_ARG, whole = ProjectManager.PIPELINE_LIBRARY_ARG;
        const older = ProjectManager.OLDER_PIPELINE_LIBRARY_ARGS;
        if (backend === 'vulkan') {
            if (!next.includes(software)) next = next.concat([software]);
            if (!next.some(arg => /^--enable-angle-features=/.test(arg))) next = next.concat([parallel]);
            if (!next.includes(present)) next = next.concat([present]);
            next = next.map(arg => older.includes(arg) ? whole : arg);
            if (!next.some(arg => /^--disable-angle-features=/.test(arg))) next = next.concat([whole]);
        } else if ((fixed.includes(backend) || backend === 'auto') && packageData.reactorAngle === 'vulkan') next = next.filter(arg => arg !== software && arg !== parallel && arg !== present && arg !== whole && !older.includes(arg));
        if (fixed.includes(backend)) {
            const wantedAngle = '--use-angle=' + backend, angles = next.filter(isAngle);
            if (!(angles.length === 1 && angles[0] === wantedAngle)) next = next.filter(arg => !isAngle(arg)).concat([wantedAngle]);
            if (packageData.reactorAngle !== backend) { packageData.reactorAngle = backend; marked = true; }
        } else if (backend === 'auto' && fixed.includes(packageData.reactorAngle)) {
            next = next.filter(arg => !isAngle(arg));
            delete packageData.reactorAngle;
            marked = true;
        }
        const same = next.length === args.length && next.every((arg, i) => arg === args[i]);
        if (same && !marked) return false;
        if (!same) packageData['chromium-args'] = next.join(' ');
        return true;
    }

    /** The project's V-Sync choice (System.json `advanced.vsync`): true or false; undefined where none was made or it cannot be read. */
    projectVsync(projectPath) {
        try {
            if (!this.fs || !this.path || !projectPath) return undefined;
            const file = this.path.join(projectPath, 'data', 'System.json');
            if (!this.fs.existsSync(file)) return undefined;
            const system = RRJson.parse(this.fs.readFileSync(file, 'utf8'));
            const value = system && system.advanced ? system.advanced.vsync : undefined;
            return value === true || value === false ? value : undefined;
        } catch (error) { return undefined; }
    }

    /** The GPU switches in an existing project's package.json; its other text is kept as written. */
    ensureGpuChromiumArgs(projectPath) {
        if (!this.fs || !this.path || !projectPath) return { ok: true, updated: false };
        const packagePath = this.path.join(projectPath, 'package.json');
        try {
            if (!this.fs.existsSync(packagePath)) return { ok: true, updated: false };
            const text = this.fs.readFileSync(packagePath, 'utf8');
            const packageData = RRJson.parse(text);
            if (!packageData || typeof packageData !== 'object' || Array.isArray(packageData)) {
                return { ok: true, updated: false };
            }
            const before = packageData['chromium-args'], markBefore = packageData.reactorAngle, vsyncBefore = packageData.reactorVsync, rendererBefore = packageData.reactorRenderer3d;
            // The project's V-Sync (Database > System 2) is the manifest's reactorVsync; on unless it says false; a project that never chose keeps what its manifest says.
            const vsync = this.projectVsync(projectPath);
            if (vsync === false) packageData.reactorVsync = false;
            else if (vsync === true && 'reactorVsync' in packageData) delete packageData.reactorVsync;
            // The project's 3D Renderer (Database > System 2): WebGPU by default; only store "webgl" when explicitly opted out.
            const renderer3d = this.projectRenderer3D(projectPath);
            if (renderer3d === 'webgl') packageData.reactorRenderer3d = 'webgl';
            else if ('reactorRenderer3d' in packageData) delete packageData.reactorRenderer3d;
            const applied = this.applyGpuChromiumArgs(packageData, this.projectGraphicsBackend(projectPath));
            if (!applied && packageData.reactorVsync === vsyncBefore && packageData.reactorRenderer3d === rendererBefore) return { ok: true, updated: false };
            const after = packageData['chromium-args'];
            const pattern = /("chromium-args"\s*:\s*)("(?:[^"\\]|\\.)*")/;
            const match = typeof before === 'string' ? text.match(pattern) : null;
            let output;
            // (The whole file is written again where the backend's mark came or went: it is a key of its own.)
            if (match && JSON.parse(match[2]) === before && packageData.reactorAngle === markBefore && packageData.reactorVsync === vsyncBefore && packageData.reactorRenderer3d === rendererBefore) {
                output = text.replace(pattern, (_, key) => key + JSON.stringify(after));
            } else {
                const indent = text.match(/\n([ \t]+)"/)?.[1] || 2;
                output = JSON.stringify(packageData, null, indent) + (text.endsWith('\n') ? '\n' : '');
            }
            this._writeFileAtomic(this.fs, packagePath, output, 'utf8');
            return { ok: true, updated: true, chromiumArgs: after };
        } catch (error) {
            return { ok: false, updated: false, error: error.message || String(error) };
        }
    }

    ensureProjectPackageMetadata(projectPath, displayName = null) {
        if (!this.fs || !this.path) {
            return { ok: false, error: 'File system not available.' };
        }

        const packagePath = this.path.join(projectPath, 'package.json');
        const projectName = displayName || this.path.basename(projectPath) || 'RPG Reactor Game';
        let packageData;
        let created = false;
        const repaired = [];

        try {
            if (this.fs.existsSync(packagePath)) {
                packageData = RRJson.read(this.fs, packagePath);
                if (!packageData || typeof packageData !== 'object' || Array.isArray(packageData)) {
                    return {
                        ok: false,
                        path: packagePath,
                        error: this._t('Cannot use {packagePath}: expected package.json to contain a JSON object.', { packagePath })
                    };
                }
            } else {
                packageData = this.getStarterPackage(projectName, this.getEngineVersion());
                created = true;
            }

            if (typeof packageData.name !== 'string' || !packageData.name.trim()) {
                packageData.name = this.getProjectPackageName(projectName);
                repaired.push('name');
            }
            if (typeof packageData.main !== 'string' || !packageData.main.trim()) {
                packageData.main = 'index.html';
                repaired.push('main');
            }

            if (created || repaired.length > 0) {
                this._writeFileAtomic(this.fs, packagePath, JSON.stringify(packageData, null, 2), 'utf8');
            }
            this.ensureGpuChromiumArgs(projectPath);
            return {
                ok: true,
                path: packagePath,
                created,
                repaired,
                packageName: packageData.name
            };
        } catch (error) {
            return {
                ok: false,
                path: packagePath,
                error: this._t('Cannot use {packagePath}: {error}', {
                    packagePath,
                    error: error.message || error
                })
            };
        }
    }

    escapeHtml(value) {
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    async loadProject(projectPath) {
        this.lastLoadError = null;
        if (!this.fs || !this.path) {
            console.error('File system not available');
            this.lastLoadError = { message: 'File system not available', filePath: projectPath };
            return null;
        }

        try {
            // Look for RPG Reactor project file
            const projectFilePath = this.path.join(projectPath, 'project.rpgreactor');

            let projectData;
            if (this.fs.existsSync(projectFilePath)) {
                // Load RPG Reactor project
                projectData = await this._readJsonWithRetry(projectFilePath);
                if (!projectData || typeof projectData !== 'object' || Array.isArray(projectData)) {
                    const error = new Error(this._t('project.rpgreactor must contain a JSON object'));
                    error.filePath = projectFilePath;
                    throw error;
                }
                projectData.path = projectPath;
            } else {
                // Check if it's an RPG Maker project
                const rmmzFile = this.path.join(projectPath, 'game.rmmzproject');
                const rpgmvFile = this.path.join(projectPath, 'Game.rpgproject');
                const rpgmvLowerFile = this.path.join(projectPath, 'game.rpgproject');
                if (this.fs.existsSync(rmmzFile) || this.fs.existsSync(rpgmvFile) || this.fs.existsSync(rpgmvLowerFile)) {
                    // Import RPG Maker project
                    const engineVersion = this.getEngineVersion();
                    projectData = {
                        name: this.path.basename(projectPath),
                        version: engineVersion,
                        engine: 'RPG Reactor',
                        engineVersion: engineVersion,
                        imported: true,
                        importedFrom: this.isRpgMakerMvProject(projectPath) || !this.fs.existsSync(rmmzFile) ? 'RPG Maker MV' : 'RPG Maker MZ',
                        path: projectPath
                    };
                } else {
                    console.error('No valid project file found');
                    this.lastLoadError = {
                        message: this._t('No project.rpgreactor, game.rmmzproject, or Game.rpgproject file was found.'),
                        filePath: projectPath
                    };
                    return null;
                }
            }

            // Load map list
            const mapInfosPath = this.path.join(projectPath, 'data', 'MapInfos.json');
            if (this.fs.existsSync(mapInfosPath)) {
                projectData.maps = await this._readJsonWithRetry(mapInfosPath);
                if (!Array.isArray(projectData.maps)) {
                    const error = new Error(this._t('MapInfos.json must contain a JSON array'));
                    error.filePath = mapInfosPath;
                    throw error;
                }
            } else {
                projectData.maps = [];
            }

            const skin = this.repairStarterWindowSkin(projectPath);
            if (skin.repaired) console.log('Replaced the flat window skin of a 0.99.0 blank project with the starter skin.');
            else if (!skin.ok) console.warn('Could not check the window skin:', skin.error);

            return projectData;
        } catch (error) {
            console.error('Error loading project:', error);
            this.lastLoadError = {
                message: error.message || String(error),
                code: error.code || null,
                filePath: error.filePath || null
            };
            return null;
        }
    }

    async saveProject(projectData) {
        if (!this.fs || !this.path) {
            console.error('File system not available');
            return false;
        }

        try {
            const projectFilePath = this.path.join(projectData.path, 'project.rpgreactor');
            projectData.modified = new Date().toISOString();

            // Don't save the path in the file
            const { path, maps, ...dataToSave } = projectData;

            this._writeFileAtomic(this.fs, projectFilePath, JSON.stringify(dataToSave, null, 2));

            // Save MapInfos.json if maps data exists
            if (maps) {
                if (!this.saveMapInfos(projectData.path, maps)) {
                    return false;
                }
            }

            console.debug('Project saved successfully!');
            return true;
        } catch (error) {
            console.error('Error saving project:', error);
            return false;
        }
    }

    saveMapInfos(projectPath, mapsData) {
        if (!this.fs || !this.path) {
            console.error('File system not available');
            return false;
        }

        try {
            const mapInfosPath = this.path.join(projectPath, 'data', 'MapInfos.json');
            this._writeFileAtomic(this.fs, mapInfosPath, JSON.stringify(mapsData, null, 0)); // No formatting for RPG Maker compatibility
            console.debug('MapInfos.json saved successfully!');
            return true;
        } catch (error) {
            console.error('Error saving MapInfos.json:', error);
            return false;
        }
    }
}
