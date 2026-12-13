/**
 * Read a location from what a user pastes into the picker's search box:
 * coordinates, a Google Maps URL, or a Google Maps short link.
 *
 * Everything here is local except resolveMapLink(), which asks GeoTagr's
 * server to read where a short link redirects (browsers cannot read a
 * cross-origin redirect). The host rules below match
 * includes/class-maplinkresolver.php; keep the two in step.
 */

import { MAX_LAT, MAX_LNG } from './coords';

/** Hosts whose /maps pages are read. Other Google domains are refused. */
const GOOGLE_MAPS_HOSTS = ['www.google.com', 'google.com', 'maps.google.com'];

/** Short-link hosts the server resolves, with the path each must start with. */
const SHORT_LINK_PATHS = { 'maps.app.goo.gl': '/', 'goo.gl': '/maps/' };

const DECIMAL_PAIR =
	/^([+-]?\d+(?:\.\d+)?)\s*(?:,\s*|\s+)([+-]?\d+(?:\.\d+)?)$/;

// One DMS coordinate: optional sign, degrees with °, then optional minutes
// (') and seconds ("). The hemisphere letter goes either after (41°N) or
// before (N41°); one pattern per order, since a single pattern with both
// would read the second coordinate's leading letter as the first's trailing.
const NUMBERS = String.raw`(\d+(?:\.\d+)?)\s*°\s*(?:(\d+(?:\.\d+)?)\s*'\s*)?(?:(\d+(?:\.\d+)?)\s*"\s*)?`;
const PART_AFTER = String.raw`([+-])?\s*${NUMBERS}([NSEW])?`;
const PART_BEFORE = String.raw`([+-])?\s*([NSEW])?\s*${NUMBERS}`;
const DMS_PAIRS = [
	{
		re: new RegExp(`^${PART_AFTER}\\s*,?\\s*${PART_AFTER}$`, 'i'),
		hemiLast: true,
	},
	{
		re: new RegExp(`^${PART_BEFORE}\\s*,?\\s*${PART_BEFORE}$`, 'i'),
		hemiLast: false,
	},
];

/** A `!3d<lat>!4d<lng>` pin in a Google Maps `data=` parameter. */
const PIN = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/g;

/**
 * Turn typographic primes and degree look-alikes into plain ASCII.
 *
 * @param {string} text Raw text.
 * @return {string} Normalised text.
 */
function normalise(text) {
	return text
		.trim()
		.replace(/[″“”]/g, '"')
		.replace(/[′‘’]/g, "'")
		.replace(/[º˚]/g, '°');
}

/**
 * Whether a hemisphere letter fits the axis and is not paired with a sign.
 *
 * @param {string|undefined} sign Leading + or -.
 * @param {string}           hemi Upper-cased N, S, E, W, or ''.
 * @param {'lat'|'lng'}      axis Which coordinate this is.
 * @return {boolean} True when usable.
 */
function hemisphereFits(sign, hemi, axis) {
	if (!hemi) {
		return true;
	}
	return !sign && (axis === 'lat' ? 'NS' : 'EW').includes(hemi);
}

/**
 * Whether minutes and seconds are in range: below 60, and seconds only
 * after whole minutes.
 *
 * @param {number}           m   Minutes (0 when absent).
 * @param {number}           s   Seconds (0 when absent).
 * @param {string|undefined} sec Raw seconds, to tell absent from 0.
 * @return {boolean} True when valid.
 */
function minutesSecondsValid(m, s, sec) {
	return m < 60 && s < 60 && (sec === undefined || Number.isInteger(m));
}

/**
 * Whether degrees, minutes and seconds stay within the axis limit.
 *
 * @param {number}      d    Degrees.
 * @param {number}      m    Minutes.
 * @param {number}      s    Seconds.
 * @param {'lat'|'lng'} axis Which coordinate this is.
 * @return {boolean} True when within range.
 */
