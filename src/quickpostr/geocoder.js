import { createGeocoder } from '../geocoding';

/**
 * A result in QuickPostr's shape, which calls the place name `place`.
 *
 * @param {{lat: number, lng: number, name: string, address: string}} result Geocoder result.
 * @return {{lat: number, lng: number, place: string, address: string}} The same location.
 */
function toPlace({ lat, lng, name, address }) {
	return { lat, lng, place: name ?? '', address: address ?? '' };
}

/**
 * The shared geocoder, set up from QuickPostr's settings and answering in
 * QuickPostr's shape.
 *
 * @param {?{provider?: string, proxyUrl?: string, nonce?: string}} geocoding GeoTagr\QuickPostr::config().
 * @return {{usesNominatim: boolean, search: (query: string, bias?: ?{lat: number, lng: number}) => Promise<Array<{lat: number, lng: number, place: string, address: string}>>, reverse: (lat: number, lng: number) => Promise<{lat: number, lng: number, place: string, address: string}>}}
 *   Both methods reject on a network or provider error.
 */
export default function quickPostrGeocoder(geocoding) {
	const geocoder = createGeocoder(geocoding ?? {});

	return {
		usesNominatim: geocoder.usesNominatim,
		search: (query, bias = null) =>
			geocoder
				.search(query, bias)
				.then((results) => results.map(toPlace)),
		reverse: (lat, lng) => geocoder.reverse(lat, lng).then(toPlace),
	};
}
