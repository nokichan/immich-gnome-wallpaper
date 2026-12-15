/* test-wallpaper-size.js
 *
 * Tests for the helpers that decide how far a photo is shrunk before it is
 * set as the wallpaper.
 *
 * Run with:  gjs -m tests/test-wallpaper-size.js
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import System from 'system';

import {shrinkSize, targetSize} from '../wallpaperSize.js';

let failures = 0;

function same(actual, expected, message) {
    if (JSON.stringify(actual) === JSON.stringify(expected)) {
        print(`ok - ${message}`);
    } else {
        print(`not ok - ${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
        failures++;
    }
}

const uhd = {width: 3840, height: 2160};
const fullHd = {width: 1920, height: 1080};
const portrait = {width: 2160, height: 3840};
const desktop = {width: 5760, height: 2160};

same(targetSize('zoom', [uhd], uhd), {width: 3840, height: 2160, fit: 'cover'},
    'zoom fills the monitor');
same(targetSize('scaled', [uhd], uhd), {width: 3840, height: 2160, fit: 'contain'},
    'scaled fits inside the monitor');
same(targetSize('zoom', [uhd, fullHd], desktop), {width: 3840, height: 2160, fit: 'cover'},
    'several monitors share the size of the largest');
same(targetSize('zoom', [uhd, portrait], desktop), {width: 3840, height: 3840, fit: 'cover'},
    'mixed orientations cover the widest and the tallest monitor');
same(targetSize('spanned', [uhd, fullHd], desktop), {width: 5760, height: 2160, fit: 'cover'},
    'spanned covers all monitors together');
same(targetSize('centered', [uhd], uhd), null,
    'centered keeps the native size');
same(targetSize('wallpaper', [uhd], uhd), null,
    'tiled keeps the native size');
same(targetSize('zoom', [], uhd), null,
    'no monitors means no resizing');

const cover = {width: 3840, height: 2160, fit: 'cover'};
const contain = {width: 3840, height: 2160, fit: 'contain'};
same(shrinkSize(6240, 4160, cover), {width: 3840, height: 2560},
    'landscape photo fills a 16:9 screen');
same(shrinkSize(4160, 6240, cover), {width: 3840, height: 5760},
    'portrait photo is wide enough for zoom');
same(shrinkSize(6240, 4160, contain), {width: 3240, height: 2160},
    'landscape photo fits inside a 16:9 screen');
same(shrinkSize(4160, 6240, contain), {width: 1440, height: 2160},
    'portrait photo only needs the screen height when scaled');
same(shrinkSize(1440, 960, cover), null,
    'smaller photos are left alone');
same(shrinkSize(6240, 4160, null), null,
    'no target means no resizing');

if (failures > 0) {
    print(`${failures} wallpaper size test(s) failed`);
    System.exit(1);
}
