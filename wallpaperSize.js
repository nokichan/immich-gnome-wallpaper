/* wallpaperSize.js
 *
 * Pure helpers that decide how large a wallpaper needs to be. Kept free of
 * GNOME Shell imports so they can be unit tested with plain gjs.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

// Picture options whose rendering only depends on the screen size. The others
// ('centered', 'wallpaper', 'none') show the photo at its native size, so
// shrinking it would change what the user sees.
const SCALING_OPTIONS = ['zoom', 'scaled', 'stretched', 'spanned'];

/**
 * Pixel size the wallpaper has to cover.
 *
 * @param {string} pictureOptions value of the picture-options setting
 * @param {{width: number, height: number}[]} screens size of every monitor in
 *   physical pixels
 * @param {{width: number, height: number}} desktop size of the area all
 *   monitors span together, in physical pixels
 * @returns {{width: number, height: number, fit: string} | null} null when
 *   the photo must keep its size. fit is 'contain' when the whole photo has
 *   to fit inside, 'cover' when it has to fill the area.
 */
export function targetSize(pictureOptions, screens, desktop) {
    if (!SCALING_OPTIONS.includes(pictureOptions) || screens.length === 0)
        return null;

    if (pictureOptions === 'spanned')
        return {width: desktop.width, height: desktop.height, fit: 'cover'};

    // One background image is shared by all monitors, so it has to be large
    // enough for the widest and for the tallest of them.
    // 'scaled' shows the whole photo inside the screen, the others fill it.
    return {
        width: Math.max(...screens.map(s => s.width)),
        height: Math.max(...screens.map(s => s.height)),
        fit: pictureOptions === 'scaled' ? 'contain' : 'cover',
    };
}

/**
 * Smallest size with the photo's aspect ratio that still looks sharp for the
 * target: it fills the target for 'cover' and fits inside it for 'contain'.
 *
 * @returns {{width: number, height: number} | null} null when the photo is
 *   already small enough
 */
export function shrinkSize(width, height, target) {
    if (!target)
        return null;

    const pick = target.fit === 'contain' ? Math.min : Math.max;
    const scale = pick(target.width / width, target.height / height);
    if (scale >= 1)
        return null;

    return {
        width: Math.round(width * scale),
        height: Math.round(height * scale),
    };
}
