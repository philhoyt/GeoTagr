/**
 * Map adapters: one interface over Leaflet and Google Maps.
 *
 * Google's terms forbid showing its geocoding results on a non-Google map,
 * so the map follows the geocoding provider: Nominatim draws Leaflet with
 * OpenStreetMap tiles, Google draws a Google map, and Google without a
 * browser Maps key draws nothing at all, never an OpenStreetMap fallback.
 */
import { config } from '../../geocoding';
import { createGoogleMap } from './google';
import { createLeafletMap } from './leaflet';

/**
 * @typedef {Object} MapOptions
 * @property {[number, number]}                   center      Initial centre.
 * @property {number}                             zoom        Initial zoom.
 * @property {?[number, number]}                  point       Initial marker, if any.
 * @property {boolean}                            interactive Whether clicks and marker drags pick a point.
 * @property {(lat: number, lng: number) => void} onPick      Called with a picked point.
 */

/**
 * @typedef {Object} MapHandle
 * @property {(lat: number, lng: number) => void} setPoint   Show the marker at a point, recentring when it is out of view.
 * @property {() => void}                         clearPoint Remove the marker.
 * @property {() => void}                         resize     Re-measure the container.
 * @property {() => void}                         destroy    Tear the map down.
 */

/**
 * The map factory for the current provider, or null when no map may be drawn.
 *
 * @return {?((container: HTMLElement, options: MapOptions) => Promise<MapHandle>)} Factory.
 */
export function pickMapFactory() {
	if (config().provider === 'nominatim') {
		return createLeafletMap;
	}
	return window.geoTagrData?.googleMapsKey ? createGoogleMap : null;
}
