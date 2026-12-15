/* peopleFilter.js
 *
 * Builds the /api/search/random request, including the people filter.
 * Kept free of GNOME Shell imports so it can be unit tested with plain gjs.
 *
 * Semantics follow immich-kiosk:
 *   - people:          show photos of ANY of these people.
 *   - require all:     show only photos with ALL of these people together.
 *   - excluded people: never show photos containing one of these people.
 *
 * Immich v3.2 and newer take a `filter` object whose `personIds` supports
 * `any`, `all` and `none`, so the whole people filter runs on the server in
 * a single request. The flat request shape (`type`, `albumIds`, ...) is
 * deprecated since v3.2 and removed in v4; it is only sent to older servers,
 * and only without a people filter: they silently ignore `filter`, which
 * would show photos of excluded people.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

/**
 * Whether the server accepts the `filter` request shape (Immich v3.2+).
 *
 * @param {object} version - response of GET /api/server/version
 * @returns {boolean}
 */
export function supportsSearchFilter(version) {
    if (!version || !Number.isInteger(version.major) || !Number.isInteger(version.minor))
        return false;

    return version.major > 3 || (version.major === 3 && version.minor >= 2);
}

function uniqueIds(ids) {
    return [...new Set((ids || []).filter(id => id))];
}

/**
 * @param {object} params
 * @param {string} [params.albumId] - album to restrict to ('' = all)
 * @param {string[]} [params.personIds] - people to show
 * @param {boolean} [params.requireAll] - require all people in one photo
 * @param {string[]} [params.excludedPersonIds] - people to hide
 * @param {number} [params.size] - assets to request
 * @param {boolean} [params.useFilter] - server supports the `filter` shape
 * @returns {object|null} request body for POST /api/search/random, or null
 *   when a people filter is set but the server cannot apply it
 */
export function buildSearchBody({
    albumId = '',
    personIds = [],
    requireAll = false,
    excludedPersonIds = [],
    size = 100,
    useFilter = false,
} = {}) {
    const album = (albumId || '').trim();
    const people = uniqueIds(personIds);
    const excluded = uniqueIds(excludedPersonIds);

    if (!useFilter) {
        if (people.length > 0 || excluded.length > 0)
            return null;

        // The request as it was before the people filter
        const body = {type: 'IMAGE', size};
        if (album !== '')
            body.albumIds = [album];
        return body;
    }

    const filter = {type: {eq: 'IMAGE'}};

    if (album !== '')
        filter.albumIds = {any: [album]};

    const personFilter = {};
    if (people.length > 0)
        personFilter[requireAll ? 'all' : 'any'] = people;
    if (excluded.length > 0)
        personFilter.none = excluded;
    if (Object.keys(personFilter).length > 0)
        filter.personIds = personFilter;

    return {size, filter};
}
