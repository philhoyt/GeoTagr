import { useState } from '@wordpress/element';
import { roundCoord } from '../coords';
import quickPostrGeocoder from './geocoder';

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
 * Hook wrapping the browser Geolocation API + provider-aware reverse geocode,
 * on the shared geocoder (src/geocoding.js): Google through GeoTagr's proxy,
 * which keeps the API key out of the browser, otherwise Nominatim.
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

			try {
				return await quickPostrGeocoder(geocoding).reverse(lat, lng);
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
