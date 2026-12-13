import { useState, useRef, useCallback } from '@wordpress/element';
import { NOMINATIM_BASE, nominatimFetch } from '../nominatim';
import { jsonOrReject } from '../geocoding';

/**
 * Minimum spacing between geocoding requests.
 *
 * The OSMF Nominatim usage policy caps clients at one request per second and
 * forbids client-side autocomplete outright, so searches are only ever
 * triggered by an explicit action (Enter or the Search button) and never
 * closer together than this.
 */
const MIN_INTERVAL_MS = 1000;

/** Results asked of Nominatim; the proxy asks Google for the same five. */
const RESULT_LIMIT = '5';

/**
 * Forward geocode through GeoTagr's server-side Google proxy.
 *
 * @param {string}                      query    Search text.
 * @param {?{lat: number, lng: number}} bias     Optional position to bias results towards.
 * @param {string}                      proxyUrl Proxy route URL.
 * @param {string}                      nonce    REST nonce.
 * @return {Promise<Array<{lat: number, lng: number, place: string, address: string}>>} Results. Rejects on an error status.
 */
async function searchViaProxy(query, bias, proxyUrl, nonce) {
	const url = new URL(proxyUrl);
	url.searchParams.set('type', 'forward');
	url.searchParams.set('query', query);
	if (bias?.lat !== undefined && bias?.lng !== undefined) {
		url.searchParams.set('lat', bias.lat);
		url.searchParams.set('lng', bias.lng);
	}

	const res = await fetch(url.toString(), {
		headers: { 'X-WP-Nonce': nonce },
	});
	const data = await jsonOrReject(res);
	let items = [];
	if (Array.isArray(data)) {
		items = data;
	} else if (data?.lat !== undefined) {
		items = [data];
	}

	return items.map((r) => ({
		lat: r.lat,
		lng: r.lng,
		place: r.name || '',
		address: r.address || '',
	}));
}

/**
 * Forward geocode with Nominatim, taking the first address segment as the
 * place when a result has no name.
 *
 * @param {string} query Search text.
 * @return {Promise<Array<{lat: number, lng: number, place: string, address: string}>>} Results. Rejects on an error status or an unexpected body.
 */
async function searchNominatim(query) {
	const qs = new URLSearchParams({
		q: query,
		format: 'json',
		limit: RESULT_LIMIT,
	});
	const res = await nominatimFetch(`${NOMINATIM_BASE}/search?${qs}`);
	const data = await jsonOrReject(res);
	if (!Array.isArray(data)) {
		throw new Error('Unexpected Nominatim response');
	}

	return data.map((r) => ({
		lat: parseFloat(r.lat),
		lng: parseFloat(r.lon),
		place: r.name || r.display_name.split(',')[0].trim() || '',
		address: r.display_name,
	}));
}

/**
 * Provider-aware forward geocode hook.
 *
 *  - google  → GeoTagr's server-side proxy (/geotagr/v1/geocode), up to 5 results
 *  - others  → Nominatim /search, up to 5 results
 *
 * search(query, bias) accepts an optional { lat, lng } bias. With the google
 * provider the coordinates are forwarded to the proxy, which passes them as
 * a locationBias to the Places API so results are anchored to the user's
 * position rather than the server's IP.
 *
 * @param {Object} geocoding GeoTagr\QuickPostr::config(): provider, proxyUrl, nonce.
 * @return {{results: Array<{lat: number, lng: number, place: string, address: string}>, loading: boolean, hasSearched: boolean, failed: boolean, usesNominatim: boolean, search: (query: string, bias?: {lat: number, lng: number}|null) => void, clearResults: () => void}}
 *   search(query, bias?) runs a geocode request, delayed only as far as needed
 *   to respect MIN_INTERVAL_MS; hasSearched becomes true after the first
 *   completed search, so "No results" shows only after a real search.
 *   failed is true when the last search errored (network, error status),
 *   so it is not mistaken for a search with no matches.
 */
export default function useGeocodeSearch(geocoding) {
	const [results, setResults] = useState([]);
	const [loading, setLoading] = useState(false);
	const [hasSearched, setHasSearched] = useState(false);
	const [failed, setFailed] = useState(false);
	const timerRef = useRef(null);
	const lastRequestRef = useRef(0);
	const provider = geocoding?.provider ?? 'nominatim';
	const proxyUrl = geocoding?.proxyUrl ?? '';
	const nonce = geocoding?.nonce ?? '';
	// Nominatim unless Google is proxied.
	const usesNominatim = !(provider === 'google' && proxyUrl);

	const search = useCallback(
		(query, bias = null) => {
			clearTimeout(timerRef.current);

			setFailed(false);
			if (!query.trim()) {
				setResults([]);
				setHasSearched(false);
				return;
			}

			const wait = Math.max(
				0,
				lastRequestRef.current + MIN_INTERVAL_MS - Date.now()
			);

			setLoading(true);
			setHasSearched(false);

			const runSearch = async () => {
				lastRequestRef.current = Date.now();

				try {
					setResults(
						usesNominatim
							? await searchNominatim(query)
							: await searchViaProxy(query, bias, proxyUrl, nonce)
					);
				} catch {
					setResults([]);
					setFailed(true);
				} finally {
					setLoading(false);
					setHasSearched(true);
				}
			};

			timerRef.current = setTimeout(runSearch, wait);
		},
		[usesNominatim, proxyUrl, nonce]
	);

	const clearResults = useCallback(() => {
		clearTimeout(timerRef.current);
		setResults([]);
		setLoading(false);
		setHasSearched(false);
		setFailed(false);
	}, []);

	return {
		results,
		loading,
		hasSearched,
		failed,
		usesNominatim,
		search,
		clearResults,
	};
}
