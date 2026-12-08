import { useState } from '@wordpress/element';

const NOMINATIM = 'https://nominatim.openstreetmap.org';

/**
 * Hook wrapping the browser Geolocation API + provider-aware reverse geocode.
 *
 * Google uses GeoTagr's server-side proxy (keeps the API key out of the
 * browser). All other providers call Nominatim directly.
 *
 * @param {Object} geocoding GeoTagr\QuickPostr::config(): provider, proxyUrl, nonce.
 * @return {{detect: () => Promise<{lat: number, lng: number, place: string, address: string}>, loading: boolean}}
 *   detect() requests the user's position, reverse-geocodes it and resolves
 *   to the location; it rejects with a GeolocationPositionError (with .code)
 *   on denial or failure.
 */
export default function useGeoLocation(geocoding) {
	const [loading, setLoading] = useState(false);

	async function detect() {
		if (!navigator.geolocation) {
			throw new Error('geolocation-unavailable');
		}

		setLoading(true);

		try {
			const position = await new Promise((resolve, reject) => {
				navigator.geolocation.getCurrentPosition(resolve, reject, {
					timeout: 10000,
					maximumAge: 60000,
				});
			});

			const { latitude: lat, longitude: lng } = position.coords;
			const provider = geocoding?.provider ?? 'nominatim';

			if (provider === 'google' && geocoding?.proxyUrl) {
				const url = new URL(geocoding.proxyUrl);
				url.searchParams.set('type', 'reverse');
				url.searchParams.set('lat', lat);
				url.searchParams.set('lng', lng);

				const res = await fetch(url.toString(), {
					headers: { 'X-WP-Nonce': geocoding.nonce ?? '' },
				});
				const data = await res.json();

				return {
					lat,
					lng,
					place: data?.name || '',
					address: data?.address || '',
				};
			}

			// Nominatim (default, also used as Mapbox fallback).
			const qs = new URLSearchParams({ lat, lon: lng, format: 'json' });
			const res = await fetch(`${NOMINATIM}/reverse?${qs}`);
			const data = await res.json();

			const place =
				data.name ||
				(data.display_name
					? data.display_name.split(',')[0].trim()
					: '');

			return {
				lat,
				lng,
				place,
				address: data.display_name || '',
			};
		} finally {
			setLoading(false);
		}
	}

	return { detect, loading };
}