function withinLimit(d, m, s, axis) {
	const limit = axis === 'lat' ? MAX_LAT : MAX_LNG;
	return d < limit || (d === limit && m === 0 && s === 0);
}

/**
 * Convert one DMS match to signed decimal degrees, or null if malformed.
 *
 * @param {Object}           parts      One coordinate's pieces.
 * @param {string|undefined} parts.sign Leading + or -.
 * @param {string|undefined} parts.hemi N, S, E or W.
 * @param {string}           parts.deg  Degrees.
 * @param {string|undefined} parts.min  Minutes.
 * @param {string|undefined} parts.sec  Seconds.
 * @param {'lat'|'lng'}      axis       Which coordinate this is.
 * @return {?number} Decimal degrees.
 */
function dmsToDecimal({ sign, hemi: rawHemi, deg, min, sec }, axis) {
	const hemi = (rawHemi || '').toUpperCase();
	const d = parseFloat(deg);
	const m = min === undefined ? 0 : parseFloat(min);
	const s = sec === undefined ? 0 : parseFloat(sec);
	if (
		!hemisphereFits(sign, hemi, axis) ||
		!minutesSecondsValid(m, s, sec) ||
		!withinLimit(d, m, s, axis)
	) {
		return null;
	}
	const value = d + m / 60 + s / 3600;
	return sign === '-' || hemi === 'S' || hemi === 'W' ? -value : value;
}

/**
 * Name one coordinate's regex groups.
 *
 * @param {Array<string|undefined>} groups   Five capture groups.
 * @param {boolean}                 hemiLast Whether the hemisphere group is last.
 * @return {Object} Parts for dmsToDecimal().
 */
function dmsParts(groups, hemiLast) {
	const [sign, ...rest] = groups;
	const [hemi, deg, min, sec] = hemiLast
		? [rest[3], rest[0], rest[1], rest[2]]
		: rest;
	return { sign, hemi, deg, min, sec };
}

/**
 * Read a coordinate pair typed as decimals or degrees-minutes-seconds.
 *
 * Range and 0,0 checks are left to the picker's own field validation.
 *
 * @param {string} text e.g. `41.3197, -81.6194` or `41°19'11"N 81°37'10"W`.
 * @return {?{lat: number, lng: number}} The pair, or null if text is not one.
 */
export function parseCoordinateText(text) {
	const clean = normalise(text);
	const decimal = clean.match(DECIMAL_PAIR);
	if (decimal) {
		return { lat: parseFloat(decimal[1]), lng: parseFloat(decimal[2]) };
	}
	for (const { re, hemiLast } of DMS_PAIRS) {
		const match = clean.match(re);
		if (match) {
			const lat = dmsToDecimal(
				dmsParts(match.slice(1, 6), hemiLast),
				'lat'
			);
			const lng = dmsToDecimal(
				dmsParts(match.slice(6, 11), hemiLast),
				'lng'
			);
			return lat === null || lng === null ? null : { lat, lng };
		}
	}
	return null;
}

function parseUrl(text) {
	try {
		return new URL(text.trim());
	} catch {
		return null;
	}
}

function isGoogleMapsUrl(url) {
	if (url.protocol !== 'https:' || url.username || url.port) {
		return false;
	}
	if (url.hostname === 'maps.google.com') {
		return true;
	}
	return (
		GOOGLE_MAPS_HOSTS.includes(url.hostname) &&
		(url.pathname === '/maps' || url.pathname.startsWith('/maps/'))
	);
}

function safeDecode(segment) {
	try {
		return decodeURIComponent(segment.replace(/\+/g, ' '));
	} catch {
		return '';
	}
}

/**
 * The one pin in the URL's data, 'many' if it names several, or null.
 *
 * @param {string} href Full URL.
 * @return {?({lat: number, lng: number}|'many')} Pin.
 */
