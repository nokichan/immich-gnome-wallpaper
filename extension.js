/* extension.js */

import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Soup from 'gi://Soup';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

import {filesToRemove} from './cacheFiles.js';
import {
    closeAsync,
    closeQuietly,
    deleteAsync,
    deleteQuietly,
    gioAsync,
    moveAsync,
    writeAllBytes,
} from './gioAsync.js';
import {shrinkSize, targetSize} from './wallpaperSize.js';

const DEBUG = false;

function _log(msg) {
    if (DEBUG) console.log(msg);
}

// Immich returns null coordinates for photos without GPS data. 0 is a valid
// coordinate, so check the type instead of truthiness.
function _hasCoordinates(exifInfo) {
    return typeof exifInfo.latitude === 'number' && typeof exifInfo.longitude === 'number';
}

function _isCancelled(e) {
    return e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

export default class ImmichWallpaperExtension extends Extension {
    enable() {
        _log('Enabling Immich Wallpaper extension');
        
        this._settings = this.getSettings();
        this._cacheDir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'immich-wallpaper']);
        this._indexFilePath = GLib.build_filenamev([this._cacheDir, 'current-index']);
        this._timeoutId = null;
        this._session = null;
        this._accessToken = null;
        this._authType = 'password';
        this._photoList = [];
        this._currentIndex = 0;
        this._notificationSource = null;
        this._notificationSourceDestroyId = null;
        this._wallpaperIdleId = null;
        this._indicator = null;
        this._currentPhotoMetadata = null;
        this._cancellable = new Gio.Cancellable();
        this._downloadCancellable = null;
        this._previousWallpaper = null;
        this._changeGeneration = 0;
        
        let dir = Gio.File.new_for_path(this._cacheDir);
        if (!dir.query_exists(null)) {
            dir.make_directory_with_parents(null);
        }
        
        // Load the current index from file
        this._loadCurrentIndex();

        this._session = new Soup.Session();
        this._createIndicator();
        this._startRotation();
        
        this._settingsChangedId = this._settings.connect('changed', (settings, key) => {
            if (key === 'show-panel-icon') {
                this._updateIndicatorVisibility();
            } else if (key === 'show-notifications' || key === 'image-quality') {
                // Applied at the next wallpaper change; no restart needed
            } else {
                this._restartRotation();
            }
        });
    }

    disable() {
        _log('Disabling Immich Wallpaper extension');
        
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        
        if (this._retryTimeoutId) {
            GLib.source_remove(this._retryTimeoutId);
            this._retryTimeoutId = null;
        }
        
        if (this._wallpaperIdleId) {
            GLib.source_remove(this._wallpaperIdleId);
            this._wallpaperIdleId = null;
        }
        
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = null;
        }
        
        if (this._session) {
            this._session.abort();
        }
        
        if (this._downloadCancellable) {
            this._downloadCancellable.cancel();
            this._downloadCancellable = null;
        }
        
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        
        if (this._notificationSourceDestroyId) {
            this._notificationSource.disconnect(this._notificationSourceDestroyId);
            this._notificationSourceDestroyId = null;
        }
        
        if (this._notificationSource) {
            this._notificationSource.destroy();
            this._notificationSource = null;
        }
        
        if (this._descriptionItem) {
            this._descriptionItem.destroy();
            this._descriptionItem = null;
        }
        
        if (this._locationItem) {
            this._locationItem.destroy();
            this._locationItem = null;
        }
        
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
        
        this._settings = null;
        this._session = null;
        this._accessToken = null;
        this._authType = 'password';
        this._photoList = [];
        this._currentIndex = 0;
        this._cacheDir = null;
        this._currentPhotoMetadata = null;
    }

    _createIndicator() {
        this._indicator = new PanelMenu.Button(0.0, 'Immich Wallpaper', false);
        
        let icon = new St.Icon({
            icon_name: 'image-x-generic-symbolic',
            style_class: 'system-status-icon',
        });
        this._indicator.add_child(icon);
        
        // Menu items
        this._descriptionItem = new PopupMenu.PopupMenuItem(_('No photo loaded'), {
            reactive: false,
            style_class: 'immich-description-item',
        });
        this._descriptionItem.label.clutter_text.set_line_wrap(true);
        this._descriptionItem.label.clutter_text.set_line_wrap_mode(0); // WORD
        this._descriptionItem.label.set_style('max-width: 300px;');
        this._indicator.menu.addMenuItem(this._descriptionItem);
        
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        
        this._locationItem = new PopupMenu.PopupMenuItem(_('No location available'));
        this._locationItem.connect('activate', () => {
            if (this._currentPhotoMetadata && this._currentPhotoMetadata.exifInfo) {
                let exif = this._currentPhotoMetadata.exifInfo;
                if (_hasCoordinates(exif)) {
                    let mapProvider = this._settings.get_string('map-provider');
                    let mapUrl = this._buildMapUrl(exif.latitude, exif.longitude, mapProvider);
                    Gio.AppInfo.launch_default_for_uri(mapUrl, null);
                }
            }
        });
        this._locationItem.setSensitive(false);
        this._indicator.menu.addMenuItem(this._locationItem);
        
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        
        // Next wallpaper button
        let nextItem = new PopupMenu.PopupMenuItem(_('Next Wallpaper'));
        nextItem.connect('activate', () => {
            this._changeWallpaper();
        });
        this._indicator.menu.addMenuItem(nextItem);
        
        this._indicator.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        
        // Settings button
        let settingsItem = new PopupMenu.PopupMenuItem(_('Settings'));
        settingsItem.connect('activate', () => {
            this.openPreferences();
        });
        this._indicator.menu.addMenuItem(settingsItem);
        
        Main.panel.addToStatusArea('immich-wallpaper', this._indicator);
        
        this._updateIndicatorVisibility();
    }

    _updateIndicatorVisibility() {
        if (this._indicator) {
            let showIcon = this._settings.get_boolean('show-panel-icon');
            this._indicator.visible = showIcon;
        }
    }

    _updateIndicatorMenu(metadata) {
        if (!this._indicator) {
            return;
        }
        
        this._currentPhotoMetadata = metadata;
        
        // Update description
        if (metadata.exifInfo && metadata.exifInfo.description) {
            this._descriptionItem.label.text = metadata.exifInfo.description;
        } else if (metadata.originalFileName) {
            this._descriptionItem.label.text = metadata.originalFileName;
        } else {
            this._descriptionItem.label.text = _('No description available');
        }
        
        // Update location
        if (metadata.exifInfo && _hasCoordinates(metadata.exifInfo)) {
            let locationText = this._buildLocationText(metadata.exifInfo);
            if (locationText) {
                this._locationItem.label.text = `📍 ${locationText}`;
                this._locationItem.setSensitive(true);
            } else {
                this._locationItem.label.text = _('No location available');
                this._locationItem.setSensitive(false);
            }
        } else {
            this._locationItem.label.text = _('No location available');
            this._locationItem.setSensitive(false);
        }
    }

    _startRotation() {
        this._authenticate((success, errorMessage) => {
            if (success) {
                this._fetchPhotoList(() => {
                    this._changeWallpaper();
                    this._scheduleNextChange();
                });
            } else {
                _log(`Immich Wallpaper: Authentication failed - ${errorMessage || 'Unknown error'}`);
                // Schedule a retry after 5 minutes
                this._scheduleRetry();
            }
        });
    }

    _scheduleRetry() {
        if (this._retryTimeoutId) {
            GLib.source_remove(this._retryTimeoutId);
            this._retryTimeoutId = null;
        }
        
        // Retry after 5 minutes
        this._retryTimeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 300, () => {
            this._retryTimeoutId = null;
            _log('Immich Wallpaper: Retrying authentication...');
            this._startRotation();
            return GLib.SOURCE_REMOVE;
        });
    }

    _restartRotation() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        
        this._accessToken = null;
        this._authType = 'password';
        this._photoList = [];
        this._currentIndex = 0;
        
        this._startRotation();
    }

    _addAuthHeader(headers, token) {
        if (this._authType === 'api-key') {
            headers.append('x-api-key', token);
        } else {
            headers.append('Authorization', `Bearer ${token}`);
        }
    }

    _authenticate(callback) {
        let serverUrl = this._settings.get_string('server-url');
        let authType = this._settings.get_string('auth-type');
        this._authType = authType;
        
        if (!serverUrl) {
            _log('Immich Wallpaper: Missing server URL');
            callback(false, 'Missing server URL');
            return;
        }

        if (serverUrl.endsWith('/')) {
            serverUrl = serverUrl.slice(0, -1);
        }

        // API Key authentication
        if (authType === 'api-key') {
            let apiKey = this._settings.get_string('api-key');
            if (!apiKey) {
                _log('Immich Wallpaper: Missing API key');
                callback(false, 'Missing API key');
                return;
            }

            // Verify API key by calling user endpoint
            let testUrl = `${serverUrl}/api/users/me`;
            let testMessage;
            try {
                testMessage = Soup.Message.new('GET', testUrl);
                testMessage.get_request_headers().append('x-api-key', apiKey);
            } catch (e) {
                _log(`Immich Wallpaper: Error creating request: ${e}`);
                callback(false, 'Invalid server URL format');
                return;
            }

            this._session.send_and_read_async(
                testMessage,
                GLib.PRIORITY_DEFAULT,
                null,
                (session, result) => {
                    try {
                        let bytes = session.send_and_read_finish(result);
                        let status = testMessage.get_status();

                        if (status === 200) {
                            this._accessToken = apiKey;
                            _log('Immich Wallpaper: API key authentication successful');
                            callback(true, null);
                        } else if (status === 401) {
                            _log('Immich Wallpaper: Invalid API key');
                            callback(false, 'Invalid API key');
                        } else if (status === 0) {
                            _log('Immich Wallpaper: Could not connect to server');
                            callback(false, 'Could not connect to server');
                        } else {
                            _log(`Immich Wallpaper: API key verification failed with status ${status}`);
                            callback(false, `Server error (status ${status})`);
                        }
                    } catch (e) {
                        _log(`Immich Wallpaper: Error verifying API key: ${e}`);
                        callback(false, `Connection error: ${e.message || e}`);
                    }
                }
            );
            return;
        }

        // Password authentication
        let email = this._settings.get_string('email');
        let password = this._settings.get_string('password');
        
        if (!email || !password) {
            _log('Immich Wallpaper: Missing email or password');
            callback(false, 'Missing email or password');
            return;
        }
        
        let authUrl = `${serverUrl}/api/auth/login`;
        let message;
        
        try {
            message = Soup.Message.new('POST', authUrl);
            if (!message) {
                _log('Immich Wallpaper: Invalid server URL');
                callback(false, 'Invalid server URL');
                return;
            }
        } catch (e) {
            _log(`Immich Wallpaper: Error creating request: ${e}`);
            callback(false, 'Invalid server URL format');
            return;
        }
        
        let requestBody = JSON.stringify({
            email: email,
            password: password
        });
        
        message.set_request_body_from_bytes(
            'application/json',
            new GLib.Bytes(requestBody)
        );
        
        this._session.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            null,
            (session, result) => {
                try {
                    let bytes = session.send_and_read_finish(result);
                    let data = bytes.get_data();
                    
                    if (!data || data.length === 0) {
                        _log('Immich Wallpaper: Empty response from server');
                        callback(false, 'Empty response from server');
                        return;
                    }
                    
                    let responseText = new TextDecoder().decode(data);
                    let status = message.get_status();
                    
                    if (status === 201 || status === 200) {
                        let response;
                        try {
                            response = JSON.parse(responseText);
                        } catch (parseError) {
                            _log(`Immich Wallpaper: Invalid JSON response: ${parseError}`);
                            callback(false, 'Invalid response from server');
                            return;
                        }
                        
                        if (!response.accessToken) {
                            _log('Immich Wallpaper: No access token in response');
                            callback(false, 'No access token received');
                            return;
                        }
                        
                        this._accessToken = response.accessToken;
                        _log('Immich Wallpaper: Password authentication successful');
                        callback(true, null);
                    } else if (status === 401) {
                        _log('Immich Wallpaper: Invalid credentials');
                        callback(false, 'Invalid email or password');
                    } else if (status === 0) {
                        _log('Immich Wallpaper: Could not connect to server');
                        callback(false, 'Could not connect to server');
                    } else {
                        _log(`Immich Wallpaper: Auth failed with status ${status}`);
                        callback(false, `Server error (status ${status})`);
                    }
                } catch (e) {
                    _log(`Immich Wallpaper: Error during authentication: ${e}`);
                    callback(false, `Connection error: ${e.message || e}`);
                }
            }
        );
    }

    _fetchPhotoList(callback) {
        let serverUrl = this._settings.get_string('server-url');
        _log(`Immich Wallpaper: Server URL from settings: ${serverUrl}`);
        
        if (serverUrl.endsWith('/')) {
            serverUrl = serverUrl.slice(0, -1);
        }
        
        let albumId = this._settings.get_string('album-id');
        let apiUrl = `${serverUrl}/api/search/random`;
        
        _log(`Immich Wallpaper: API URL: ${apiUrl}`);
        
        let requestBody = {
            type: 'IMAGE',
            size: 100,
        };
        
        if (albumId && albumId.trim() !== '') {
            requestBody.albumIds = [albumId.trim()];
            _log(`Immich Wallpaper: Fetching random photos from album ${albumId}`);
        } else {
            _log(`Immich Wallpaper: Fetching random photos from all albums`);
        }
        
        let message = Soup.Message.new('POST', apiUrl);
        let headers = message.get_request_headers();
        this._addAuthHeader(headers, this._accessToken);
        headers.append('Content-Type', 'application/json');
        
        message.set_request_body_from_bytes(
            'application/json',
            new GLib.Bytes(JSON.stringify(requestBody))
        );
        
        this._session.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            null,
            (session, result) => {
                try {
                    let bytes = session.send_and_read_finish(result);
                    let data = bytes.get_data();
                    let responseText = new TextDecoder().decode(data);
                    
                    if (message.get_status() === 200) {
                        let response = JSON.parse(responseText);
                        if (Array.isArray(response)) {
                            this._photoList = response.filter(asset => asset.type === 'IMAGE');
                        } else {
                            _log(`Immich Wallpaper: Unexpected response format`);
                            this._photoList = [];
                        }
                        
                        _log(`Immich Wallpaper: Fetched ${this._photoList.length} photos`);
                        
                        if (this._photoList.length > 0) {
                            this._validateCurrentIndex();
                            callback();
                        } else {
                            _log('Immich Wallpaper: No photos available');
                        }
                    } else {
                        _log(`Immich Wallpaper: Failed to fetch photos with status ${message.get_status()}`);
                        _log(`Immich Wallpaper: Response: ${responseText.substring(0, 200)}`);
                    }
                } catch (e) {
                    _log(`Immich Wallpaper: Error fetching photos: ${e}`);
                }
            }
        );
    }

    _changeWallpaper() {
        if (this._photoList.length === 0) {
            _log('Immich Wallpaper: No photos available');
            return;
        }

        let photo = this._photoList[this._currentIndex];
        // Select next wallpaper randomly
        this._currentIndex = Math.floor(this._getRandomInRange(0, this._photoList.length));
        this._saveCurrentIndex();
        
        // Cancel any in-flight wallpaper download before starting a new one so
        // superseded transfers do not waste bandwidth or collide on cache files.
        if (this._downloadCancellable)
            this._downloadCancellable.cancel();
        const downloadCancellable = new Gio.Cancellable();
        this._downloadCancellable = downloadCancellable;

        // A newer change started while this one was downloading wins; it
        // must not be overwritten, and its download must not be pruned.
        const generation = ++this._changeGeneration;
        this._downloadPhoto(photo, generation, downloadCancellable).then((filepath) => {
            if (!this._settings || !this._cancellable || this._cancellable.is_cancelled()) {
                if (filepath && filepath !== this._previousWallpaper)
                    deleteQuietly(Gio.File.new_for_path(filepath));
                return;
            }
            if (filepath && generation !== this._changeGeneration) {
                // Outdated: drop the photo unless it is the one on screen.
                if (filepath !== this._previousWallpaper)
                    deleteQuietly(Gio.File.new_for_path(filepath));
                return;
            }
            if (filepath) {
                this._setWallpaper(filepath, generation);
                
                // Always fetch metadata for the panel indicator
                // and show notification if location is enabled
                this._fetchPhotoMetadata(photo);
            }
        }).catch(e => {
            console.error(`Immich Wallpaper: Unexpected download error: ${e}`);
        });
    }

    _getRandomInRange(min, max) {
        return Math.random() * (max - min) + min;
    }

    async _loadCurrentIndex() {
        let file = Gio.File.new_for_path(this._indexFilePath);
        if (!file.query_exists(null)) {
            return;
        }
        
        file.load_contents_async(null, (file, result) => {
            try {
                let [success, contents] = file.load_contents_finish(result);
                if (success) {
                    let index = parseInt(new TextDecoder().decode(contents));
                    if (!isNaN(index) && index >= 0) {
                        this._currentIndex = index;
                        _log(`Immich Wallpaper: Loaded index ${index} from file`);
                    }
                }
            } catch (e) {
                _log(`Immich Wallpaper: Error loading index from file: ${e}`);
            }
        });
    }

    _validateCurrentIndex() {
        // Ensure current index is within valid range
        if (this._photoList.length > 0 && this._currentIndex >= this._photoList.length) {
            this._currentIndex = 0;
            this._saveCurrentIndex();
            _log('Immich Wallpaper: Index out of range, reset to 0');
        }
    }

    _saveCurrentIndex() {
        try {
            let file = Gio.File.new_for_path(this._indexFilePath);
            let contents = this._currentIndex.toString();
            file.replace_contents(
                new TextEncoder().encode(contents),
                null,
                false,
                Gio.FileCreateFlags.REPLACE_DESTINATION,
                null
            );
        } catch (e) {
            _log(`Immich Wallpaper: Error saving index to file: ${e}`);
        }
    }

    async _streamToFile(session, message, downloadFile, cancellable) {
        let input = null;
        let output = null;
        let totalBytes = 0;

        try {
            // send_async() finishes after the response headers arrive. Read the
            // body in chunks instead of buffering the whole photo in memory.
            input = await gioAsync(
                cb => session.send_async(
                    message, GLib.PRIORITY_DEFAULT, cancellable, cb),
                (source, result) => source.send_finish(result));

            if (!input)
                throw new Error('Could not connect to the Immich server');

            if (message.get_status() !== 200) {
                _log(`Immich Wallpaper: Failed to download photo with status ${message.get_status()}`);
                return false;
            }

            output = await gioAsync(
                cb => downloadFile.replace_async(
                    null, false, Gio.FileCreateFlags.NONE,
                    GLib.PRIORITY_DEFAULT, cancellable, cb),
                (source, result) => source.replace_finish(result));

            for (;;) {
                const bytes = await gioAsync(
                    cb => input.read_bytes_async(
                        256 * 1024, GLib.PRIORITY_DEFAULT, cancellable, cb),
                    (source, result) => source.read_bytes_finish(result));
                if (bytes.get_size() === 0)
                    break;
                await writeAllBytes(output, bytes, cancellable);
                totalBytes += bytes.get_size();
            }

            await closeAsync(output, cancellable);
            output = null;
            await closeAsync(input, cancellable);
            input = null;

            if (totalBytes === 0) {
                _log('Immich Wallpaper: Downloaded empty photo response');
                return false;
            }

            return true;
        } catch (e) {
            if (!_isCancelled(e))
                _log(`Immich Wallpaper: Error downloading photo: ${e}`);
            return false;
        } finally {
            await closeQuietly(output);
            await closeQuietly(input);
        }
    }

    async _downloadPhoto(photo, generation, cancellable) {
        const session = this._session;
        const settings = this._settings;
        const cacheDir = this._cacheDir;
        if (!session || !settings || !cacheDir || !cancellable || cancellable.is_cancelled())
            return null;

        let serverUrl = settings.get_string('server-url');
        if (serverUrl.endsWith('/')) {
            serverUrl = serverUrl.slice(0, -1);
        }
        let quality = settings.get_string('image-quality');
        let photoUrl;
        if (quality === 'original') {
            photoUrl = `${serverUrl}/api/assets/${photo.id}/original`;
        } else {
            photoUrl = `${serverUrl}/api/assets/${photo.id}/thumbnail?size=preview`;
        }

        let message;
        try {
            message = Soup.Message.new('GET', photoUrl);
            if (!message)
                throw new Error(`Invalid photo URL: ${photoUrl}`);
            let headers = message.get_request_headers();
            this._addAuthHeader(headers, this._accessToken);
        } catch (e) {
            _log(`Immich Wallpaper: Error creating download request: ${e}`);
            return null;
        }

        const filename = `${photo.id}.jpg`;
        const filepath = GLib.build_filenamev([cacheDir, filename]);
        const downloadPath = `${filepath}.${generation}.part`;
        const downloadFile = Gio.File.new_for_path(downloadPath);

        const downloaded = await this._streamToFile(
            session, message, downloadFile, cancellable);

        if (!downloaded || cancellable.is_cancelled()) {
            // Do not expose a partial download as a wallpaper. Cleanup uses no
            // cancellable so cancelling or disabling still removes the file.
            await deleteQuietly(downloadFile);
            return null;
        }

        _log(`Immich Wallpaper: Downloaded ${filename}`);

        try {
            const path = await this._fitToScreen(downloadPath, filepath, cancellable);
            if (cancellable.is_cancelled()) {
                await deleteQuietly(downloadFile);
                return null;
            }
            return path;
        } catch (e) {
            if (_isCancelled(e) || cancellable.is_cancelled()) {
                await deleteQuietly(downloadFile);
                return null;
            }

            // Fall back to the photo as downloaded, as before, but do not
            // block Shell while moving it into the cache.
            console.warn(`Immich Wallpaper: Could not shrink ${filename}: ${e}`);
            try {
                await moveAsync(
                    downloadFile, Gio.File.new_for_path(filepath), cancellable);
                return cancellable.is_cancelled() ? null : filepath;
            } catch (moveError) {
                await deleteQuietly(downloadFile);
                if (!_isCancelled(moveError))
                    console.error(`Immich Wallpaper: Could not save ${filename}: ${moveError}`);
                return null;
            }
        }
    }

    // Size of every monitor in physical pixels. The stage view framebuffers
    // have the real pixel size with fractional and with integer scaling.
    _screens() {
        try {
            return global.stage.peek_stage_views().map(view => {
                const framebuffer = view.get_framebuffer();
                return {width: framebuffer.get_width(), height: framebuffer.get_height()};
            });
        } catch (e) {
            // No screen size means the photo is used as downloaded.
            console.warn(`Immich Wallpaper: Could not read the monitor sizes: ${e}`);
            return [];
        }
    }

    // Area all monitors span together. Logical size times the largest scale
    // may be a bit too large with integer scaling, which only means the photo
    // is shrunk less.
    _desktop() {
        const display = global.display;
        const [width, height] = display.get_size();
        let scale = 1;
        for (let i = 0; i < display.get_n_monitors(); i++)
            scale = Math.max(scale, display.get_monitor_scale(i));
        return {width: Math.round(width * scale), height: Math.round(height * scale)};
    }

    // Original photos are often 20+ megapixels. GNOME Shell uploads the whole
    // image as a GPU texture (about 4 bytes per pixel, so ~100 MB for a 26 MP
    // photo) and keeps old ones around for a while after each change. Shrink
    // the photo to the smallest size that still covers the screens, so it looks
    // the same but costs a fraction of the video memory.
    async _fitToScreen(downloadPath, filepath, cancellable) {
        const download = Gio.File.new_for_path(downloadPath);
        const keepOriginal = async () => {
            await moveAsync(download, Gio.File.new_for_path(filepath), cancellable);
            return filepath;
        };

        const target = targetSize(this._settings.get_string('picture-options'), this._screens(), this._desktop());
        const [format, width, height] = await gioAsync(
            cb => GdkPixbuf.Pixbuf.get_file_info_async(downloadPath, cancellable, cb),
            (_source, result) => GdkPixbuf.Pixbuf.get_file_info_finish(result));
        // Only JPEG photos are shrunk: they are saved as JPEG again without
        // losing anything they had. PNG, WebP and others may have
        // transparency, so they are used as downloaded.
        let size = format?.get_name() === 'jpeg' ? shrinkSize(width, height, target) : null;
        if (!size)
            return keepOriginal();

        let pixbuf = await this._loadScaled(download, size, cancellable);

        // EXIF orientation is applied after loading. A photo stored sideways
        // swaps width and height, so size it again for the turned photo.
        if (['5', '6', '7', '8'].includes(pixbuf.get_option('orientation'))) {
            const rotated = shrinkSize(height, width, target);
            if (!rotated)
                return keepOriginal();
            if (rotated.width !== size.height || rotated.height !== size.width) {
                size = {width: rotated.height, height: rotated.width};
                pixbuf = await this._loadScaled(download, size, cancellable);
            }
        }
        const iccProfile = pixbuf.get_option('icc-profile');
        pixbuf = pixbuf.apply_embedded_orientation();

        // Newer gdk-pixbuf (glycin) already converts the pixels to sRGB and
        // has no profile here. Older versions keep the original pixels and
        // hand out the profile, so it is written back to keep the colors.
        const keys = ['quality'];
        const values = ['95'];
        if (iccProfile) {
            keys.push('icc-profile');
            values.push(iccProfile);
        }

        const scaledFile = Gio.File.new_for_path(`${downloadPath}.scaled.part`);
        let output = null;
        let moved = false;
        try {
            output = await gioAsync(
                cb => scaledFile.replace_async(
                    null, false, Gio.FileCreateFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable, cb),
                (file, result) => file.replace_finish(result));
            await gioAsync(
                cb => pixbuf.save_to_streamv_async(output, 'jpeg', keys, values, cancellable, cb),
                (_source, result) => GdkPixbuf.Pixbuf.save_to_stream_finish(result));
            await closeAsync(output, cancellable);
            output = null;
            await moveAsync(scaledFile, Gio.File.new_for_path(filepath), cancellable);
            moved = true;
        } finally {
            await closeQuietly(output);
            if (!moved)
                await deleteQuietly(scaledFile);
        }
        await deleteQuietly(download, GLib.PRIORITY_DEFAULT);

        _log(`Immich Wallpaper: Scaled ${width}x${height} to ${pixbuf.get_width()}x${pixbuf.get_height()}`);
        return filepath;
    }

    async _loadScaled(file, size, cancellable) {
        const stream = await gioAsync(
            cb => file.read_async(GLib.PRIORITY_DEFAULT, cancellable, cb),
            (source, result) => source.read_finish(result));
        try {
            return await gioAsync(
                cb => GdkPixbuf.Pixbuf.new_from_stream_at_scale_async(
                    stream, size.width, size.height, true, cancellable, cb),
                (_source, result) => GdkPixbuf.Pixbuf.new_from_stream_finish(result));
        } finally {
            await closeQuietly(stream);
        }
    }

    // Only the current and the previous wallpaper are still needed; GNOME may
    // still be fading out the previous one. Everything else, including
    // unfinished downloads, is removed so the cache does not grow forever.
    // The cleanup stops as soon as another change starts, so it never removes
    // that change's download.
    async _pruneCache(keep, generation) {
        const cancellable = this._cancellable;
        const dir = Gio.File.new_for_path(this._cacheDir);
        const current = () => generation === this._changeGeneration && !cancellable.is_cancelled();
        try {
            const enumerator = await gioAsync(
                cb => dir.enumerate_children_async('standard::name', Gio.FileQueryInfoFlags.NONE,
                    GLib.PRIORITY_LOW, cancellable, cb),
                (source, result) => source.enumerate_children_finish(result));
            const names = [];
            for (;;) {
                const infos = await gioAsync(
                    cb => enumerator.next_files_async(50, GLib.PRIORITY_LOW, cancellable, cb),
                    (source, result) => source.next_files_finish(result));
                if (infos.length === 0)
                    break;
                names.push(...infos.map(info => info.get_name()));
            }
            enumerator.close(null);

            for (const name of filesToRemove(names, keep)) {
                if (!current())
                    return;
                await deleteAsync(dir.get_child(name), cancellable, GLib.PRIORITY_LOW);
            }
        } catch (e) {
            if (!_isCancelled(e))
                console.error(`Immich Wallpaper: Could not clean the cache: ${e}`);
        }
    }

    _setWallpaper(filepath, generation) {
        if (this._wallpaperIdleId) {
            GLib.source_remove(this._wallpaperIdleId);
            this._wallpaperIdleId = null;
        }

        this._wallpaperIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._wallpaperIdleId = null;
            try {
                let backgroundSettings = new Gio.Settings({
                    schema: 'org.gnome.desktop.background'
                });
                
                let pictureOptions = this._settings.get_string('picture-options');
                let backgroundColor = this._settings.get_string('background-color');
                let uri = `file://${filepath}`;
                
                backgroundSettings.set_string('picture-uri', uri);
                backgroundSettings.set_string('picture-uri-dark', uri);
                backgroundSettings.set_string('picture-options', pictureOptions);
                backgroundSettings.set_string('primary-color', backgroundColor);
                
                _log(`Immich Wallpaper: Set wallpaper to ${filepath}`);
                
                const keep = [GLib.path_get_basename(filepath)];
                if (this._previousWallpaper)
                    keep.push(GLib.path_get_basename(this._previousWallpaper));
                this._previousWallpaper = filepath;
                this._pruneCache(keep, generation);
                _log(`Immich Wallpaper: Picture options: ${pictureOptions}`);
                _log(`Immich Wallpaper: Background color: ${backgroundColor}`);
            } catch (e) {
                _log(`Immich Wallpaper: Error setting wallpaper: ${e}`);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _fetchPhotoMetadata(photo) {
        let serverUrl = this._settings.get_string('server-url');
        if (serverUrl.endsWith('/')) {
            serverUrl = serverUrl.slice(0, -1);
        }
        
        let metadataUrl = `${serverUrl}/api/assets/${photo.id}`;
        let message = Soup.Message.new('GET', metadataUrl);
        let headers = message.get_request_headers();
        this._addAuthHeader(headers, this._accessToken);
        
        this._session.send_and_read_async(
            message,
            GLib.PRIORITY_DEFAULT,
            null,
            (session, result) => {
                try {
                    let bytes = session.send_and_read_finish(result);
                    
                    if (message.get_status() === 200) {
                        let data = bytes.get_data();
                        let responseText = new TextDecoder().decode(data);
                        let metadata = JSON.parse(responseText);
                        
                        // Update panel indicator menu
                        this._updateIndicatorMenu(metadata);
                        
                        // Show notification if notifications are enabled
                        if (this._settings.get_boolean('show-notifications') && metadata.exifInfo) {
                            this._showLocationNotification(metadata.exifInfo);
                        }
                    }
                } catch (e) {
                    _log(`Immich Wallpaper: Error fetching metadata: ${e}`);
                }
            }
        );
    }

    _showLocationNotification(exifInfo) {
        // Check if we have location data
        if (!_hasCoordinates(exifInfo)) {
            return;
        }
        
        let locationText = this._buildLocationText(exifInfo);
        if (!locationText) {
            return;
        }
        
        // Create notification source if it doesn't exist
        if (!this._notificationSource) {
            this._notificationSource = new MessageTray.Source({
                title: 'Immich Wallpaper',
                iconName: 'image-x-generic-symbolic'
            });
            this._notificationSourceDestroyId = this._notificationSource.connect('destroy', () => {
                this._notificationSource = null;
                this._notificationSourceDestroyId = null;
            });
            Main.messageTray.add(this._notificationSource);
        }
        
        // Create notification
        let notification = new MessageTray.Notification({
            source: this._notificationSource,
            title: _('Photo Location'),
            body: locationText,
            isTransient: true
        });
        
        // Add action to open map
        let mapProvider = this._settings.get_string('map-provider');
        let mapUrl = this._buildMapUrl(exifInfo.latitude, exifInfo.longitude, mapProvider);
        
        notification.addAction(_('Open in Map'), () => {
            Gio.AppInfo.launch_default_for_uri(mapUrl, null);
        });
        
        this._notificationSource.addNotification(notification);
    }

    _buildLocationText(exifInfo) {
        let parts = [];
        
        if (exifInfo.city) {
            parts.push(exifInfo.city);
        }
        if (exifInfo.state) {
            parts.push(exifInfo.state);
        }
        if (exifInfo.country) {
            parts.push(exifInfo.country);
        }
        
        if (parts.length > 0) {
            return parts.join(', ');
        }
        
        // Fallback to coordinates if no location names available
        return `${exifInfo.latitude.toFixed(4)}, ${exifInfo.longitude.toFixed(4)}`;
    }

    _buildMapUrl(latitude, longitude, provider) {
        if (provider === 'googlemaps') {
            return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`;
        } else {
            // OpenStreetMap
            return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}&zoom=15`;
        }
    }

    _scheduleNextChange() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = null;
        }
        
        let interval = this._settings.get_int('change-interval');
        
        this._timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, interval, () => {
            this._changeWallpaper();
            return GLib.SOURCE_CONTINUE;
        });
    }
}
