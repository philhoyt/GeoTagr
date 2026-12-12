import { __ } from '@wordpress/i18n';
import useLocationMap from './useLocationMap';

/**
 * Why no map is shown, with a settings link for users who can fix it.
 *
 * @param {Object} props
 * @param {string} props.status 'unavailable' or 'error'.
 */
function MapProblem({ status }) {
	const settingsUrl = window.geoTagrData?.settingsUrl;
	const message =
		status === 'error'
			? __('Google Maps failed to load.', 'geotagr')
			: __(
					'Map unavailable: no Google Maps browser key is saved.',
					'geotagr'
				);
	return (
		<p className="geo-tagr-map-problem">
			{message}{' '}
			{settingsUrl && (
				<a href={settingsUrl}>
					{__('Open GeoTagr settings', 'geotagr')}
				</a>
			)}
		</p>
	);
}

/**
 * The provider's map for a point: Leaflet for Nominatim, Google for Google.
 *
 * @param {Object}                             props
 * @param {?number}                            props.lat           Latitude.
 * @param {?number}                            props.lng           Longitude.
 * @param {boolean}                            props.hasPoint      Whether lat/lng are a real location.
 * @param {boolean}                            [props.interactive] Whether clicks and drags pick a point.
 * @param {(lat: number, lng: number) => void} [props.onPick]      Called with a picked point.
 * @param {string}                             props.className     Container class (sets the height).
 * @param {string}                             props.label         Accessible name of the map region.
 * @param {string}                             props.note          Screen-reader note on how to set the location without the map.
 */
export default function LocationMap({
	lat,
	lng,
	hasPoint,
	interactive = false,
	onPick,
	className,
	label,
	note,
}) {
	const { containerRef, status } = useLocationMap({
		lat,
		lng,
		hasPoint,
		interactive,
		onPick,
	});

	if (status === 'unavailable') {
		return <MapProblem status={status} />;
	}

	return (
		<>
			<div
				ref={containerRef}
				className={className}
				role="region"
				aria-label={label}
			/>
			{status === 'error' && <MapProblem status={status} />}
			<p className="screen-reader-text">{note}</p>
		</>
	);
}
