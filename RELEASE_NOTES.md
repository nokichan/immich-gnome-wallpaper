# Immich Wallpaper v1.7 - Performance and bug fixes

## New Features and Improvements

- JPEG wallpapers are downscaled to the screen size and old cache files are pruned, reducing GNOME Shell memory use and keeping the cache small (#15)
- Fixed the panel menu and notification for photos without GPS data or coordinates (#16)
- API key permissions required by the extension are now documented in README and CONFIG_EXAMPLE (#13)

## Compatibility

- GNOME Shell 45 support has been deprecated; GNOME Shell 46–51 are supported

---

# Immich Wallpaper v1.3 - Immich 3.0 Compatibility

## Bug Fixes

- **Immich 3.0 API compatibility**: Migrated from deprecated `GET /api/assets/random` to `POST /api/search/random` endpoint, fixing photo fetching on Immich server 3.0+

## Technical Improvements

- Album filtering now uses `albumIds` in the request body instead of a separate API endpoint

---

# Immich Wallpaper v1.2 - Async File Operations

## 🔧 Technical Improvements

- **Async file reading**: Changed from synchronous `load_contents()` to asynchronous `load_contents_async()` for loading the current index file, improving performance and preventing blocking in the GNOME Shell process

---

# Immich Wallpaper v1.1 - Random Selection & Persistence

## 🎲 New Features (thanks [inktveer](https://github.com/inktveer) !)

- **True random wallpaper selection**: Photos are now selected randomly instead of sequentially 
- **Persistent index**: The current photo index is now saved to disk, preventing reset after system suspend/resume
- **Improved index validation**: Added bounds checking to prevent out-of-range errors when photo list changes

## 🐛 Bug Fixes

- Fixed wallpaper rotation always following the same sequential order
- Fixed index reset issue when system enters sleep mode
- Added proper validation when photo list is updated

## 🔧 Technical Improvements

- Index is now stored in `~/.cache/immich-wallpaper/current-index`
- Added `_validateCurrentIndex()` method for range checking
- Improved error handling in file operations
- Better state management across enable/disable cycles

---

# Immich Wallpaper v1.0 - Initial Release

A GNOME Shell extension that automatically sets your desktop wallpaper using photos from your Immich server.

## ✨ Features

- 🖼️ **Automatic wallpaper rotation** from your Immich server
- 🎨 **Picture display options**: zoom, centered, scaled, stretched, spanned, wallpaper
- 📁 **Album selection**: Choose specific albums or use all photos
- 🔄 **Random rotation**: Photos are displayed in random order
- ⏱️ **Configurable interval**: Set rotation from 60 seconds to 24 hours
- 🔐 **Secure authentication**: Uses Bearer token authentication
- 💾 **Local caching**: Photos are cached for better performance
- 🌍 **Multilingual**: English, Spanish, and Catalan

## 📋 Requirements

- GNOME Shell 45 or higher
- An Immich server (self-hosted photo management)
- Immich credentials (email and password)

## 📦 Installation

### From Release

1. Download `immich-wallpaper@nokichan.github.io.zip` from this release
2. Install the extension:
   ```bash
   gnome-extensions install immich-wallpaper@nokichan.github.io.zip
   ```
3. Restart GNOME Shell (Log out/in on Wayland, or Alt+F2 → r on Xorg)
4. Enable the extension

### Configuration

1. Open **Extensions** application or run:
   ```bash
   gnome-extensions prefs immich-wallpaper@nokichan.github.io
   ```
2. Enter your Immich server URL, email, and password
3. Configure your preferences (interval, picture options, album selection)

## 🔗 Links

- **Repository**: https://github.com/nokichan/immich-gnome-wallpaper
- **Immich Project**: https://immich.app/
- **Report Issues**: https://github.com/nokichan/immich-gnome-wallpaper/issues

## 📝 Technical Details

- Modern ES6 modules syntax
- Compatible with GNOME Shell 45-49
- Support for Xorg and Wayland
- Uses Immich REST API with Bearer token authentication
- Callback-based async operations for better stability

## 🙏 Credits

- Integration with [Immich](https://immich.app/) - Self-hosted photo and video backup solution
- Built for the GNOME community

## 📄 License

GPL-3.0-or-later
