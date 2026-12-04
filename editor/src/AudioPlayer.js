// RPG Reactor - Audio Player
// Handles audio playback and preview for BGM, BGS, ME, and SE

class AudioPlayer {
    constructor() {
        this.audioPlayer = null;
        this.currentProject = null;

        // Initialize audio player immediately so it's available for event commands
        this.initializeAudioPlayer();
        window.addEventListener('rr-language-changed', () => {
            this.updateLoopButton();
            this.updatePanValueLabel();
        });
    }

    _t(key) {
        return window.I18n ? window.I18n.t(key) : key;
    }

    setCurrentProject(project) {
        // Switching projects must not carry the old project's audio across —
        // whatever is playing belongs to files of the previous project.
        const oldPath = this.currentProject && this.currentProject.path;
        const newPath = project && project.path;
        if (this.audioPlayer && oldPath && newPath !== oldPath) {
            this.stopExternal();
        }
        this.currentProject = project;
        // The player's window stays open across projects: its list is the new project's.
        const modal = typeof document !== 'undefined' ? document.getElementById('audio-player-modal') : null;
        if (this.audioPlayer && this.uiInitialized && newPath !== oldPath && modal && modal.style.display === 'flex') {
            this.updateTrackHeader(this.getCurrentChannel().currentTrack || null);
            if (project) this.loadAudioTracks(this.audioPlayer.currentType);
        }
    }

    initializeAudioPlayer() {
        if (this.audioPlayer) return; // Already initialized

        this.audioPlayer = {
            // Separate audio channels for each type
            // loopWanted is the loop switch; loopPlayback is the shared
            // RRAudioLoopTags controller that wraps at the track's own loop
            // points, or lets the media element loop the whole file when it
            // has none.
            channels: {
                bgm: { audio: new Audio(), gainNode: null, panNode: null, sourceNode: null, currentTrack: null, playing: false, loopWanted: true, loopPlayback: null },
                bgs: { audio: new Audio(), gainNode: null, panNode: null, sourceNode: null, currentTrack: null, playing: false, loopWanted: true, loopPlayback: null },
                me: { audio: new Audio(), gainNode: null, panNode: null, sourceNode: null, currentTrack: null, playing: false, loopWanted: true, loopPlayback: null },
                se: { audio: new Audio(), gainNode: null, panNode: null, sourceNode: null, currentTrack: null, playing: false, loopWanted: false, loopPlayback: null }
            },
            audioContext: null,
            currentType: 'bgm',
            tracks: {},
            loop: true,
            htmlAudioOnly: this.shouldUseHtmlAudioOnly()
        };

        // Initialize Web Audio API for pitch and pan control
        this.initWebAudio();

        // Set up audio event listeners for each channel
        ['bgm', 'bgs', 'me', 'se'].forEach(channelType => {
            const channel = this.audioPlayer.channels[channelType];
            this.attachChannelLoop(channel);

            channel.audio.addEventListener('timeupdate', () => {
                // Only update UI if this is the currently active channel in the UI
                if (this.audioPlayer.currentType === channelType) {
                    this.updateAudioTime();
                    this.updateSeekSlider();
                }
            });

            channel.audio.addEventListener('loadedmetadata', () => {
                // Only update UI if this is the currently active channel in the UI
                if (this.audioPlayer.currentType === channelType) {
                    this.updateSeekDuration();

                    // Apply current slider settings when metadata loads
                    const volumeSlider = document.getElementById('volume-slider');
                    const pitchSlider = document.getElementById('pitch-slider');
                    const panSlider = document.getElementById('pan-slider');

                    if (volumeSlider) {
                        this.setChannelVolume(channel, volumeSlider.value / 100);
                    }

                    if (pitchSlider) {
                        const pitch = pitchSlider.value / 100;
                        channel.audio.playbackRate = pitch;
                        channel.audio.preservesPitch = false;
                    }

                    if (panSlider) {
                        const pan = panSlider.value / 100;
                        if (channel.panNode) {
                            channel.panNode.pan.value = pan;
                        }
                    }
                }
            });

            channel.audio.addEventListener('ended', () => {
                // The loop controller wraps a track that ends while looping
                // at its loop points; the media element loops one without.
                if (this.channelWrapsAtLoopPoints(channel)) return;
                if (!channel.audio.loop) {
                    channel.playing = false;
                }
            });

            channel.audio.addEventListener('error', () => {
                channel.playing = false;
                console.warn(`Failed to load ${channelType.toUpperCase()} audio:`, channel.audio.error);
            });
        });

        // Set initial values for all channels
        ['bgm', 'bgs', 'me', 'se'].forEach(channelType => {
            const channel = this.audioPlayer.channels[channelType];
            channel.audio.volume = 1.0;
            channel.audio.playbackRate = 1.0;
            // A pitch is a change of speed and pitch together, as in the game.
            channel.audio.preservesPitch = false;
        });
    }

    /**
     * Set a channel's volume (0-1). An element routed through the gain node
     * stays at full volume: its own volume still scales what the node is
     * given, so setting both played 50% at about 25%.
     */
    setChannelVolume(channel, volume) {
        if (channel.gainNode) {
            channel.audio.volume = 1;
            channel.gainNode.gain.value = volume;
        } else {
            channel.audio.volume = volume;
        }
    }

    /**
     * A channel's volume (0-1), as setChannelVolume left it.
     */
    getChannelVolume(channel) {
        return channel.gainNode ? channel.gainNode.gain.value : channel.audio.volume;
    }

    /**
     * Get the channel for a specific audio type
     */
    getChannel(type) {
        return this.audioPlayer.channels[type] || this.audioPlayer.channels['bgm'];
    }

    /**
     * Get the currently active channel (for UI display)
     */
    getCurrentChannel() {
        return this.getChannel(this.audioPlayer.currentType);
    }

    shouldUseHtmlAudioOnly() {
        try {
            if (typeof process === 'undefined' || process.platform !== 'win32') return false;

            const env = process.env || {};
            return Boolean(env.WINEPREFIX || env.WINELOADERNOEXEC || env.WINEDEBUG);
        } catch (e) {
            return false;
        }
    }

