import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { speak } from '@wordpress/a11y';
import { geocodeReverse, geocodeSearch } from '../geocoding';
import { announceResult } from '../announce';

/** Stored precision: 5 decimals ≈ 1 m, more than the taxonomy's 4 needs. */
const COORD_PRECISION = 1e5;

/**
 * Minimum spacing between geocoding requests. The Nominatim usage policy
 * allows one per second; the same pacing is used for every provider.
 */
const MIN_INTERVAL_MS = 1000;

/** A plain decimal number: optional minus, digits, optional fraction. */
const DECIMAL = /^-?\d+(\.\d+)?$/;

// Shared by every draft in the tab, so reopening the modal does not reset it.
let lastRequestAt = 0;

export function roundCoord(value) {
	return Math.round(value * COORD_PRECISION) / COORD_PRECISION;
}

/**
 * Parse one coordinate field strictly: empty or malformed text is never 0.
 *
 * @param {string} text  Field text.
 * @param {number} limit Largest allowed absolute value (90 or 180).
 * @return {{value: ?number, error: string}} Parsed value, or null with an error.
 */
function parseCoord(text, limit) {
	const trimmed = text.trim();
	if (trimmed === '') {
		return { value: null, error: '' };
	}
	if (!DECIMAL.test(trimmed)) {
		return { value: null, error: __('Enter a number.', 'geotagr') };
	}
	const value = parseFloat(trimmed);
	if (Math.abs(value) > limit) {
		return {
			value: null,
			error: sprintf(
				/* translators: %1$d: 90 or 180. */
				__('Enter a value between -%1$d and %1$d.', 'geotagr'),
				limit
			),
		};
	}
	return { value, error: '' };
}

/**
 * Both coordinates, parsed and validated together.
 *
 * 0,0 is rejected because GeoTagr's meta uses it to mean "no location".
 *
 * @param {string} latText Latitude field text.
 * @param {string} lngText Longitude field text.
 * @return {{lat: ?number, lng: ?number, latError: string, lngError: string, valid: boolean}} Result.
 */
export function parseCoords(latText, lngText) {
	const lat = parseCoord(latText, 90);
	const lng = parseCoord(lngText, 180);
	let latError = lat.error;
	if (lat.value === 0 && lng.value === 0) {
		latError = __(
			'0, 0 is reserved for "no location". Enter another point.',
			'geotagr'
		);
	}
	const valid = lat.value !== null && lng.value !== null && !latError;
	return {
		lat: valid ? lat.value : null,
		lng: valid ? lng.value : null,
		latError,
		lngError: lng.error,
		valid,
	};
}

const coordText = (n) => (n === null || n === undefined ? '' : String(n));

/**
 * Run a geocoding request no sooner than MIN_INTERVAL_MS after the last.
 *
 * @param {Set<number>} timers Pending timer ids, cleared on unmount.
 * @param {() => void}  run    The request.
 */
function schedule(timers, run) {
	const wait = Math.max(0, lastRequestAt + MIN_INTERVAL_MS - Date.now());
	const id = setTimeout(() => {
		timers.delete(id);
		lastRequestAt = Date.now();
		run();
	}, wait);
	timers.add(id);
}

/**
 * The location picker's working copy, separate from the post until applied.
 *
 * Every action that changes the location bumps a revision; a lookup whose
 * revision is no longer current is dropped, so a slow answer never
 * overwrites a newer pick, result or typed value.
 *
 * @param {{lat: ?number, lng: ?number, place: string, address: string}} initial Starting values.
 * @return {Object} Draft fields, lookup state and actions; see the return statement.
 */
