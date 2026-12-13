/**
 * Google Maps adapter, used when Google is the geocoding provider.
 *
 * Implements the adapter interface described in ./index.js, with an
 * Advanced Marker (google.maps.Marker is deprecated since February 2024).
 */
import { LOCATED_ZOOM } from './constants';
import { loadGoogleMaps } from './google-loader';

/**
 * Google's map ID for trying features that need one; Google says it is
 * not meant for production, so the settings page asks for a real one.
 */
const DEMO_MAP_ID = 'DEMO_MAP_ID';

/**
 * Read a coordinate from a LatLng (methods) or a LatLngLiteral (numbers).
 *
 * @param {Object} position LatLng or LatLngLiteral.
 * @return {{lat: number, lng: number}} Plain numbers.
 */
function toPlain(position) {
	return typeof position.lat === 'function'
		? { lat: position.lat(), lng: position.lng() }
		: { lat: position.lat, lng: position.lng };
}

/**
 * Create a Google map in a container.
 *
 * @param {HTMLElement}                  container Map container.
 * @param {import('./index').MapOptions} options   Initial view and behaviour.
 * @return {Promise<import('./index').MapHandle>} The map handle.
 */
export async function createGoogleMap(container, options) {
	const { center, zoom, point, interactive, onPick } = options;
	const { googleMapsKey = '', googleMapId = '' } = window.geoTagrData ?? {};
	const { Map, AdvancedMarkerElement } = await loadGoogleMaps(googleMapsKey);

	const map = new Map(container, {
		center: { lat: center[0], lng: center[1] },
		zoom,
		mapId: googleMapId || DEMO_MAP_ID,
		disableDefaultUI: true,
		zoomControl: true,
		fullscreenControl: interactive,
		clickableIcons: false,
		gestureHandling: interactive ? 'greedy' : 'cooperative',
	});
	const listeners = [];
	let marker = null;

	function placeMarker(lat, lng) {
		if (marker) {
			marker.position = { lat, lng };
			return;
		}
		marker = new AdvancedMarkerElement({
			map,
			position: { lat, lng },
			gmpDraggable: interactive,
		});
		if (interactive) {
			marker.addEventListener('gmp-dragend', () => {
				const picked = toPlain(marker.position);
				onPick(picked.lat, picked.lng);
			});
		}
	}

	if (point) {
		placeMarker(point[0], point[1]);
	}
	if (interactive) {
		listeners.push(
			map.addListener('click', (e) => {
				if (e.latLng) {
					const picked = toPlain(e.latLng);
					onPick(picked.lat, picked.lng);
				}
			})
		);
	}

	return {
		setPoint(lat, lng) {
			placeMarker(lat, lng);
			// A pick inside a close-up view only moves the marker; anything
			// else recentres at least at city zoom.
			const current = map.getZoom() ?? zoom;
			const inView = map.getBounds()?.contains({ lat, lng });
			if (current < LOCATED_ZOOM || !inView) {
				map.setCenter({ lat, lng });
				map.setZoom(Math.max(current, LOCATED_ZOOM));
			}
		},
		clearPoint() {
			if (marker) {
				marker.map = null;
				marker = null;
			}
		},
		// Google re-measures its container by itself.
		resize() {},
		destroy() {
			listeners.forEach((listener) => listener.remove());
			if (marker) {
				marker.map = null;
			}
			container.replaceChildren();
		},
	};
}
