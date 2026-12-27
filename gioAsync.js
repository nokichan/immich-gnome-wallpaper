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
export function _async(start, finish) {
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

export function _closeAsync(stream, cancellable) {
    return _async(
        cb => stream.close_async(GLib.PRIORITY_DEFAULT, cancellable, cb),
        (source, result) => source.close_finish(result));
}

export async function _closeQuietly(stream) {
    if (!stream)
        return;
    try {
        await _closeAsync(stream, null);
    } catch (e) {
        // Preserve the original download or processing error.
    }
}

export function _moveAsync(source, destination, cancellable) {
    return _async(
        cb => source.move_async(destination, Gio.FileCopyFlags.OVERWRITE,
            GLib.PRIORITY_DEFAULT, cancellable, null, cb),
        (file, result) => file.move_finish(result));
}

export async function _writeAllBytes(output, bytes, cancellable) {
    let offset = 0;
    while (offset < bytes.get_size()) {
        // write_bytes_async() may perform a partial write. Write only the
        // remaining slice instead of accidentally duplicating earlier data.
        const remaining = GLib.Bytes.new_from_bytes(
            bytes, offset, bytes.get_size() - offset);
        const written = await _async(
            cb => output.write_bytes_async(remaining, GLib.PRIORITY_DEFAULT, cancellable, cb),
            (source, result) => source.write_bytes_finish(result));
        if (written <= 0)
            throw new Error('Could not write downloaded image data');
        offset += written;
    }
}
