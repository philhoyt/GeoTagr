/**
 * Load the Google Maps JavaScript API once per page, on demand.
 *
 * Uses Google's documented direct script tag with `loading=async` and a
 * callback, injected only when a Google map first mounts, so editor screens
 * that never show a map never contact Google. Google asks for the tag to be
 * included once per page load, so a failed load is not retried.
 */

/** Global callback name Google calls once the API has loaded. */
const CALLBACK = '__geoTagrGoogleMapsReady';

/** Give up on a load that has neither succeeded nor failed by then. */
const TIMEOUT_MS = 10000;

const API_URL = 'https://maps.googleapis.com/maps/api/js';

let loading = null;

function injectScript(key) {
	return new Promise((resolve, reject) => {
		if (window.google?.maps?.importLibrary) {
			resolve();
			return;
		}
		const timer = setTimeout(
			() => reject(new Error('Google Maps timed out')),
			TIMEOUT_MS
		);
		window[CALLBACK] = () => {
			clearTimeout(timer);
			delete window[CALLBACK];
			resolve();
		};
		const script = document.createElement('script');
		script.src = `${API_URL}?${new URLSearchParams({
			key,
			loading: 'async',
			callback: CALLBACK,
		})}`;
		script.async = true;
		script.onerror = () => {
			clearTimeout(timer);
			reject(new Error('Google Maps failed to load'));
		};
		document.head.appendChild(script);
	});
}

/**
 * The Map and AdvancedMarkerElement classes, loading the API if needed.
 *
 * @param {string} key Browser Maps API key.
 * @return {Promise<{Map: new (...args: Array<Object>) => Object, AdvancedMarkerElement: new (...args: Array<Object>) => Object}>} Classes.
 */
export function loadGoogleMaps(key) {
	if (!loading) {
		loading = injectScript(key)
			.then(() =>
				Promise.all([
					window.google.maps.importLibrary('maps'),
					window.google.maps.importLibrary('marker'),
				])
			)
			.then(([maps, marker]) => ({
				Map: maps.Map,
				AdvancedMarkerElement: marker.AdvancedMarkerElement,
			}));
	}
	return loading;
}

/**
 * Forget the cached load. Tests only.
 */
export function resetGoogleMapsLoader() {
	loading = null;
}
