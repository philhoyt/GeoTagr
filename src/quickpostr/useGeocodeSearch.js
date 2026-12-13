import { useState, useRef, useCallback, useMemo } from '@wordpress/element';
import quickPostrGeocoder from './geocoder';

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
 * Provider-aware forward geocode hook, on the shared geocoder
 * (src/geocoding.js): Google through GeoTagr's proxy, otherwise Nominatim,
 * up to five results either way.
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
	const provider = geocoding?.provider;
	const proxyUrl = geocoding?.proxyUrl;
	const nonce = geocoding?.nonce;
	const geocoder = useMemo(
		() => quickPostrGeocoder({ provider, proxyUrl, nonce }),
		[provider, proxyUrl, nonce]
	);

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
					setResults(await geocoder.search(query, bias));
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
		[geocoder]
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
		usesNominatim: geocoder.usesNominatim,
		search,
		clearResults,
	};
}
