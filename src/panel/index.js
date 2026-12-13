import { registerPlugin } from '@wordpress/plugins';
import { PluginDocumentSettingPanel } from '@wordpress/editor';
import { useSelect } from '@wordpress/data';
import { useEntityProp } from '@wordpress/core-data';
import { Button } from '@wordpress/components';
import { useState, useRef, useCallback } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { speak } from '@wordpress/a11y';
import { LAT_KEY, LNG_KEY, PLACE_KEY, ADDRESS_KEY } from '../meta-keys';
import LocationMap from './LocationMap';
import LocationPickerModal from './LocationPickerModal';
// Not named style.scss: wp-scripts would split that into style-panel.css,
// which the editor does not enqueue; this lands in build/panel.css.
import './panel.scss';

function toNumber(value) {
	const n = typeof value === 'number' ? value : parseFloat(value);
	return Number.isFinite(n) ? n : null;
}

/**
 * The post's location meta, parsed, with a setter that merges partial edits.
 *
 * @return {{numLat: ?number, numLng: ?number, hasCoords: boolean, place: string, address: string, updateMeta: (patch: Object) => void}}
 *   Parsed coordinates (null when unset), whether they are a real location
 *   rather than core's 0,0 placeholder, the place and address, and updateMeta().
 */
function useGeoMeta() {
	const postType = useSelect(
		(select) => select('core/editor').getCurrentPostType(),
		[]
	);

	// Registered meta lives under the post record's `meta` property.
	const [meta, setMeta] = useEntityProp('postType', postType, 'meta');
	const stored = meta ?? {};

	// Keep the latest meta in a ref so the setter patches on top of the
	// current edits rather than a stale closure.
	const metaRef = useRef(stored);
	metaRef.current = stored;

	const numLat = toNumber(stored[LAT_KEY]);
	const numLng = toNumber(stored[LNG_KEY]);
	// Core returns 0 for an unset number meta, so 0,0 means "no location".
	const isPlaceholder = numLat === 0 && numLng === 0;

	/**
	 * Merge a partial change into the post's meta edits.
	 *
	 * Omits the 0,0 placeholder for unset coordinates so that editing an
	 * unrelated field never persists Null Island as a real location.
	 *
	 * @param {Object} patch Meta keys to change. Use null to delete a key.
	 */
	const updateMeta = useCallback(
		(patch) => {
			const current = metaRef.current;
			const next = { ...current, ...patch };
			const currentIsPlaceholder =
				toNumber(current[LAT_KEY]) === 0 &&
				toNumber(current[LNG_KEY]) === 0;
			if (currentIsPlaceholder) {
				if (!(LAT_KEY in patch)) {
					delete next[LAT_KEY];
				}
				if (!(LNG_KEY in patch)) {
					delete next[LNG_KEY];
				}
			}
			setMeta(next);
		},
		[setMeta]
	);

	return {
		numLat,
		numLng,
		hasCoords: numLat !== null && numLng !== null && !isPlaceholder,
		place: stored[PLACE_KEY] ?? '',
		address: stored[ADDRESS_KEY] ?? '',
		updateMeta,
	};
}

/**
 * The post's location as text: place, address and coordinates.
 *
 * @param {Object}  props
 * @param {?number} props.lat       Latitude.
 * @param {?number} props.lng       Longitude.
 * @param {boolean} props.hasCoords Whether lat/lng are a real location.
 * @param {string}  props.place     Place name.
 * @param {string}  props.address   Address.
 */
function LocationSummary({ lat, lng, hasCoords, place, address }) {
	if (!hasCoords && !place && !address) {
		return (
			<p className="geo-tagr-summary__empty">
				{__('No location set.', 'geotagr')}
			</p>
		);
	}
	return (
		<div className="geo-tagr-summary">
			{place && <p className="geo-tagr-summary__place">{place}</p>}
			{address && <p className="geo-tagr-summary__address">{address}</p>}
			{hasCoords && (
				<p className="geo-tagr-summary__coords">{`${lat}, ${lng}`}</p>
			)}
		</div>
	);
}

/**
 * Set/Change and Remove buttons for the post's location.
 *
 * @param {Object}     props
 * @param {boolean}    props.hasAnything   Whether any location field is set.
 * @param {Object}     props.openButtonRef Ref for the Set/Change button, focused after a removal.
 * @param {() => void} props.onOpen        Opens the location picker.
 * @param {() => void} props.onRemove      Clears the location.
 */
function LocationActions({ hasAnything, openButtonRef, onOpen, onRemove }) {
	return (
		<div className="geo-tagr-actions">
			<Button
				__next40pxDefaultSize
				ref={openButtonRef}
				variant="secondary"
				onClick={onOpen}
			>
				{hasAnything
					? __('Change location', 'geotagr')
					: __('Set location', 'geotagr')}
			</Button>
			{hasAnything && (
				<Button
					__next40pxDefaultSize
					variant="tertiary"
					isDestructive
					onClick={onRemove}
				>
					{__('Remove location', 'geotagr')}
				</Button>
			)}
		</div>
	);
}

function GeoTagrPanel() {
	const { numLat, numLng, hasCoords, place, address, updateMeta } =
		useGeoMeta();
	const [isOpen, setIsOpen] = useState(false);
	const openButtonRef = useRef(null);
	const hasAnything = hasCoords || !!place || !!address;

	function applyLocation(location) {
		updateMeta({
			[LAT_KEY]: location.lat,
			[LNG_KEY]: location.lng,
			[PLACE_KEY]: location.place,
			[ADDRESS_KEY]: location.address,
		});
	}

	function removeLocation() {
		// null deletes each key on save.
		updateMeta({
			[LAT_KEY]: null,
			[LNG_KEY]: null,
			[PLACE_KEY]: null,
			[ADDRESS_KEY]: null,
		});
		speak(__('Location removed.', 'geotagr'));
		// The Remove button is gone now; keep focus in the panel.
		openButtonRef.current?.focus();
	}

	return (
		<PluginDocumentSettingPanel
			name="geo-tagr-panel"
			className="geo-tagr-panel"
			title={__('GeoTagr', 'geotagr')}
		>
			<LocationSummary
				lat={numLat}
				lng={numLng}
				hasCoords={hasCoords}
				place={place}
				address={address}
			/>

			{hasCoords && (
				<LocationMap
					lat={numLat}
					lng={numLng}
					hasPoint
					className="geo-tagr-map"
					label={__('Location map preview', 'geotagr')}
					note={__(
						'The map is a preview only. Use the Change location button to set the location.',
						'geotagr'
					)}
				/>
			)}

			<LocationActions
				hasAnything={hasAnything}
				openButtonRef={openButtonRef}
				onOpen={() => setIsOpen(true)}
				onRemove={removeLocation}
			/>

			{isOpen && (
				<LocationPickerModal
					initial={{
						lat: hasCoords ? numLat : null,
						lng: hasCoords ? numLng : null,
						place,
						address,
					}}
					onApply={applyLocation}
					onClose={() => setIsOpen(false)}
				/>
			)}
		</PluginDocumentSettingPanel>
	);
}

registerPlugin('geo-tagr', { render: GeoTagrPanel });