    toAudioSource(filePath) {
        // Already a URL: an encrypted file comes from the resolver as a data: URL.
        if (!filePath || /^(?:file|https?|data|blob):/i.test(filePath)) return filePath;
        if (typeof window !== 'undefined' && window.RPGReactorAssetUrl) {
            return window.RPGReactorAssetUrl(filePath);
        }

        try {
            const { pathToFileURL } = require('url');
            if (pathToFileURL) return pathToFileURL(filePath).href;
        } catch (e) {
            // Fall through to a minimal NW.js-safe file URL.
        }

        let normalized = String(filePath).replace(/\\/g, '/');
        if (/^[A-Za-z]:\//.test(normalized)) {
            normalized = '/' + normalized;
        }
        return 'file://' + encodeURI(normalized).replace(/#/g, '%23');
    }

    getAudioSectionKey(name) {
        const normalized = String(name || '').normalize('NFC');
        if (!normalized) return '#';

        let firstGrapheme = Array.from(normalized)[0];
        if (typeof Intl !== 'undefined' && Intl.Segmenter) {
            const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(normalized);
            firstGrapheme = segments[Symbol.iterator]().next().value?.segment || firstGrapheme;
        }

        return firstGrapheme && /\p{L}/u.test(firstGrapheme)
            ? firstGrapheme.toLocaleUpperCase().normalize('NFC')
            : '#';
    }

    compareAudioSectionKeys(a, b) {
        if (a === '#') return b === '#' ? 0 : -1;
        if (b === '#') return 1;
        return a.localeCompare(b, undefined, { sensitivity: 'base' })
            || a.localeCompare(b, undefined, { sensitivity: 'variant' });
    }

    compareAudioTrackNames(a, b) {
        const sectionOrder = this.compareAudioSectionKeys(
            this.getAudioSectionKey(a),
            this.getAudioSectionKey(b)
        );
        return sectionOrder || a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })
            || a.localeCompare(b, undefined, { sensitivity: 'variant', numeric: true });
    }

    playChannel(channel, label = 'audio') {
        try {
            const playPromise = channel.audio.play();
            channel.playing = true;

            if (playPromise && typeof playPromise.catch === 'function') {
                playPromise.catch(err => {
                    channel.playing = false;
                    console.warn(`Failed to play ${label}:`, err);
                });
            }
        } catch (err) {
            channel.playing = false;
            console.warn(`Failed to play ${label}:`, err);
        }
    }

    showAudioPlayer() {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        // A window of its own (RRAudioPlayerWindow), as the Database and the Forge have: opened again, it comes to the front.
        const modal = document.getElementById('audio-player-modal');

        if (!modal) {
            return;
        }

        const shownBefore = modal.style.display === 'flex';
        modal.style.display = 'flex';
        this.watchAudioPlayerWindow();
        if (typeof RRAudioPlayerWindow !== 'undefined') {
            RRAudioPlayerWindow.install(modal);
            RRAudioPlayerWindow.open(modal, { shownBefore });
        }
        // Tab stays inside, Escape closes as the cross does, and the focus goes back to what opened the player.
        window.RRKeyboardNavigation?.modal(modal, {
            onEscape: () => this.hideAudioPlayer(),
            container: () => modal.querySelector('.modal-content') || modal,
            // The list, not the header's first button (the pin wore the focus ring as the window opened).
            initialFocus: () => modal.querySelector('#audio-track-list')
        })?.enter();

        // Ensure audio player is initialized
        this.initializeAudioPlayer();

        // Set up UI event listeners if not already done
        if (!this.uiInitialized) {
            this.initializeUI();
            this.uiInitialized = true;
        }

        // Detect which channel is currently playing and switch to that tab
        // Priority: BGM > BGS > ME > SE
        let activeChannelType = null;
        const priorities = ['bgm', 'bgs', 'me', 'se'];
        for (const type of priorities) {
            const channel = this.getChannel(type);
            if (channel.currentTrack && channel.playing) {
                activeChannelType = type;
                break;
            }
        }

        // If we found an active channel, switch to it
        if (activeChannelType) {
            this.audioPlayer.currentType = activeChannelType;
            this.switchAudioType(activeChannelType);
        }

        // Update UI to show the current track (or the "no track" state)
        const currentChannel = this.getCurrentChannel();
        this.updateTrackHeader(currentChannel.currentTrack || null);
        this.updatePreviewHoldNote();

        // Load tracks for current type
        if (this.currentProject) {
            this.loadAudioTracks(this.audioPlayer.currentType);
            document.getElementById('audio-track-list')?.focus({ preventScroll: true });
        } else {
            // Show a message in the track list
            const trackList = document.getElementById('audio-track-list');
            if (trackList) {
                trackList.innerHTML = `<p style="color: var(--color-warning-text); padding: 20px; text-align: center;">${tt('No project loaded.')}<br>${tt('Please open or create a project first.')}</p>`;
            }
            // Clear alphabet tabs
            const alphTabs = document.getElementById('audio-alphabet-tabs');
            if (alphTabs) {
                alphTabs.innerHTML = '';
            }
        }
    }

    /** Close the player's window. What is playing keeps playing, as it always has. */
    hideAudioPlayer() {
        const modal = document.getElementById('audio-player-modal');
        if (!modal) return;
        modal.style.display = 'none';
        modal._rrModalKeys?.leave();
        if (typeof RRAudioPlayerWindow !== 'undefined') RRAudioPlayerWindow.hidePopout();
    }

    /**
     * Its own window destroyed under it (a crash, not its ×): the player comes back into the editor window
     * with its handlers gone. Its body and its × are put back as copies, which carry none, and wired again.
     */
    watchAudioPlayerWindow() {
        if (this._windowWatched || typeof window === 'undefined' || !window.addEventListener) return;
        this._windowWatched = true;
        window.addEventListener('rr-audio-player-docked', () => {
            const modal = document.getElementById('audio-player-modal');
            if (!modal) return;
            for (const selector of ['.modal-body', '.modal-close']) {
                const old = modal.querySelector(selector);
                if (old) old.replaceWith(old.cloneNode(true));
            }
            modal.querySelector('.rr-window-controls')?.remove();
            modal._rrModalKeys?.leave();
            delete modal._rrModalKeys;
            this.uiInitialized = false;
            if (modal.style.display === 'flex') { modal.style.display = 'none'; this.showAudioPlayer(); }
        });
    }

    initializeUI() {
        document.querySelector('#audio-player-modal .modal-close')?.addEventListener('click', () => this.hideAudioPlayer());

        // Set up button listeners
        document.getElementById('btn-play').addEventListener('click', () => {
            this.playAudio();
        });

        document.getElementById('btn-pause').addEventListener('click', () => {
            this.pauseAudio();
        });

        document.getElementById('btn-stop').addEventListener('click', () => {
            this.stopAudio();
        });

        document.getElementById('btn-loop').addEventListener('click', () => {
            this.toggleLoop();
        });

        // Volume control
        const volumeSlider = document.getElementById('volume-slider');
        volumeSlider.addEventListener('input', (e) => {
            const volume = e.target.value / 100;
            const currentChannel = this.getCurrentChannel();
            if (currentChannel) {
                this.setChannelVolume(currentChannel, volume);
            }
            document.getElementById('volume-value').textContent = e.target.value + '%';
        });

        // Pitch control
        const pitchSlider = document.getElementById('pitch-slider');
        pitchSlider.addEventListener('input', (e) => {
            const pitch = e.target.value / 100;

            // Smooth pitch transition to reduce glitching
            if (this.pitchUpdateTimer) {
                cancelAnimationFrame(this.pitchUpdateTimer);
            }

            this.pitchUpdateTimer = requestAnimationFrame(() => {
                const currentChannel = this.getCurrentChannel();
                if (currentChannel) {
                    currentChannel.audio.playbackRate = pitch;
                    currentChannel.audio.preservesPitch = false;
                }
            });

            document.getElementById('pitch-value').textContent = e.target.value + '%';
        });

        // Pan control
        const panSlider = document.getElementById('pan-slider');
        panSlider.addEventListener('input', (e) => {
            const pan = e.target.value / 100;
            const currentChannel = this.getCurrentChannel();
            if (currentChannel && currentChannel.panNode) {
                currentChannel.panNode.pan.value = pan;
            }
            this.updatePanValueLabel();
        });

        // Tab switching
        const tabs = document.querySelectorAll('.audio-tab');
        tabs.forEach(tab => {
            tab.addEventListener('click', (e) => {
                const type = e.target.dataset.type;
                this.switchAudioType(type);
            });
        });

        // Track search: the list narrows to the names that match, in every tab.
        const search = document.getElementById('audio-track-search');
        const searchClear = document.getElementById('audio-track-search-clear');
        if (search) {
            const apply = () => {
                this._audioSearch = search.value;
                if (searchClear) searchClear.hidden = !search.value;
                const type = this.audioPlayer.currentType;
                if (this.audioPlayer.tracks[type]) this.renderAudioTrackList(type);
            };
            search.addEventListener('input', apply);
            search.addEventListener('keydown', event => {
                if (event.key !== 'Escape' || !search.value) return;
                event.preventDefault();
                event.stopPropagation();
                search.value = '';
                apply();
            });
            if (searchClear) searchClear.addEventListener('click', () => {
                search.value = '';
                apply();
                search.focus();
            });
            this.labelTrackSearch();
        }

        // Seek slider
        const seekSlider = document.getElementById('seek-slider');
        seekSlider.addEventListener('mousedown', () => {
            seekSlider.dataset.seeking = 'true';
        });

        seekSlider.addEventListener('mouseup', () => {
            delete seekSlider.dataset.seeking;
        });

        seekSlider.addEventListener('input', (e) => {
            const percent = e.target.value;
            const currentChannel = this.getCurrentChannel();
            if (currentChannel) {
                const time = (percent / 100) * currentChannel.audio.duration;
                currentChannel.audio.currentTime = time;

                // Update the time display immediately
                const formatTime = (seconds) => {
                    if (isNaN(seconds)) return '0:00';
                    const mins = Math.floor(seconds / 60);
                    const secs = Math.floor(seconds % 60);
                    return `${mins}:${secs.toString().padStart(2, '0')}`;
                };
                document.getElementById('seek-current-time').textContent = formatTime(time);
            }
        });

        // Update UI to reflect initial values
        document.getElementById('volume-slider').value = 100;
        document.getElementById('volume-value').textContent = '100%';
        document.getElementById('pitch-slider').value = 100;
        document.getElementById('pitch-value').textContent = '100%';
        this.updatePanValueLabel();
        this.updateLoopButton();
    }

    /** Set the header's track name and album art (null track = idle state). */
    updateTrackHeader(track) {
        const nameEl = document.getElementById('current-track-name');
        if (nameEl) {
            nameEl.textContent = track
                ? `[${track.type.toUpperCase()}] ${track.name}`
                : this._t('audio.noTrackSelected');
        }

        const artEl = document.getElementById('current-track-art');
        if (!artEl) return;
        const coverArt = window.RRAudioCoverArt;
        if (!coverArt) return;
        artEl.src = coverArt.placeholderFor(track ? track.name : null);
        if (track && track.absolutePath) {
            const expected = track.absolutePath;
            artEl.dataset.artPath = expected;
            this.getCoverArt(expected).then(url => {
                // Another track may have been selected while the art loaded.
                if (url && artEl.dataset.artPath === expected) {
                    artEl.src = url;
                }
            });
        } else {
            delete artEl.dataset.artPath;
        }
    }

    /**
     * Embedded album art for a track file, cached per path.
     * Resolves to a data: URL or null (placeholder territory).
     */
    getCoverArt(absolutePath) {
        if (!absolutePath || !window.RRAudioCoverArt) return Promise.resolve(null);
        return window.RRAudioCoverArt.forFile(absolutePath);
    }

    updatePanValueLabel() {
        const panSlider = document.getElementById('pan-slider');
        const panValue = document.getElementById('pan-value');
        if (!panSlider || !panValue) return;
        const raw = parseInt(panSlider.value, 10) || 0;
        panValue.textContent = raw === 0 ? this._t('audio.center') : (raw > 0 ? `R${Math.abs(raw)}` : `L${Math.abs(raw)}`);
    }

    initWebAudio() {
        if (this.audioPlayer.htmlAudioOnly) return;

        try {
            const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
            if (!AudioContextCtor) return;

            this.audioPlayer.audioContext = new AudioContextCtor({
                latencyHint: 'playback',
                sampleRate: 48000
            });

            // Create separate audio nodes for each channel
            ['bgm', 'bgs', 'me', 'se'].forEach(channelType => {
                const channel = this.audioPlayer.channels[channelType];

                channel.gainNode = this.audioPlayer.audioContext.createGain();
                channel.panNode = this.audioPlayer.audioContext.createStereoPanner
                    ? this.audioPlayer.audioContext.createStereoPanner()
                    : null;

                // Connect: source -> gain -> pan -> destination
                if (channel.panNode) {
                    channel.gainNode.connect(channel.panNode);
                    channel.panNode.connect(this.audioPlayer.audioContext.destination);
                } else {
                    channel.gainNode.connect(this.audioPlayer.audioContext.destination);
                }

                // Connect audio element to Web Audio
                if (!channel.sourceNode) {
                    channel.sourceNode = this.audioPlayer.audioContext.createMediaElementSource(channel.audio);
                    channel.sourceNode.connect(channel.gainNode);
                }
            });

        } catch (e) {
            // Web Audio API not available, pan control will not work
            this.audioPlayer.audioContext = null;
        }
    }

    toggleLoop() {
        this.audioPlayer.loop = !this.audioPlayer.loop;
        // The flag only reached a media element when a track started, so
        // toggling mid-playback restyled the button and changed nothing.
        const channel = this.getCurrentChannel();
        if (channel && channel.audio) this.setChannelLoop(channel, this.audioPlayer.loop);
        this.updateLoopButton();
    }

    /**
     * Give a channel the shared loop controller, which wraps at the track's
     * own loop points -- keeping the overshoot, playing a seeked tail out,
     * settling an Opus loop against the track's length -- and lets the media
     * element loop the whole file when the track has none. With the
     * channel's Web Audio graph it loops seamlessly, from the decoded track
     * into the channel's gain and pan. The Resource Manager's preview and the
     * audio picker use the same controller.
     */
    attachChannelLoop(channel) {
        const tags = typeof window !== 'undefined' ? window.RRAudioLoopTags : null;
        if (!channel.loopPlayback && tags && tags.attachLoopPlayback) {
            channel.loopPlayback = tags.attachLoopPlayback(channel.audio, { loop: channel.loopWanted });
            const context = this.audioPlayer && this.audioPlayer.audioContext;
            if (context && channel.sourceNode && channel.gainNode) {
                channel.loopPlayback.useWebAudio(context, channel.sourceNode, channel.gainNode);
            }
        }
        return channel.loopPlayback;
    }

    /** Whether the channel is looping at loop points of the track's own. */
    channelWrapsAtLoopPoints(channel) {
        const loop = channel.loopPlayback;
        return !!(loop && loop.loop && loop.points);
    }

    /**
     * Turn looping on or off for a channel. The media element only loops
     * the whole file when the track carries no loop points of its own;
     * with loop points, the channel's loop controller does the wrapping.
     */
    setChannelLoop(channel, wanted) {
        channel.loopWanted = !!wanted;
        if (channel.loopPlayback) channel.loopPlayback.setLoop(channel.loopWanted);
        else channel.audio.loop = channel.loopWanted;
    }

    /**
     * Read the track's loop points off the disk and, once known, hand the
     * channel's looping over to them. The read is asynchronous and the
     * track may have changed by the time it answers, so the result is
     * only applied to the track it was read for.
     */
    loadLoopPoints(channel, track) {
        const loop = this.attachChannelLoop(channel);
        if (loop) loop.setPoints(null);
        this.setChannelLoop(channel, channel.loopWanted);
        const tags = typeof window !== 'undefined' ? window.RRAudioLoopTags : null;
        if (!loop || !tags || !tags.loopPointsFromFile || !track || !track.absolutePath) return;
        if (!this._loopPointsCache) this._loopPointsCache = new Map();
        let promise = this._loopPointsCache.get(track.absolutePath);
        if (!promise) {
            promise = Promise.resolve()
                .then(() => tags.loopPointsFromFile(track.absolutePath))
                .catch(() => null);
            this._loopPointsCache.set(track.absolutePath, promise);
        }
        promise.then(points => {
            // The controller settles an Opus loop against the track's length
            // now, and again once the media element knows that length.
            if (channel.currentTrack === track) loop.setPoints(points, track.absolutePath);
        });
    }

    updateLoopButton() {
        const btn = document.getElementById('btn-loop');
        if (!btn) return;
        btn.title = this.audioPlayer.loop ? this._t('audio.loopOn') : this._t('audio.loopOff');
        if (this.audioPlayer.loop) {
            btn.classList.add('active-toggle');
        } else {
            btn.classList.remove('active-toggle');
        }
    }

    /** The search field's hint and its clear button's name, in the editor's language. */
    labelTrackSearch() {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const search = document.getElementById('audio-track-search');
        if (search) {
            search.placeholder = tt('Search tracks by name');
            search.setAttribute('aria-label', search.placeholder);
        }
        const clear = document.getElementById('audio-track-search-clear');
        if (clear) {
            clear.title = tt('Clear search');
            clear.setAttribute('aria-label', clear.title);
        }
    }

    /** The words typed in the search field, lower case; none when it is empty. */
    audioSearchWords() {
        return String(this._audioSearch || '').toLowerCase().split(/\s+/).filter(Boolean);
    }

    switchAudioType(type) {
        this.audioPlayer.currentType = type;

        // Update tab UI
        const tabs = document.querySelectorAll('.audio-tab');
        tabs.forEach(tab => {
            const shown = tab.dataset.type === type;
            tab.classList.toggle('active', shown);
            tab.classList.toggle('is-active', shown);
        });
        this.labelTrackSearch();

        // Update loop default based on type (SE should default to no loop)
        if (type === 'se') {
            this.audioPlayer.loop = false;
        } else {
            this.audioPlayer.loop = true;
        }
        // Update loop button UI
        this.updateLoopButton();

        // Update the displayed track name and art for this channel
        const currentChannel = this.getCurrentChannel();
        this.updateTrackHeader(currentChannel.currentTrack || null);

        // Load tracks for this type
        if (this.currentProject) {
            this.loadAudioTracks(type);
        }
    }

    loadAudioTracks(type) {
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        const fs = require('fs');
        const path = require('path');

        const audioPath = path.join(this.currentProject.path, 'audio', type);

        if (!fs.existsSync(audioPath)) {
            document.getElementById('audio-track-list').innerHTML = `<p style="color: var(--color-text-muted); padding: 20px; text-align: center;">${tt('No')} ${type.toUpperCase()} ${tt('folder found')}</p>`;
            document.getElementById('audio-alphabet-tabs').innerHTML = '';
            return;
        }

        const audioFiles = RRAssetFiles.listUnique(audioPath, RRAssetFiles.AUDIO_EXTENSIONS);

        if (audioFiles.length === 0) {
            document.getElementById('audio-track-list').innerHTML = `<p style="color: var(--color-text-muted); padding: 20px; text-align: center;">${tt('No')} ${type.toUpperCase()} ${tt('files found')}</p>`;
            document.getElementById('audio-alphabet-tabs').innerHTML = '';
            return;
        }

        // Keep every Unicode initial in one contiguous, locale-aware section.
        audioFiles.sort((a, b) => this.compareAudioTrackNames(a.relativePath, b.relativePath));

        // Store tracks for this type
        // The path only: selectAudioTrack makes the URL for the one track
        // picked (an encrypted file's URL is the whole file, decrypted).
        this.audioPlayer.tracks[type] = audioFiles.map(file => {
            return {
                name: file.relativePath,
                path: file.absolutePath,
                absolutePath: file.absolutePath,
                type: type,
                section: this.getAudioSectionKey(file.relativePath)
            };
        });

        this.renderAudioTrackList(type);
    }

    /**
     * The folders shown open in one type's track list. They persist while the
     * project stays open, and the folder of the track loaded in that type's
     * channel is always among them, so the playing row is never hidden.
     */
    getOpenAudioFolders(type) {
        const key = `${(this.currentProject && this.currentProject.path) || ''}|${type}`;
        if (!this._audioOpenFolders) this._audioOpenFolders = new Map();
        let open = this._audioOpenFolders.get(key);
        if (!open) {
            open = new Set();
            this._audioOpenFolders.set(key, open);
            const loaded = this.getChannel(type)?.currentTrack;
            if (loaded && typeof RRPickerIndex !== 'undefined' && RRPickerIndex.foldersLeadingTo) {
                for (const folder of RRPickerIndex.foldersLeadingTo(loaded.name)) open.add(folder);
            }
        }
        return open;
    }

    /**
     * Draw one type's track list the way the audio picker and the Resource
     * Manager show a folder: its subfolders first, as collapsible sections,
     * then its own tracks under letter headings. The rail jumps to either.
     */
    renderAudioTrackList(type, focusFolder = null) {
        const tracks = this.audioPlayer.tracks[type] || [];
        const pickerIndex = typeof RRPickerIndex !== 'undefined' ? RRPickerIndex : null;
        const tree = pickerIndex && pickerIndex.buildFolderTree
            ? pickerIndex.buildFolderTree(tracks.map(track => track.name))
            : { files: tracks.map(track => track.name), folders: [] };
        const trackByName = new Map(tracks.map(track => [track.name, track]));
        const openFolders = this.getOpenAudioFolders(type);
        const baseName = name => String(name).split('/').pop();
        const compareBaseNames = (a, b) => this.compareAudioTrackNames(baseName(a), baseName(b));

        const tabBar = document.getElementById('audio-alphabet-tabs');
        const trackListEl = document.getElementById('audio-track-list');
        // Opening or closing a folder redraws the list; keep it where it was.
        const scrollTop = focusFolder !== null ? trackListEl.scrollTop : 0;
        tabBar.innerHTML = '';
        trackListEl.innerHTML = '';
        if (pickerIndex) pickerIndex.bindListNavigation(trackListEl, {
            items: () => trackListEl.querySelectorAll('.audio-track-item'),
            isSelected: item => item.classList.contains('playing'),
            select: item => this.selectAudioTrack(item.dataset.track, item.dataset.type)
        });

        // Album art loads lazily, only for rows that scroll into view.
        if (this._artObserver) this._artObserver.disconnect();
        this._artObserver = new IntersectionObserver(entries => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const img = entry.target;
                this._artObserver.unobserve(img);
                this.getCoverArt(img.dataset.artPath).then(url => {
                    if (url) img.src = url;
                });
            }
        }, { root: trackListEl, rootMargin: '200px' });

        const currentChannel = this.getCurrentChannel();
        const makeRow = (track, label, depth) => {
            const isPlaying = currentChannel.currentTrack && currentChannel.currentTrack.path === track.path;
            const trackItem = document.createElement('div');
            trackItem.className = `audio-track-item ${isPlaying ? 'playing' : ''}`;
            trackItem.dataset.track = track.name;
            trackItem.dataset.type = type;
            if (depth > 0) trackItem.style.paddingLeft = `${12 + depth * 14}px`;

            if (window.RRAudioCoverArt) {
                const art = document.createElement('img');
                art.className = 'track-art track-art-small';
                art.alt = '';
                art.draggable = false;
                art.src = window.RRAudioCoverArt.placeholderFor(track.name);
                if (track.absolutePath) {
                    art.dataset.artPath = track.absolutePath;
                    this._artObserver.observe(art);
                }
                trackItem.appendChild(art);
            }

            const labelEl = document.createElement('span');
            labelEl.className = 'track-label';
            labelEl.textContent = label;
            if (label !== track.name) labelEl.title = track.name;
            trackItem.appendChild(labelEl);

            trackItem.addEventListener('click', () => {
                this.selectAudioTrack(track.name, type);
            });
            return trackItem;
        };

        // A search shows the matching tracks from every folder as one flat
        // list, each under its whole path; the rail has nothing to jump to.
        const words = this.audioSearchWords();
        tabBar.style.display = words.length ? 'none' : 'flex';
        if (words.length) {
            if (this._trackListScrollHandler) {
                trackListEl.removeEventListener('scroll', this._trackListScrollHandler);
                this._trackListScrollHandler = null;
            }
            const found = tracks.filter(track => {
                const name = track.name.toLowerCase();
                return words.every(word => name.includes(word));
            });
            for (const track of found) trackListEl.appendChild(makeRow(track, track.name, 0));
            if (!found.length) {
                const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
                const empty = document.createElement('p');
                empty.className = 'audio-search-empty';
                empty.textContent = tt('No tracks match your search');
                trackListEl.appendChild(empty);
            }
            return;
        }

        const setFolderOpen = (folderPath, open) => {
            if (open) openFolders.add(folderPath);
            else openFolders.delete(folderPath);
            this.renderAudioTrackList(type, folderPath);
        };
        const folderHeader = folderPath => Array.from(trackListEl.querySelectorAll('.audio-folder-section'))
            .find(candidate => candidate.dataset.folder === folderPath);

        const railTargets = [];
        const renderFolder = (folder, depth) => {
            const open = openFolders.has(folder.path);
            const header = document.createElement('div');
            header.className = 'audio-folder-section';
            header.dataset.folder = folder.path;
            header.tabIndex = 0;
            header.setAttribute('role', 'button');
            header.setAttribute('aria-expanded', String(open));
            header.setAttribute('data-rr-i18n-skip', '1');
            header.textContent = `${open ? '▾' : '▸'} ${folder.name} (${folder.total})`;
            header.style.cssText = `padding:6px 12px 6px ${12 + depth * 14}px;`
                + 'background:var(--color-bg-panel);color:var(--color-accent-hover);'
                + 'border-bottom:1px solid var(--color-border);font-size:12px;font-weight:bold;cursor:pointer;';
            header.addEventListener('click', () => setFolderOpen(folder.path, !openFolders.has(folder.path)));
            header.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    setFolderOpen(folder.path, !openFolders.has(folder.path));
                } else if (event.key === 'ArrowRight' && !open) {
                    event.preventDefault();
                    setFolderOpen(folder.path, true);
                } else if (event.key === 'ArrowLeft' && open) {
                    event.preventDefault();
                    setFolderOpen(folder.path, false);
                }
            });
            trackListEl.appendChild(header);
            if (!open) return;
            for (const child of folder.folders) renderFolder(child, depth + 1);
            for (const name of folder.files.slice().sort(compareBaseNames)) {
                const track = trackByName.get(name);
                if (track) trackListEl.appendChild(makeRow(track, baseName(name), depth + 1));
            }
        };

        for (const folder of tree.folders) {
            railTargets.push({ folder });
            renderFolder(folder, 0);
        }

        // The folder's own tracks, in the order loadAudioTracks sorted them.
        const rootNames = new Set(tree.files);
        let currentLetter = null;
        for (const track of tracks) {
            if (!rootNames.has(track.name)) continue;
            const letter = track.section;

            // Add letter header if it's a new letter
            if (letter !== currentLetter) {
                currentLetter = letter;
                railTargets.push({ letter });
                const letterHeader = document.createElement('div');
                letterHeader.className = 'letter-section';
                letterHeader.dataset.letter = letter;
                letterHeader.textContent = letter;
                letterHeader.style.cssText = `
                    font-weight: bold;
                    font-size: 14px;
                    color: var(--color-accent-hover);
                    margin-top: 12px;
                    margin-bottom: 6px;
                    padding: 0 12px 4px 12px;
                    border-bottom: 1px solid var(--color-border);
                `;
                trackListEl.appendChild(letterHeader);
            }
            trackListEl.appendChild(makeRow(track, track.name, 0));
        }

        // Render the rail: one button per top-level folder, then per letter.
        railTargets.forEach((target, index) => {
            const tab = document.createElement('button');
            if (target.folder) {
                tab.textContent = this.getAudioSectionKey(target.folder.name);
                tab.title = target.folder.name;
                tab.dataset.folder = target.folder.path;
                tab.setAttribute('data-rr-i18n-skip', '1');
            } else {
                tab.textContent = target.letter;
                tab.dataset.letter = target.letter;
            }

            // Add margin between buttons except the last one
            const marginBottom = (index < railTargets.length - 1) ? '1px' : '0px';

            tab.style.cssText = `
                padding: 1px 4px;
                background-color: var(--color-bg-input-alt);
                color: var(--color-text-strong);
                border: none;
                border-radius: 3px;
                cursor: pointer;
                font-size: 10px;
                transition: background-color 0.15s;
                text-align: center;
                min-height: 17px;
                height: 17px;
                font-weight: bold;
                line-height: 15px;
                margin-bottom: ${marginBottom};
            `;

            tab.addEventListener('click', () => {
                if (!target.folder) {
                    this.scrollToLetter(target.letter);
                    return;
                }
                if (!openFolders.has(target.folder.path)) setFolderOpen(target.folder.path, true);
                folderHeader(target.folder.path)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });

            tab.addEventListener('mouseenter', () => {
                if (!tab.classList.contains('active')) {
                    tab.style.backgroundColor = 'var(--color-accent-shadow)';
                    tab.style.color = 'var(--color-accent-hover)';
                }
            });

            tab.addEventListener('mouseleave', () => {
                if (!tab.classList.contains('active')) {
                    tab.style.backgroundColor = 'var(--color-bg-input-alt)';
                    tab.style.color = 'var(--color-text-strong)';
                }
            });

            tabBar.appendChild(tab);
        });

        if (focusFolder !== null) {
            trackListEl.scrollTop = scrollTop;
            folderHeader(focusFolder)?.focus({ preventScroll: true });
        }

        // Scroll detection for active letter tab. The list element persists
        // across tab switches — remove the previous handler or every switch
        // stacks another scroll listener doing full DOM queries.
        if (this._trackListScrollHandler) {
            trackListEl.removeEventListener('scroll', this._trackListScrollHandler);
        }
        let currentActiveTab = null;
        this._trackListScrollHandler = () => {
            const sections = trackListEl.querySelectorAll('.letter-section');
            const containerTop = trackListEl.getBoundingClientRect().top;

            let activeTabLetter = null;
            sections.forEach(section => {
                const sectionTop = section.getBoundingClientRect().top;
                if (sectionTop - containerTop <= 100) {
                    activeTabLetter = section.dataset.letter;
                }
            });

            if (activeTabLetter && activeTabLetter !== currentActiveTab) {
                currentActiveTab = activeTabLetter;
                // Update tab highlighting
                tabBar.querySelectorAll('button').forEach(tab => {
                    if (tab.dataset.letter === activeTabLetter) {
                        tab.classList.add('active');
                        tab.style.backgroundColor = 'var(--color-accent-hover)';
                        tab.style.color = 'var(--color-bg-deep)';
                    } else {
                        tab.classList.remove('active');
                        tab.style.backgroundColor = 'var(--color-bg-input-alt)';
                        tab.style.color = 'var(--color-text-strong)';
                    }
                });
            }
        };
        trackListEl.addEventListener('scroll', this._trackListScrollHandler);
    }

    /**
     * Scroll to specific letter section in track list
     */
    scrollToLetter(letter) {
        const trackListEl = document.getElementById('audio-track-list');
        const letterSection = trackListEl.querySelector(`.letter-section[data-letter="${letter}"]`);
        if (letterSection) {
            letterSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    selectAudioTrack(trackName, trackType) {
        if (!this.audioPlayer.tracks[trackType]) return;

        const track = this.audioPlayer.tracks[trackType].find(t => t.name === trackName);
        if (!track) return;

        const currentChannel = this.getCurrentChannel();
        if (!currentChannel) return;

        // Stop current playback
        currentChannel.audio.pause();
        currentChannel.audio.currentTime = 0;

        // Load new track
        currentChannel.audio.src = this.toAudioSource(track.path);
        currentChannel.currentTrack = track;
        currentChannel.loopWanted = this.audioPlayer.loop;
        this.loadLoopPoints(currentChannel, track);

        // Update UI
        this.updateTrackHeader(track);
        document.getElementById('track-time').textContent = '0:00 / 0:00';

        // Reset seek slider
        const seekSlider = document.getElementById('seek-slider');
        const seekCurrentTime = document.getElementById('seek-current-time');
        const seekDuration = document.getElementById('seek-duration');
        if (seekSlider) seekSlider.value = 0;
        if (seekCurrentTime) seekCurrentTime.textContent = '0:00';
        if (seekDuration) seekDuration.textContent = '0:00';

        // Enable buttons
        document.getElementById('btn-play').disabled = false;
        document.getElementById('btn-pause').disabled = false;
        document.getElementById('btn-stop').disabled = false;

        // Update track list styling
        const trackItems = document.querySelectorAll('.audio-track-item');
        trackItems.forEach(item => {
            if (item.dataset.track === trackName && item.dataset.type === trackType) {
                item.classList.add('playing');
            } else {
                item.classList.remove('playing');
            }
        });

        // Apply current slider settings to the new track
        const volumeSlider = document.getElementById('volume-slider');
        const pitchSlider = document.getElementById('pitch-slider');
        const panSlider = document.getElementById('pan-slider');

        if (volumeSlider) {
            this.setChannelVolume(currentChannel, volumeSlider.value / 100);
        }

        if (pitchSlider) {
            const pitch = pitchSlider.value / 100;
            currentChannel.audio.playbackRate = pitch;
            currentChannel.audio.preservesPitch = false;
        }

        if (panSlider) {
            const pan = panSlider.value / 100;
            if (currentChannel.panNode) {
                currentChannel.panNode.pan.value = pan;
            }
        }

        // Apply loop setting
        this.setChannelLoop(currentChannel, this.audioPlayer.loop);

        // Auto-play
        this.playAudio();
    }

    /**
     * A track is being listened to somewhere else in the editor (the picker for a map's, a battle's or an
     * event's music): what this player has playing waits, and the window says so. releasePreview brings it back.
     * A channel the owner plays, pauses, stops or changes in between is theirs again and is left as they put it.
     */
    holdForPreview(label) {
        if (!this.audioPlayer) return;
        if (!this._previewHeld) this._previewHeld = new Set();
        ['bgm', 'bgs', 'me', 'se'].forEach(type => {
            const channel = this.getChannel(type);
            if (!channel.playing || !channel.currentTrack || channel.audio.ended) return;
            channel.audio.pause();
            channel.playing = false;
            this._previewHeld.add(type);
        });
        this._previewLabel = label || '';
        this.updatePreviewHoldNote();
    }

    releasePreview() {
        const held = this._previewHeld;
        this._previewHeld = null;
        this._previewLabel = '';
        if (held && this.audioPlayer) {
            if (held.size && this.audioPlayer.audioContext && this.audioPlayer.audioContext.state === 'suspended') {
                this.audioPlayer.audioContext.resume();
            }
            held.forEach(type => {
                const channel = this.getChannel(type);
                if (channel.currentTrack && !channel.playing) this.playChannel(channel, channel.currentTrack.name);
            });
        }
        this.updatePreviewHoldNote();
    }

    updatePreviewHoldNote() {
        const note = typeof document !== 'undefined' ? document.getElementById('track-preview-hold') : null;
        if (!note) return;
        const waiting = !!(this._previewHeld && this._previewHeld.size);
        note.hidden = !waiting;
        if (!waiting) { note.textContent = ''; return; }
        const tt = (text) => (typeof window !== 'undefined' && window.I18n) ? window.I18n.tText(text) : text;
        note.textContent = this._previewLabel
            ? tt('Waiting while you listen to {track}').replace('{track}', this._previewLabel)
            : tt('Waiting while you listen to another track');
    }

    /** The owner took a channel in hand while it waited for a preview: it is not brought back for them. */
    _dropPreviewHold(type) {
        if (!this._previewHeld) return;
        if (type) this._previewHeld.delete(type); else this._previewHeld.clear();
        this.updatePreviewHoldNote();
    }

    playAudio() {
        const currentChannel = this.getCurrentChannel();
        if (!currentChannel || !currentChannel.currentTrack) return;
        this._dropPreviewHold(this.audioPlayer.currentType);

        // Resume audio context if it's suspended (required by browsers)
        if (this.audioPlayer.audioContext && this.audioPlayer.audioContext.state === 'suspended') {
            this.audioPlayer.audioContext.resume();
        }

        this.playChannel(currentChannel, currentChannel.currentTrack.name);
    }

    pauseAudio() {
        const currentChannel = this.getCurrentChannel();
        if (!currentChannel) return;
        this._dropPreviewHold(this.audioPlayer.currentType);

        currentChannel.audio.pause();
        currentChannel.playing = false;
    }

    stopAudio() {
        const currentChannel = this.getCurrentChannel();
        if (!currentChannel) return;
        this._dropPreviewHold(this.audioPlayer.currentType);

        currentChannel.audio.pause();
        currentChannel.audio.currentTime = 0;
        currentChannel.playing = false;
        this.updateAudioTime();
    }

    updateAudioTime() {
        const currentChannel = this.getCurrentChannel();
        if (!currentChannel || !currentChannel.currentTrack) return;

        const current = currentChannel.audio.currentTime;
        const duration = currentChannel.audio.duration || 0;

        const formatTime = (seconds) => {
            const mins = Math.floor(seconds / 60);
            const secs = Math.floor(seconds % 60);
            return `${mins}:${secs.toString().padStart(2, '0')}`;
        };

        document.getElementById('track-time').textContent =
            `${formatTime(current)} / ${formatTime(duration)}`;
    }

    updateSeekSlider() {
        const seekSlider = document.getElementById('seek-slider');
        const seekCurrentTime = document.getElementById('seek-current-time');

        if (!seekSlider || !seekCurrentTime) return;
        if (seekSlider.dataset.seeking) return; // Don't update while user is seeking

        const currentChannel = this.getCurrentChannel();
        if (!currentChannel) return;

        const current = currentChannel.audio.currentTime;
        const duration = currentChannel.audio.duration || 0;

        if (duration > 0) {
            const percent = (current / duration) * 100;
            seekSlider.value = percent;
        }

        const formatTime = (seconds) => {
            if (isNaN(seconds)) return '0:00';
            const mins = Math.floor(seconds / 60);
            const secs = Math.floor(seconds % 60);
            return `${mins}:${secs.toString().padStart(2, '0')}`;
        };

        seekCurrentTime.textContent = formatTime(current);
    }

    updateSeekDuration() {
        const seekDuration = document.getElementById('seek-duration');
        if (!seekDuration) return;

        const currentChannel = this.getCurrentChannel();
        if (!currentChannel) return;

        const duration = currentChannel.audio.duration || 0;

        const formatTime = (seconds) => {
            if (isNaN(seconds)) return '0:00';
            const mins = Math.floor(seconds / 60);
            const secs = Math.floor(seconds % 60);
            return `${mins}:${secs.toString().padStart(2, '0')}`;
        };

        seekDuration.textContent = formatTime(duration);
    }

    /**
     * External API methods for use by other components
     */

    /**
     * Play an audio file from a file path (for external components like AudioCommandEditor)
     * @param {string} filePath - Full file path to audio file
     * @param {object} params - Audio parameters (volume, pitch, pan, loop, audioType)
     */
    playExternal(filePath, params = {}) {
        if (!this.audioPlayer) {
            return;
        }

        // Get the appropriate channel based on audioType
        const audioType = params.audioType || 'bgm';
        const channel = this.getChannel(audioType);

        if (!channel) {
            return;
        }

        // Check if the same file is already loaded in this channel
        const fileUrl = this.toAudioSource(filePath);
        const isSameFile = (channel.audio.src === fileUrl) ||
                          (channel.currentTrack && channel.currentTrack.path === fileUrl);

        if (!isSameFile) {
            // Different file - load it and start from beginning
            channel.audio.pause();
            channel.audio.currentTime = 0;
            channel.audio.src = fileUrl;

            // Update current track info for this channel
            channel.currentTrack = {
                name: filePath.split('/').pop().split('\\').pop(),
                path: fileUrl,
                absolutePath: /^(file|https?|data):/i.test(filePath) ? null : filePath,
                type: audioType
            };
            channel.loopWanted = params.loop !== undefined ? !!params.loop : audioType !== 'se';
            this.loadLoopPoints(channel, channel.currentTrack);

            // Update UI if modal is open AND this is the currently displayed channel
            const modal = document.getElementById('audio-player-modal');
            if (modal && modal.style.display === 'flex' && this.audioPlayer.currentType === audioType) {
                this.updateTrackHeader(channel.currentTrack);

                // Update seek duration when metadata loads
                channel.audio.addEventListener('loadedmetadata', () => {
                    this.updateSeekDuration();
                }, { once: true });
            }
        }
        // If same file, don't reload or reset position - just update parameters and continue

        // Apply parameters (whether same file or new)
        if (params.volume !== undefined) {
            this.setChannelVolume(channel, params.volume / 100);
        }

        if (params.pitch !== undefined) {
            channel.audio.playbackRate = params.pitch / 100;
        }

        if (params.pan !== undefined && channel.panNode) {
            channel.panNode.pan.value = params.pan / 100;
        }

        // Default loop behavior: SE doesn't loop, others do
        this.setChannelLoop(channel, params.loop !== undefined ? params.loop : audioType !== 'se');

        // Resume audio context if it's suspended (required by browsers)
        if (this.audioPlayer.audioContext && this.audioPlayer.audioContext.state === 'suspended') {
            this.audioPlayer.audioContext.resume();
        }

        // Play (will resume from current position if same file)
        this.playChannel(channel, channel.currentTrack ? channel.currentTrack.name : filePath);
    }

    /**
     * Stop external playback
     * @param {string} type - Optional: specific channel type to stop ('bgm', 'bgs', 'me', 'se'). If not provided, stops all channels.
     */
    stopExternal(type = null) {
        if (!this.audioPlayer) return;
        this._dropPreviewHold(type);

        if (type) {
            // Stop specific channel
            const channel = this.getChannel(type);
            if (channel) {
                channel.audio.pause();
                channel.audio.currentTime = 0;
                channel.playing = false;
            }
        } else {
            // Stop all channels
            ['bgm', 'bgs', 'me', 'se'].forEach(channelType => {
                const channel = this.getChannel(channelType);
                if (channel) {
                    channel.audio.pause();
                    channel.audio.currentTime = 0;
                    channel.playing = false;
                }
            });
        }
    }

    /**
     * Get the audio element for a specific channel type
     */
    getChannelAudio(type) {
        const channel = this.getChannel(type);
        return channel ? channel.audio : null;
    }
}
