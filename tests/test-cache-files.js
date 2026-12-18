/* test-cache-files.js
 *
 * Tests for the cache cleanup after a wallpaper change.
 *
 * Run with:  gjs -m tests/test-cache-files.js
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import System from 'system';

import {filesToRemove} from '../cacheFiles.js';

let failures = 0;

function same(actual, expected, message) {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        print(`ok - ${message}`);
    } else {
        print(`not ok - ${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        failures++;
    }
}

same(filesToRemove(['a.jpg', 'b.jpg', 'c.jpg'], ['c.jpg', 'b.jpg']), ['a.jpg'],
    'old photos are removed, current and previous are kept');
same(filesToRemove(['a.jpg'], ['a.jpg']), [],
    'nothing is removed when only the current photo is cached');
same(filesToRemove(['a.jpg.part', 'b.jpg'], ['b.jpg']), ['a.jpg.part'],
    'unfinished downloads are removed');
same(filesToRemove(['current-index', 'notes.txt', 'b.jpg'], ['b.jpg']), [],
    'files that are not photos are left alone');
same(filesToRemove([], ['b.jpg']), [],
    'an empty cache is fine');

if (failures > 0) {
    print(`${failures} cache file test(s) failed`);
    System.exit(1);
}
