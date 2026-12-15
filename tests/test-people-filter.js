/* test-people-filter.js
 *
 * Unit tests for the people filter (request building).
 *
 * Run with:  gjs -m tests/test-people-filter.js
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

import System from 'system';

import {buildSearchBody, supportsSearchFilter} from '../peopleFilter.js';

let failures = 0;

function ok(condition, message) {
    if (condition) {
        print(`ok - ${message}`);
    } else {
        failures++;
        print(`not ok - ${message}`);
    }
}

function same(actual, expected, message) {
    const a = JSON.stringify(actual);
    const e = JSON.stringify(expected);
    ok(a === e, a === e ? message : `${message} (got ${a}, expected ${e})`);
}

// ------------------------------------------------- filter shape (v3.2+)
const f = params => buildSearchBody({useFilter: true, ...params});

same(f(),
    {size: 100, filter: {type: {eq: 'IMAGE'}}},
    'filter: no album, no people');

same(f({albumId: ' album-1 '}),
    {size: 100, filter: {type: {eq: 'IMAGE'}, albumIds: {any: ['album-1']}}},
    'filter: album id is trimmed');

same(f({personIds: ['a']}),
    {size: 100, filter: {type: {eq: 'IMAGE'}, personIds: {any: ['a']}}},
    'filter: one person');

same(f({personIds: ['a', 'b', 'a', '']}),
    {size: 100, filter: {type: {eq: 'IMAGE'}, personIds: {any: ['a', 'b']}}},
    'filter: any of several people, duplicate and empty ids dropped');

same(f({personIds: ['a', 'b'], requireAll: true}),
    {size: 100, filter: {type: {eq: 'IMAGE'}, personIds: {all: ['a', 'b']}}},
    'filter: all of several people');

same(f({excludedPersonIds: ['x']}),
    {size: 100, filter: {type: {eq: 'IMAGE'}, personIds: {none: ['x']}}},
    'filter: exclusions run on the server');

same(f({albumId: 'album-1', personIds: ['a', 'b'], requireAll: true, excludedPersonIds: ['x']}),
    {size: 100, filter: {type: {eq: 'IMAGE'}, albumIds: {any: ['album-1']}, personIds: {all: ['a', 'b'], none: ['x']}}},
    'filter: album, people and exclusions combine');

// ------------------------------------------------ flat shape (< v3.2)
same(buildSearchBody(),
    {type: 'IMAGE', size: 100},
    'flat: no filter, request as before');

same(buildSearchBody({albumId: ' album-1 '}),
    {type: 'IMAGE', size: 100, albumIds: ['album-1']},
    'flat: album, request as before');

same(buildSearchBody({personIds: ['a']}), null,
    'flat: people to show are not supported (fail closed)');

same(buildSearchBody({excludedPersonIds: ['x']}), null,
    'flat: people to hide are not supported (fail closed)');

same(buildSearchBody({personIds: ['', '']}),
    {type: 'IMAGE', size: 100},
    'flat: only empty ids is no people filter');

// ------------------------------------------------------------ server version
ok(!supportsSearchFilter({major: 3, minor: 1, patch: 9}), 'v3.1: flat shape');
ok(supportsSearchFilter({major: 3, minor: 2, patch: 0}), 'v3.2: filter shape');
ok(supportsSearchFilter({major: 4, minor: 0, patch: 0}), 'v4: filter shape');
ok(!supportsSearchFilter({major: 2, minor: 9, patch: 0}), 'v2: flat shape');
ok(!supportsSearchFilter(null), 'unknown version: flat shape');
ok(!supportsSearchFilter({major: '3', minor: '2'}), 'malformed version: flat shape');

if (failures > 0) {
    print(`FAIL: ${failures} people filter test(s) failed`);
    System.exit(1);
}

print('PASS: people filter tests');
