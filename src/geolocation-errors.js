/**
 * User-facing messages for a failed "Use my location".
 *
 * The browser's own GeolocationPositionError.message is untranslated and
 * worded for developers, so it is never shown; the error code is.
 */
import { __ } from '@wordpress/i18n';

/**
 * GeolocationPositionError codes, as the Geolocation API defines them. Read
 * here rather than from the global, which not every environment exposes.
 */
const GEOLOCATION_ERROR = {
	PERMISSION_DENIED: 1,
	POSITION_UNAVAILABLE: 2,
	TIMEOUT: 3,
};

/**
 * The message for a failed position request.
 *
 * @param {?{code?: number, message?: string}} err GeolocationPositionError, Error('geolocation-unavailable'), or anything else.
 * @return {string} Translated message, one sentence.
 */
export function geolocationErrorMessage(err) {
	switch (err?.code) {
		case GEOLOCATION_ERROR.PERMISSION_DENIED:
			return __('Location permission denied.', 'geotagr');
		case GEOLOCATION_ERROR.POSITION_UNAVAILABLE:
			return __('Location unavailable.', 'geotagr');
		case GEOLOCATION_ERROR.TIMEOUT:
			return __('Location request timed out.', 'geotagr');
	}
	if (err?.message === 'geolocation-unavailable') {
		return __('Geolocation is not supported by your browser.', 'geotagr');
	}
	return __('Could not detect your location.', 'geotagr');
}
