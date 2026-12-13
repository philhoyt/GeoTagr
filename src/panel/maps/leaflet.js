/**
 * Leaflet + OpenStreetMap tiles map adapter, used with the Nominatim provider.
 *
 * Implements the adapter interface described in ./index.js.
 */
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { LOCATED_ZOOM } from './constants';

// Fix Leaflet's broken default icon path when bundled with webpack.
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
	iconRetinaUrl: new URL(
		'leaflet/dist/images/marker-icon-2x.png',
		import.meta.url
	).href,
	iconUrl: new URL('leaflet/dist/images/marker-icon.png', import.meta.url)
		.href,
	shadowUrl: new URL('leaflet/dist/images/marker-shadow.png', import.meta.url)
		.href,
});

/**
 * Create a Leaflet map in a container.
 *
 * @param {HTMLElement}                  container Map container.
 * @param {import('./index').MapOptions} options   Initial view and behaviour.
 * @return {Promise<import('./index').MapHandle>} The map handle.
 */
export async function createLeafletMap(container, options) {
	const { center, zoom, point, interactive, onPick } = options;
	const map = L.map(container, { zoomControl: true }).setView(center, zoom);

	L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
		attribution:
			'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
		maxZoom: 19,
	}).addTo(map);

	let marker = null;

	function placeMarker(latLng) {
		if (marker) {
			marker.setLatLng(latLng);
			return;
		}
		marker = L.marker(latLng, { draggable: interactive }).addTo(map);
		if (interactive) {
			marker.on('dragend', () => {
				const { lat, lng } = marker.getLatLng();
				onPick(lat, lng);
			});
		}
	}

	if (point) {
		placeMarker(point);
	}
	if (interactive) {
		map.on('click', (e) => onPick(e.latlng.lat, e.latlng.lng));
	}

	return {
		setPoint(lat, lng) {
			placeMarker([lat, lng]);
			// A pick inside a close-up view only moves the marker; anything
			// else recentres at least at city zoom.
			const current = map.getZoom();
			if (
				current < LOCATED_ZOOM ||
				!map.getBounds().contains([lat, lng])
			) {
				map.setView([lat, lng], Math.max(current, LOCATED_ZOOM));
			}
		},
		clearPoint() {
			if (marker) {
				marker.remove();
				marker = null;
			}
		},
		resize() {
			map.invalidateSize();
		},
		destroy() {
			map.remove();
		},
	};
}