function readPin(href) {
	const pins = new Map();
	for (const [, lat, lng] of href.matchAll(PIN)) {
		pins.set(`${lat},${lng}`, {
			lat: parseFloat(lat),
			lng: parseFloat(lng),
		});
	}
	if (pins.size > 1) {
		return 'many';
	}
	return pins.size === 1 ? [...pins.values()][0] : null;
}

function readParams(url) {
	for (const name of ['q', 'query', 'll']) {
		const value = url.searchParams.get(name);
		const coords = value ? parseCoordinateText(value) : null;
		if (coords) {
			return coords;
		}
	}
	return null;
}

function readPlaceSegment(url) {
	const segments = url.pathname.split('/');
	const index = segments.indexOf('place');
	if (index === -1 || !segments[index + 1]) {
		return null;
	}
	return parseCoordinateText(safeDecode(segments[index + 1]));
}

/**
 * Read the pinned location from a Google Maps URL.
 *
 * Takes, in order: the `!3d…!4d…` pin (refused if the URL has several
 * different ones), `q` / `query` / `ll` coordinates, then a `/place/<coords>`
 * segment. Never the `@lat,lng` view centre: that is where the map was
 * looking, not the pin.
 *
 * @param {string} text URL.
 * @return {{ok: true, lat: number, lng: number}|{ok: false, reason: 'not-google'|'no-pin'}} Result.
 */
export function parseGoogleMapsUrl(text) {
	const url = parseUrl(text);
	if (!url || !isGoogleMapsUrl(url)) {
		return { ok: false, reason: 'not-google' };
	}
	const pin = readPin(url.href);
	if (pin === 'many') {
		return { ok: false, reason: 'no-pin' };
	}
	const found = pin ?? readParams(url) ?? readPlaceSegment(url);
	return found ? { ok: true, ...found } : { ok: false, reason: 'no-pin' };
}

/**
 * Whether text is a Google Maps short link GeoTagr's server can resolve.
 *
 * @param {string} text Candidate URL.
 * @return {boolean} True for https://maps.app.goo.gl/… or https://goo.gl/maps/….
 */
export function isShortMapLink(text) {
	const url = parseUrl(text);
	if (!url || url.protocol !== 'https:' || url.username || url.port) {
		return false;
	}
	const prefix = SHORT_LINK_PATHS[url.hostname];
	return !!prefix && url.pathname.startsWith(prefix) && url.pathname !== '/';
}

/**
 * Sort search-box input into what the picker should do with it.
 *
 * Anything that looks like a URL is never sent to a geocoder.
 *
 * @param {string} text Search-box text.
 * @return {{kind: 'coords', lat: number, lng: number}|{kind: 'maps-url', result: Object}|{kind: 'short-link', url: string}|{kind: 'other-url'}|{kind: 'text'}} Classification.
 */
export function classifySearchInput(text) {
	const trimmed = text.trim();
	if (/^https?:\/\//i.test(trimmed)) {
		if (isShortMapLink(trimmed)) {
			return { kind: 'short-link', url: trimmed };
		}
		const result = parseGoogleMapsUrl(trimmed);
		return result.reason === 'not-google'
			? { kind: 'other-url' }
			: { kind: 'maps-url', result };
	}
	const coords = parseCoordinateText(trimmed);
	return coords ? { kind: 'coords', ...coords } : { kind: 'text' };
}

/**
 * Ask GeoTagr's server where a short link redirects.
 *
 * @param {string} link Short link.
 * @return {Promise<string>} The Google Maps URL it points to. Rejects with the server's message.
 */
export async function resolveMapLink(link) {
	const data = window.geoTagrData ?? {};
	const url = new URL(data.linkResolverUrl, window.location.origin);
	url.searchParams.set('url', link);
	const res = await fetch(url.toString(), {
		headers: { 'X-WP-Nonce': data.nonce ?? '' },
	});
	const body = await res.json().catch(() => ({}));
	if (!res.ok || typeof body?.url !== 'string') {
		throw new Error(body?.message || res.statusText);
	}
	return body.url;
}
