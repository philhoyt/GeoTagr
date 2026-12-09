/**
 * The Location extension for QuickPostr's composer.
 *
 * The PHP half is GeoTagr\QuickPostr. This half registers the chip with
 * window.quickpostr and owns the value's shape: what "nothing to save" looks
 * like, and what is sent as `quickpostr_ext.geo`.
 */
import { __ } from '@wordpress/i18n';
import GeoChip from './GeoChip';

/** The value before a location is attached, and after it is cleared. */
export const EMPTY_GEO = {
	lat: null,
	lng: null,
	place: '',
	address: '',
	active: false,
};

/**
 * Whether the value carries nothing worth sending.
 *
 * An active-but-empty state (geolocation failed, nothing typed) is not a
 * location to save, and a dismissed chip is not one either.
 *
 * @param {Object} value The extension value.
 * @return {boolean} True when there is neither a coordinate nor a place name.
 */
export function isGeoEmpty(value) {
	if (!value?.active) {
		return true;
	}
	const hasCoords = value.lat !== null && value.lat !== undefined;
	const hasPlace = !!value.place?.trim();
	return !hasCoords && !hasPlace;
}

/**
 * The quickpostr_ext.geo payload.
 *
 * Coordinates are omitted rather than sent as null when geolocation failed:
 * the schema types them as numbers, so null would fail validation, and a
 * (float) cast of null would tag the post at 0,0. Empty strings are omitted
 * because there is nothing to write.
 *
 * @param {Object} value The extension value.
 * @return {Object} Some of lat, lng, place, address.
 */
export function serializeGeo(value) {
	const geo = {};
	if (value.lat !== null && value.lat !== undefined) {
		geo.lat = value.lat;
		geo.lng = value.lng;
	}
	if (value.place) {
		geo.place = value.place;
	}
	if (value.address) {
		geo.address = value.address;
	}
	return geo;
}

/**
 * Adapter from the extension contract to GeoChip's props.
 *
 * @param {Object}              props
 * @param {Object}              props.value    The location value.
 * @param {(v: Object) => void} props.setValue Replaces the value.
 * @param {boolean}             props.isOpen   Whether this chip's panel is open.
 * @param {() => void}          props.onToggle Opens or closes the panel.
 * @param {Object}              props.context  Composer state; `busy` is used.
 * @param {Object}              props.config   GeoTagr\QuickPostr::config().
 */
export function GeoExtensionChip({
	value,
	setValue,
	isOpen,
	onToggle,
	context,
	config,
}) {
	return (
		<GeoChip
			geoData={value}
			onLocationSelect={(result) => setValue({ ...result, active: true })}
			onDismiss={() => setValue(EMPTY_GEO)}
			isOpen={isOpen}
			onToggle={onToggle}
			busy={!!context?.busy}
			geocoding={config}
		/>
	);
}

/**
 * Register the geo extension with QuickPostr.
 *
 * Priority 25 keeps Location after the built-in title (10) and date (20)
 * chips, where it has always been. The value persists across posts: a
 * scheduled post keeps the location for the next one, and publishing
 * reloads the page anyway.
 *
 * Nothing is registered when `geo` is already taken. That is QuickPostr
 * 0.21.0, which registers its own Location chip before any companion runs
 * and does not yet know to stand down; the chip the user sees is then that
 * one, and this script simply stays out of the way.
 *
 * @param {Object} registry The window.quickpostr registry.
 * @return {boolean} Whether the extension was registered.
 */
export function registerGeoExtension(registry) {
	if (!registry || typeof registry.registerExtension !== 'function') {
		return false;
	}
	const taken = (registry.getExtensions?.() ?? []).some(
		(extension) => extension.name === 'geo'
	);
	if (taken) {
		return false;
	}
	return registry.registerExtension('geo', {
		label: __('Location', 'geotagr'),
		priority: 25,
		initialValue: () => EMPTY_GEO,
		isEmpty: isGeoEmpty,
		serialize: serializeGeo,
		persist: true,
		chip: GeoExtensionChip,
	});
}
