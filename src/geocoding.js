/**
 * Provider-aware geocoding module.
 *
 * Exports geocodeForward(query) and geocodeReverse(lat, lng).
 * Both return a normalised { lat, lng, name, address } object.
 *
 * The provider is read from window.geoTagrData at call time so
 * they reflect whatever was set server-side via wp_add_inline_script.
 *
 * Google is always proxied server-side, so its key never reaches the
 * browser; the server reports whether a key is saved via geocodingHasKey.
 * Falls back to Nominatim when Google has no key saved, and for any other
 * saved provider value (Mapbox was removed in 0.13.0).
 */

import { NOMINATIM_BASE } from './nominatim';

const NOMINATIM_SEARCH = `${NOMINATIM_BASE}/search?format=jsonv2`;
const NOMINATIM_REVERSE = `${NOMINATIM_BASE}/reverse?format=jsonv2`;
const NOMINATIM_UA = `GeoTagr/${window.geoTagrData?.version ?? '1.0.0'}`;

// Nominatim doesn't index suite/unit numbers — strip and retry.
const UNIT_PATTERN = /,?\s*(ste|suite|apt|apartment|unit|#)\s*[\w-]+/gi;

function stripUnit(query) {
	return query
		.replace(UNIT_PATTERN, '')
		.replace(/\s{2,}/g, ' ')
		.trim();
}

export function config() {
	const data = window.geoTagrData ?? {};
	// Google is proxied: the key stays on the server, so the server reports
	// whether one is saved. Anything else, or Google without a key, is
	// Nominatim.
	const provider =
		data.geocodingProvider === 'google' && data.geocodingHasKey
			? 'google'
			: 'nominatim';
	return { provider };
}

// ─── Nominatim ───────────────────────────────────────────────────────────────

function nominatimForward(query) {
	const url = (q) => `${NOMINATIM_SEARCH}&limit=1&q=${encodeURIComponent(q)}`;
	const opts = { headers: { 'User-Agent': NOMINATIM_UA } };

	return fetch(url(query), opts)
		.then((r) => r.json())
		.then((results) => {
			if (results.length) {
				return results[0];
			}
			const stripped = stripUnit(query);
			if (stripped === query) {
				return null;
			}
			return fetch(url(stripped), opts)
				.then((r) => r.json())
				.then((r2) => r2[0] ?? null);
		})
		.then((result) => {
			if (!result) {
				return null;
			}
			// If no named place from forward search, reverse to find POI.
			if (result.name) {
				return {
					lat: parseFloat(result.lat),
					lng: parseFloat(result.lon),
					name: result.name,
					address: result.display_name ?? '',
				};
			}
			return fetch(
				`${NOMINATIM_REVERSE}&lat=${result.lat}&lon=${result.lon}`,
				{ headers: { 'User-Agent': NOMINATIM_UA } }
			)
				.then((r) => r.json())
				.then((rev) => ({
					lat: parseFloat(result.lat),
					lng: parseFloat(result.lon),
					name:
						rev.name && rev.category !== 'highway' ? rev.name : '',
					address: result.display_name ?? '',
				}))
				.catch(() => ({
					lat: parseFloat(result.lat),
					lng: parseFloat(result.lon),
					name: '',
					address: result.display_name ?? '',
				}));
		});
}

function nominatimReverse(lat, lng) {
	return fetch(`${NOMINATIM_REVERSE}&lat=${lat}&lon=${lng}`, {
		headers: { 'User-Agent': NOMINATIM_UA },
	})
		.then((r) => r.json())
		.then((data) => ({
			lat,
			lng,
			name: data.name && data.category !== 'highway' ? data.name : '',
			address: data.display_name ?? '',
		}));
}

// ─── Google (server-side proxy) ──────────────────────────────────────────────
// Google Places API blocks CORS, so all Google geocoding goes through a
// WordPress REST endpoint that makes the request server-side.

function googleProxy(params) {
	const data = window.geoTagrData ?? {};
	const url = new URL(data.proxyUrl, window.location.origin);
	Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
	return fetch(url.toString(), {
		headers: { 'X-WP-Nonce': data.nonce ?? '' },
	})
		.then((r) => {
			if (r.ok) {
				return r.json();
			}
			// A WP_Error body (expired nonce, upstream 502) is not a result.
			return r
				.json()
				.catch(() => ({}))
				.then((body) =>
					Promise.reject(new Error(body?.message || r.statusText))
				);
		})
		.then((result) => result ?? null);
}

function googleForward(query) {
	return googleProxy({ type: 'forward', query }).then((result) => {
		if (!result || !Array.isArray(result) || result.length === 0) {
			return null;
		}
		return result[0];
	});
}

function googleReverse(lat, lng) {
	return googleProxy({ type: 'reverse', lat, lng });
}

// ─── Multi-result search ─────────────────────────────────────────────────────

/** Results returned by geocodeSearch(); the proxy asks Google for the same. */
const SEARCH_LIMIT = 5;

/**
 * Reject a non-2xx response; otherwise parse its JSON body.
 *
 * @param {Response} r Fetch response.
 * @return {Promise<Object|Array>} Parsed body.
 */
function jsonOrReject(r) {
	if (!r.ok) {
		return Promise.reject(new Error(r.statusText || String(r.status)));
	}
	return r.json();
}

function nominatimSearch(query) {
	const url = `${NOMINATIM_SEARCH}&limit=${SEARCH_LIMIT}&q=${encodeURIComponent(query)}`;
	return fetch(url)
		.then(jsonOrReject)
		.then((results) => {
			if (!Array.isArray(results)) {
				throw new Error('Unexpected Nominatim response');
			}
			return results.map((r) => ({
				lat: parseFloat(r.lat),
				lng: parseFloat(r.lon),
				name: r.name || (r.display_name ?? '').split(',')[0].trim(),
				address: r.display_name ?? '',
			}));
		});
}

function googleSearch(query) {
	// The proxy answers an array of matches, or an object such as
	// { results: [], google_status: 'ZERO_RESULTS' } when nothing matched.
	return googleProxy({ type: 'forward', query }).then((result) =>
		Array.isArray(result) ? result.slice(0, SEARCH_LIMIT) : []
	);
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Search for places matching a query.
 *
 * Makes exactly one HTTP request, so callers that pace requests (the
 * Nominatim usage policy allows one per second) pace every request.
 *
 * @param {string} query Address or place name.
 * @return {Promise<Array<{lat: number, lng: number, name: string, address: string}>>} Up to five results; empty when nothing matched. Rejects on a network or provider error.
 */
export function geocodeSearch(query) {
	const normalised = query.replace(/\s{2,}/g, ' ').trim();
	return config().provider === 'google'
		? googleSearch(normalised)
		: nominatimSearch(normalised);
}

/**
 * Forward geocode a query string.
 * Returns { lat, lng, name, address } or null if no result found.
 *
 * @param {string} query Address or place name to geocode.
 * @return {Promise<{lat: number, lng: number, name: string, address: string}|null>} Normalised result or null.
 */
export function geocodeForward(query) {
	const normalised = query.replace(/\s{2,}/g, ' ').trim();
	const { provider } = config();
	switch (provider) {
		case 'google':
			return googleForward(normalised);
		default:
			return nominatimForward(normalised);
	}
}

/**
 * Reverse geocode lat/lng coordinates.
 * Returns { lat, lng, name, address } or null if no result found.
 *
 * @param {number} lat Latitude.
 * @param {number} lng Longitude.
 * @return {Promise<{lat: number, lng: number, name: string, address: string}|null>} Normalised result or null.
 */
export function geocodeReverse(lat, lng) {
	const { provider } = config();
	switch (provider) {
		case 'google':
			return googleReverse(lat, lng);
		default:
			return nominatimReverse(lat, lng);
	}
}
