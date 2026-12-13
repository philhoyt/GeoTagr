/**
 * Provider-aware geocoding module: the one client every editor uses.
 *
 * createGeocoder( { provider, proxyUrl, nonce } ) returns search(),
 * forward() and reverse(), each resolving to { lat, lng, name, address }.
 * QuickPostr builds one from QuickPostr::config(). The block editor panel
 * and classic metabox use geocodeSearch(), geocodeForward() and
 * geocodeReverse(), which build one from window.geoTagrData at call time,
 * as set server-side via wp_add_inline_script.
 *
 * Google is always proxied server-side, so its key never reaches the
 * browser; the server reports whether a key is saved via geocodingHasKey.
 * Falls back to Nominatim when Google has no key saved, and for any other
 * saved provider value (Mapbox was removed in 0.13.0).
 */

import { NOMINATIM_BASE, nominatimFetch } from './nominatim';

const NOMINATIM_SEARCH = `${NOMINATIM_BASE}/search?format=jsonv2`;
const NOMINATIM_REVERSE = `${NOMINATIM_BASE}/reverse?format=jsonv2`;

// Nominatim doesn't index suite/unit numbers — strip and retry.
const UNIT_PATTERN = /,?\s*(ste|suite|apt|apartment|unit|#)\s*[\w-]+/gi;

function stripUnit(query) {
	return query
		.replace(UNIT_PATTERN, '')
		.replace(/\s{2,}/g, ' ')
		.trim();
}

/**
 * The geocoder settings window.geoTagrData describes.
 *
 * @return {{provider: string, proxyUrl: string, nonce: string}} Settings for createGeocoder().
 */
function windowSettings() {
	const data = window.geoTagrData ?? {};
	// Google is proxied: the key stays on the server, so the server reports
	// whether one is saved. Anything else, or Google without a key, is
	// Nominatim.
	const provider =
		data.geocodingProvider === 'google' && data.geocodingHasKey
			? 'google'
			: 'nominatim';
	return {
		provider,
		proxyUrl: data.proxyUrl ?? '',
		nonce: data.nonce ?? '',
	};
}

/**
 * The provider the editor's geocoding uses.
 *
 * @return {{provider: string}} 'google' when Google is proxied with a saved key, else 'nominatim'.
 */
export function config() {
	return { provider: windowSettings().provider };
}

// ─── Nominatim ───────────────────────────────────────────────────────────────

function nominatimForward(query) {
	const url = (q) => `${NOMINATIM_SEARCH}&limit=1&q=${encodeURIComponent(q)}`;

	return nominatimFetch(url(query))
		.then(jsonOrReject)
		.then((results) => {
			if (results.length) {
				return results[0];
			}
			const stripped = stripUnit(query);
			if (stripped === query) {
				return null;
			}
			return nominatimFetch(url(stripped))
				.then(jsonOrReject)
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
			return nominatimFetch(
				`${NOMINATIM_REVERSE}&lat=${result.lat}&lon=${result.lon}`
			)
				.then(jsonOrReject)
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
	return nominatimFetch(`${NOMINATIM_REVERSE}&lat=${lat}&lon=${lng}`)
		.then(jsonOrReject)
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

function googleProxy(settings, params) {
	const url = new URL(settings.proxyUrl, window.location.origin);
	Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
	return fetch(url.toString(), {
		headers: { 'X-WP-Nonce': settings.nonce },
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

function googleForward(settings, query) {
	return googleProxy(settings, { type: 'forward', query }).then((result) => {
		if (!result || !Array.isArray(result) || result.length === 0) {
			return null;
		}
		return result[0];
	});
}

function googleReverse(settings, lat, lng) {
	return googleProxy(settings, { type: 'reverse', lat, lng }).then(
		(result) => ({
			lat,
			lng,
			name: result?.name ?? '',
			address: result?.address ?? '',
		})
	);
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
export function jsonOrReject(r) {
	if (!r.ok) {
		return Promise.reject(new Error(r.statusText || String(r.status)));
	}
	return r.json();
}

function nominatimSearch(query) {
	const url = `${NOMINATIM_SEARCH}&limit=${SEARCH_LIMIT}&q=${encodeURIComponent(query)}`;
	return nominatimFetch(url)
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

function googleSearch(settings, query, bias) {
	const params = { type: 'forward', query };
	// The proxy passes a position on to Google as a locationBias, so results
	// sit near the user rather than the server.
	if (bias) {
		params.lat = bias.lat;
		params.lng = bias.lng;
	}
	// The proxy answers an array of matches, or an object such as
	// { results: [], google_status: 'ZERO_RESULTS' } when nothing matched.
	return googleProxy(settings, params).then((result) =>
		Array.isArray(result) ? result.slice(0, SEARCH_LIMIT) : []
	);
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Collapse runs of spaces and trim.
 *
 * @param {string} query Search text.
 * @return {string} Normalised text.
 */
function normalise(query) {
	return query.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Build a geocoding client for the given settings.
 *
 * Google needs both the provider and a proxy URL; anything else is
 * Nominatim. Every method resolves to { lat, lng, name, address } objects
 * and rejects on a network or provider error.
 *
 * @param {{provider?: string, proxyUrl?: string, nonce?: string}} settings Provider, proxy route URL and REST nonce.
 * @return {{usesNominatim: boolean, search: (query: string, bias?: ?{lat: number, lng: number}) => Promise<Array<{lat: number, lng: number, name: string, address: string}>>, forward: (query: string) => Promise<?{lat: number, lng: number, name: string, address: string}>, reverse: (lat: number, lng: number) => Promise<{lat: number, lng: number, name: string, address: string}>}}
 *   search() makes exactly one HTTP request and resolves to up to five
 *   results, so callers that pace requests pace every request. A bias
 *   position is used by Google only. forward() resolves to the best match
 *   or null; reverse() to the named place at a point, its name empty when
 *   there is none (a road is not a place).
 */
export function createGeocoder({
	provider = 'nominatim',
	proxyUrl = '',
	nonce = '',
} = {}) {
	const settings = { proxyUrl, nonce };
	const usesNominatim = !(provider === 'google' && proxyUrl);

	return {
		usesNominatim,
		search: (query, bias = null) =>
			usesNominatim
				? nominatimSearch(normalise(query))
				: googleSearch(settings, normalise(query), bias),
		forward: (query) =>
			usesNominatim
				? nominatimForward(normalise(query))
				: googleForward(settings, normalise(query)),
		reverse: (lat, lng) =>
			usesNominatim
				? nominatimReverse(lat, lng)
				: googleReverse(settings, lat, lng),
	};
}

/**
 * Search for places matching a query, with the editor's settings.
 *
 * @param {string} query Address or place name.
 * @return {Promise<Array<{lat: number, lng: number, name: string, address: string}>>} Up to five results; empty when nothing matched. Rejects on a network or provider error.
 */
export function geocodeSearch(query) {
	return createGeocoder(windowSettings()).search(query);
}

/**
 * Forward geocode a query string, with the editor's settings.
 *
 * @param {string} query Address or place name to geocode.
 * @return {Promise<{lat: number, lng: number, name: string, address: string}|null>} Normalised result or null.
 */
export function geocodeForward(query) {
	return createGeocoder(windowSettings()).forward(query);
}

/**
 * Reverse geocode lat/lng coordinates, with the editor's settings.
 *
 * @param {number} lat Latitude.
 * @param {number} lng Longitude.
 * @return {Promise<{lat: number, lng: number, name: string, address: string}>} Normalised result; empty name when the point has no named place.
 */
export function geocodeReverse(lat, lng) {
	return createGeocoder(windowSettings()).reverse(lat, lng);
}
