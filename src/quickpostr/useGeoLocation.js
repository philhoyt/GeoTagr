import { useState } from '@wordpress/element';
import { NOMINATIM_BASE, nominatimFetch } from '../nominatim';
import { roundCoord } from '../coords';
import { jsonOrReject } from '../geocoding';

/** getCurrentPosition() options: give up after 10 s, accept a fix up to a minute old. */
const POSITION_OPTIONS = { timeout: 10000, maximumAge: 60000 };

/**
 * Ask the browser for the device position.
 *
 * @return {Promise<GeolocationPosition>} Rejects with the GeolocationPositionError.
 */
function getPosition() {
	return new Promise((resolve, reject) => {
		navigator.geolocation.getCurrentPosition(
			resolve,
			reject,
			POSITION_OPTIONS
		);
	});
}

/**
 * Reverse geocode through GeoTagr's server-side Google proxy.
 *
 * @param {number} lat       Latitude.
 * @param {number} lng       Longitude.
 * @param {Object} geocoding GeoTagr\QuickPostr::config(): proxyUrl, nonce.
 * @return {Promise<{lat: number, lng: number, place: string, address: string}>} The location. Rejects on an error status.
 */
async function reverseViaProxy(lat, lng, geocoding) {
	const url = new URL(geocoding.proxyUrl);
	url.searchParams.set('type', 'reverse');
	url.searchParams.set('lat', lat);
	url.searchParams.set('lng', lng);

	const res = await fetch(url.toString(), {
		headers: { 'X-WP-Nonce': geocoding.nonce ?? '' },
	});
	const data = await jsonOrReject(res);

	return {
		lat,
		lng,
		place: data?.name || '',
		address: data?.address || '',
	};
}

/**
 * Reverse geocode with Nominatim, taking the first address segment as the
 * place when Nominatim has no name for the spot.
 *
 * @param {number} lat Latitude.
 * @param {number} lng Longitude.
 * @return {Promise<{lat: number, lng: number, place: string, address: string}>} The location; empty names for a spot Nominatim cannot name. Rejects on an error status.
 */
async function reverseViaNominatim(lat, lng) {
	const qs = new URLSearchParams({ lat, lon: lng, format: 'json' });
	const res = await nominatimFetch(`${NOMINATIM_BASE}/reverse?${qs}`);
	const data = await jsonOrReject(res);

	const place =
		data.name ||
		(data.display_name ? data.display_name.split(',')[0].trim() : '');

	return {
		lat,
		lng,
		place,
		address: data.display_name || '',
	};
}

/**
 * Hook wrapping the browser Geolocation API + provider-aware reverse geocode.
 *
 * Google uses GeoTagr's server-side proxy (keeps the API key out of the
 * browser). All other providers call Nominatim directly.
 *
 * @param {Object} geocoding GeoTagr\QuickPostr::config(): provider, proxyUrl, nonce.
 * @return {{detect: () => Promise<{lat: number, lng: number, place: string, address: string, lookupFailed?: boolean}>, loading: boolean}}
 *   detect() requests the user's position, reverse-geocodes it and resolves
 *   to the location, coordinates rounded to five decimals. It rejects with
 *   Error('geolocation-unavailable') when the browser has no Geolocation
 *   API, the GeolocationPositionError (with .code) on denial, timeout or
 *   no fix. A failed reverse lookup does not reject: the position still
 *   resolves, with empty names and lookupFailed: true.
 */
export default function useGeoLocation(geocoding) {
	const [loading, setLoading] = useState(false);

	async function detect() {
		if (!navigator.geolocation) {
			throw new Error('geolocation-unavailable');
		}

		setLoading(true);

		try {
			const { coords } = await getPosition();
			const lat = roundCoord(coords.latitude);
			const lng = roundCoord(coords.longitude);
			const provider = geocoding?.provider ?? 'nominatim';

			try {
				// Nominatim unless Google is proxied.
				return provider === 'google' && geocoding?.proxyUrl
					? await reverseViaProxy(lat, lng, geocoding)
					: await reverseViaNominatim(lat, lng);
			} catch {
				// The position is good; only its name is missing.
				return { lat, lng, place: '', address: '', lookupFailed: true };
			}
		} finally {
			setLoading(false);
		}
	}

	return { detect, loading };
}
