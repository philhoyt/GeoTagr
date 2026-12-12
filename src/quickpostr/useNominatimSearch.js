import { useState, useRef, useCallback } from '@wordpress/element';
import { NOMINATIM_BASE } from '../nominatim';

/**
 * Minimum spacing between geocoding requests.
 *
 * The OSMF Nominatim usage policy caps clients at one request per second and
 * forbids client-side autocomplete outright, so searches are only ever
 * triggered by an explicit action (Enter or the Search button) and never
 * closer together than this.
 */
const MIN_INTERVAL_MS = 1000;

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
 * @return {{results: Array<{lat: number, lng: number, place: string, address: string}>, loading: boolean, hasSearched: boolean, search: (query: string, bias?: {lat: number, lng: number}|null) => void, clearResults: () => void}}
 *   search(query, bias?) runs a geocode request, delayed only as far as needed
 *   to respect MIN_INTERVAL_MS; hasSearched becomes true after the first
 *   completed search, so "No results" shows only after a real search.
 */
export default function useNominatimSearch(geocoding) {
	const [results, setResults] = useState([]);
	const [loading, setLoading] = useState(false);
	const [hasSearched, setHasSearched] = useState(false);
	const timerRef = useRef(null);
	const lastRequestRef = useRef(0);
	const provider = geocoding?.provider ?? 'nominatim';
	const proxyUrl = geocoding?.proxyUrl ?? '';
	const nonce = geocoding?.nonce ?? '';

	const search = useCallback(
		(query, bias = null) => {
			clearTimeout(timerRef.current);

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

			timerRef.current = setTimeout(async () => {
				lastRequestRef.current = Date.now();

				try {
					if (provider === 'google' && proxyUrl) {
						const url = new URL(proxyUrl);
						url.searchParams.set('type', 'forward');
						url.searchParams.set('query', query);
						if (
							bias?.lat !== undefined &&
							bias?.lng !== undefined
						) {
							url.searchParams.set('lat', bias.lat);
							url.searchParams.set('lng', bias.lng);
						}

						const res = await fetch(url.toString(), {
							headers: { 'X-WP-Nonce': nonce },
						});
						const data = await res.json();
						let items = [];
						if (Array.isArray(data)) {
							items = data;
						} else if (data?.lat !== undefined) {
							items = [data];
						}

						setResults(
							items.map((r) => ({
								lat: r.lat,
								lng: r.lng,
								place: r.name || '',
								address: r.address || '',
							}))
						);
					} else {
						// Nominatim (default, also used as Mapbox fallback).
						const qs = new URLSearchParams({
							q: query,
							format: 'json',
							limit: '5',
						});
						const res = await fetch(
							`${NOMINATIM_BASE}/search?${qs}`
						);
						const data = await res.json();
						setResults(
							data.map((r) => ({
								lat: parseFloat(r.lat),
								lng: parseFloat(r.lon),
								place:
									r.name ||
									r.display_name.split(',')[0].trim() ||
									'',
								address: r.display_name,
							}))
						);
					}
				} catch {
					setResults([]);
				} finally {
					setLoading(false);
					setHasSearched(true);
				}
			}, wait);
		},
		[provider, proxyUrl, nonce]
	);

	const clearResults = useCallback(() => {
		clearTimeout(timerRef.current);
		setResults([]);
		setLoading(false);
		setHasSearched(false);
	}, []);

	return { results, loading, hasSearched, search, clearResults };
}