export default function useLocationDraft(initial) {
	const [fields, setFields] = useState(() => ({
		latText: coordText(initial.lat),
		lngText: coordText(initial.lng),
		place: initial.place ?? '',
		address: initial.address ?? '',
		// Whether place/address came from a lookup, and so go stale when the
		// coordinates change. Names the user typed are kept.
		fromLookup: false,
	}));
	const [results, setResults] = useState([]);
	const [searching, setSearching] = useState(false);
	const [hasSearched, setHasSearched] = useState(false);
	const [reversing, setReversing] = useState(false);
	const [locating, setLocating] = useState(false);
	const [error, setError] = useState('');

	const revisionRef = useRef(0);
	const searchSeqRef = useRef(0);
	const timersRef = useRef(new Set());

	useEffect(() => {
		const timers = timersRef.current;
		// The ref object, not its value: the cleanup bumps it so any lookup
		// still in flight after close is dropped.
		const revision = revisionRef;
		return () => {
			timers.forEach(clearTimeout);
			timers.clear();
			revision.current++;
		};
	}, []);

	const coords = parseCoords(fields.latText, fields.lngText);

	const search = useCallback((query) => {
		if (!query.trim()) {
			setError(__('Enter a place or address to search.', 'geotagr'));
			return;
		}
		const seq = ++searchSeqRef.current;
		setError('');
		setSearching(true);
		schedule(timersRef.current, () => {
			geocodeSearch(query)
				.then((found) => {
					if (seq !== searchSeqRef.current) {
						return;
					}
					setResults(found);
					speak(
						found.length
							? sprintf(
									/* translators: %d: number of results. */
									_n(
										'%d result found.',
										'%d results found.',
										found.length,
										'geotagr'
									),
									found.length
								)
							: __('No results found.', 'geotagr')
					);
				})
				.catch(() => {
					if (seq === searchSeqRef.current) {
						setResults([]);
						setError(
							__('Search failed. Please try again.', 'geotagr')
						);
					}
				})
				.finally(() => {
					if (seq === searchSeqRef.current) {
						setSearching(false);
						setHasSearched(true);
					}
				});
		});
	}, []);

	const selectResult = useCallback((result) => {
		revisionRef.current++;
		setReversing(false);
		setLocating(false);
		setError('');
		setFields({
			latText: coordText(roundCoord(result.lat)),
			lngText: coordText(roundCoord(result.lng)),
			place: result.name ?? '',
			address: result.address ?? '',
			fromLookup: true,
		});
		announceResult(result);
	}, []);

	const pickPoint = useCallback((lat, lng) => {
		const revision = ++revisionRef.current;
		const roundedLat = roundCoord(lat);
		const roundedLng = roundCoord(lng);
		setError('');
		setLocating(false);
		setReversing(true);
		// A new point makes the old names stale; the lookup refills them.
		setFields({
			latText: coordText(roundedLat),
			lngText: coordText(roundedLng),
			place: '',
			address: '',
			fromLookup: true,
		});
		schedule(timersRef.current, () => {
			if (revision !== revisionRef.current) {
				return;
			}
			geocodeReverse(roundedLat, roundedLng)
				.then((result) => {
					if (revision !== revisionRef.current || !result) {
						return;
					}
					setFields((prev) => ({
						...prev,
						place: result.name ?? '',
						address: result.address ?? '',
						fromLookup: true,
					}));
					announceResult(result);
				})
				.catch(() => {
					if (revision === revisionRef.current) {
						setError(
							__(
								'Could not look up this point. Enter the place name and address by hand.',
								'geotagr'
							)
						);
					}
				})
				.finally(() => {
					if (revision === revisionRef.current) {
						setReversing(false);
					}
				});
		});
	}, []);

	const locate = useCallback(() => {
		if (!navigator.geolocation) {
			setError(
				__('Geolocation is not supported by your browser.', 'geotagr')
			);
			return;
		}
		const revision = ++revisionRef.current;
		setError('');
		setLocating(true);
		navigator.geolocation.getCurrentPosition(
			(position) => {
				if (revision !== revisionRef.current) {
					return;
				}
				setLocating(false);
				pickPoint(position.coords.latitude, position.coords.longitude);
			},
			(err) => {
				if (revision !== revisionRef.current) {
					return;
				}
				setLocating(false);
				setError(
					err?.message ||
						__('Could not retrieve your location.', 'geotagr')
				);
			}
		);
	}, [pickPoint]);

	const setCoordText = useCallback((key, text) => {
		revisionRef.current++;
		setReversing(false);
		setLocating(false);
		setFields((prev) => ({
			...prev,
			[key]: text,
			place: prev.fromLookup ? '' : prev.place,
			address: prev.fromLookup ? '' : prev.address,
			fromLookup: false,
		}));
	}, []);

	const setDetail = useCallback((key, text) => {
		setFields((prev) => ({ ...prev, [key]: text, fromLookup: false }));
	}, []);

	return {
		latText: fields.latText,
		lngText: fields.lngText,
		place: fields.place,
		address: fields.address,
		coords,
		results,
		searching,
		hasSearched,
		reversing,
		locating,
		error,
		clearError: () => setError(''),
		isReady: coords.valid && !reversing && !locating,
		search,
		selectResult,
		pickPoint,
		locate,
		setLatText: (text) => setCoordText('latText', text),
		setLngText: (text) => setCoordText('lngText', text),
		setPlace: (text) => setDetail('place', text),
		setAddress: (text) => setDetail('address', text),
	};
}
