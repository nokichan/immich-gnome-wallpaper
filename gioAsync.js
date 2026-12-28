/* gioAsync.js
 *
 * Small wrappers for GIO asynchronous operations. Kept separate from the
 * extension so they can be tested without importing GNOME Shell.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

/** Wraps a GIO-style asynchronous call in a Promise. */
export function gioAsync(start, finish) {
    return new Promise((resolve, reject) => {
        start((source, result) => {
            try {
                resolve(finish(source, result));
            } catch (e) {
                reject(e);
            }
        });
    });
}

export function closeAsync(stream, cancellable) {
    return gioAsync(
        cb => stream.close_async(GLib.PRIORITY_DEFAULT, cancellable, cb),
        (source, result) => source.close_finish(result));
}

export async function closeQuietly(stream) {
    if (!stream)
        return;
    try {
        await closeAsync(stream, null);
    } catch (e) {
        // Preserve the original download or processing error.
    }
}

export function deleteAsync(file, cancellable, priority = GLib.PRIORITY_DEFAULT) {
    return gioAsync(
        cb => file.delete_async(priority, cancellable, cb),
        (source, result) => source.delete_finish(result));
}

export async function deleteQuietly(file, priority = GLib.PRIORITY_LOW) {
    if (!file)
        return;
    try {
        await deleteAsync(file, null, priority);
    } catch (e) {
        // The file may not exist or may already have been removed.
    }
}

export function moveAsync(source, destination, cancellable) {
    return gioAsync(
        cb => source.move_async(destination, Gio.FileCopyFlags.OVERWRITE,
            GLib.PRIORITY_DEFAULT, cancellable, null, cb),
        (file, result) => file.move_finish(result));
}

export async function writeAllBytes(output, bytes, cancellable) {
    let offset = 0;
    while (offset < bytes.get_size()) {
        // write_bytes_async() may perform a partial write. Write only the
        // remaining slice instead of accidentally duplicating earlier data.
        const remaining = GLib.Bytes.new_from_bytes(
            bytes, offset, bytes.get_size() - offset);
        const written = await gioAsync(
            cb => output.write_bytes_async(remaining, GLib.PRIORITY_DEFAULT, cancellable, cb),
            (source, result) => source.write_bytes_finish(result));
        if (written <= 0)
            throw new Error('Could not write downloaded image data');
        offset += written;
    }
}
