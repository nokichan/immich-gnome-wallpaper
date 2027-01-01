/* test-gio-async.js
 *
 * Tests for the asynchronous GIO helpers used by the extension.
 *
 * Run with:  gjs -m tests/test-gio-async.js
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import System from 'system';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';

import {
    closeQuietly,
    deleteAsync,
    deleteQuietly,
    gioAsync,
    moveAsync,
    writeAllBytes,
} from '../gioAsync.js';

let failures = 0;

function check(condition, message) {
    if (condition) {
        print(`ok - ${message}`);
    } else {
        printerr(`not ok - ${message}`);
        failures++;
    }
}

function decode(bytes) {
    return new TextDecoder().decode(bytes.get_data());
}

async function testMove() {
    const directoryPath = GLib.build_filenamev([
        GLib.get_tmp_dir(), `immich-gio-async-${GLib.uuid_string_random()}`,
    ]);
    const directory = Gio.File.new_for_path(directoryPath);
    directory.make_directory_with_parents(null);
    const sourcePath = GLib.build_filenamev([directoryPath, 'source.jpg']);
    const destinationPath = GLib.build_filenamev([directoryPath, 'destination.jpg']);
    const source = Gio.File.new_for_path(sourcePath);
    const destination = Gio.File.new_for_path(destinationPath);

    try {
        source.replace_contents(
            new TextEncoder().encode('move me'), null, false,
            Gio.FileCreateFlags.NONE, null);
        await moveAsync(source, destination, null);

        check(!source.query_exists(null), 'moveAsync removes the source');
        check(destination.query_exists(null), 'moveAsync creates the destination');
        const [ok, contents] = destination.load_contents(null);
        check(ok && decode(new GLib.Bytes(contents)) === 'move me',
            'moveAsync preserves the file contents');

        await deleteAsync(destination, null);
        check(!destination.query_exists(null), 'deleteAsync removes an existing file');

        await deleteQuietly(destination);
        await deleteQuietly(null);
        check(true, 'deleteQuietly ignores missing files and null');
    } finally {
        for (const file of [source, destination]) {
            if (file.query_exists(null))
                file.delete(null);
        }
        if (directory.query_exists(null))
            directory.delete(null);
    }
}

async function testPartialWrites() {
    const input = new GLib.Bytes(new TextEncoder().encode('abcdefghij'));
    const chunks = [];
    const output = {
        write_bytes_async(bytes, priority, cancellable, callback) {
            const count = Math.min(3, bytes.get_size());
            const part = GLib.Bytes.new_from_bytes(bytes, 0, count);
            chunks.push(decode(part));
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                callback(output, count);
                return GLib.SOURCE_REMOVE;
            });
        },
        write_bytes_finish(result) {
            return result;
        },
    };

    await writeAllBytes(output, input, null);
    check(chunks.join('') === 'abcdefghij',
        'writeAllBytes preserves all bytes across partial writes');
    check(chunks.length > 1, 'the partial-write test exercises multiple writes');
}

async function testErrorPaths() {
    let rejected = false;
    try {
        await gioAsync(
            cb => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                cb(null, null);
                return GLib.SOURCE_REMOVE;
            }),
            () => {
                throw new Error('boom');
            });
    } catch (e) {
        rejected = e.message === 'boom';
    }
    check(rejected, 'gioAsync rejects when finish throws');

    let zeroWriteRejected = false;
    const stalledOutput = {
        write_bytes_async(_bytes, _priority, _cancellable, callback) {
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                callback(stalledOutput, 0);
                return GLib.SOURCE_REMOVE;
            });
        },
        write_bytes_finish(result) {
            return result;
        },
    };
    try {
        await writeAllBytes(
            stalledOutput, new GLib.Bytes(new TextEncoder().encode('x')), null);
    } catch (e) {
        zeroWriteRejected = true;
    }
    check(zeroWriteRejected, 'writeAllBytes throws when zero bytes are written');

    let closeAttempted = false;
    const failingStream = {
        close_async(_priority, _cancellable, callback) {
            closeAttempted = true;
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                callback(failingStream, null);
                return GLib.SOURCE_REMOVE;
            });
        },
        close_finish() {
            throw new Error('close failed');
        },
    };
    await closeQuietly(null);
    await closeQuietly(failingStream);
    check(closeAttempted, 'closeQuietly swallows close errors and handles null');
}

async function main() {
    await testMove();
    await testPartialWrites();
    await testErrorPaths();
}

const loop = GLib.MainLoop.new(null, false);
main().catch(e => {
    printerr(`gio async test error: ${e}`);
    failures++;
}).finally(() => loop.quit());
loop.run();

if (failures > 0)
    System.exit(1);
