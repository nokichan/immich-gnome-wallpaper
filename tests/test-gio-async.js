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

import {_moveAsync, _writeAllBytes} from '../gioAsync.js';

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
        await _moveAsync(source, destination, null);

        check(!source.query_exists(null), 'move_async removes the source');
        check(destination.query_exists(null), 'move_async creates the destination');
        const [ok, contents] = destination.load_contents(null);
        check(ok && decode(new GLib.Bytes(contents)) === 'move me',
            'move_async preserves the file contents');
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

    await _writeAllBytes(output, input, null);
    check(chunks.join('') === 'abcdefghij',
        'writeAllBytes preserves all bytes across partial writes');
    check(chunks.length > 1, 'the partial-write test exercises multiple writes');
}

async function main() {
    await testMove();
    await testPartialWrites();
}

const loop = GLib.MainLoop.new(null, false);
main().catch(e => {
    printerr(`gio async test error: ${e}`);
    failures++;
}).finally(() => loop.quit());
loop.run();

if (failures > 0)
    System.exit(1);
