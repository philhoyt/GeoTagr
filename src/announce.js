/* Screen-reader announcement shared by the classic metabox and the panel. */

import { __, sprintf } from '@wordpress/i18n';
import { speak } from '@wordpress/a11y';

/**
 * Announce a geocoding result by its place name, or its address when it has none.
 *
 * Says nothing when the result has neither.
 *
 * @param {{name: string, address: string}} result Normalised geocoding result.
 */
export function announceResult(result) {
	const label = result.name || result.address;
	if (label) {
		speak(
			sprintf(
				/* translators: %s: place name or address. */
				__('Location found: %s', 'geotagr'),
				label
			)
		);
	}
}
