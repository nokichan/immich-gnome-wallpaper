/* cacheFiles.js
 *
 * Decides which files in the wallpaper cache can be removed. Kept free of
 * GNOME Shell imports so it can be unit tested with plain gjs.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/**
 * Files to delete from the cache: every photo except the ones still in use,
 * and every unfinished download.
 *
 * Only call this while no wallpaper change is in flight, otherwise the
 * download of that change would be removed.
 *
 * @param {string[]} names file names in the cache directory
 * @param {string[]} keep photo file names that are still in use
 * @returns {string[]}
 */
export function filesToRemove(names, keep) {
    return names.filter(name =>
        name.endsWith('.part') || (name.endsWith('.jpg') && !keep.includes(name)));
}
