import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { speak } from '@wordpress/a11y';
import { geocodeReverse, geocodeSearch } from '../geocoding';
import { announceResult } from '../announce';
import { geolocationErrorMessage } from '../geolocation-errors';
import {
	classifySearchInput,
	parseGoogleMapsUrl,
	resolveMapLink,
} from '../map-links';
import { MAX_LAT, MAX_LNG, roundCoord } from '../coords';

/**
 * Minimum spacing between geocoding requests. The Nominatim usage policy
 * allows one per second; the same pacing is used for every provider.
 */
const MIN_INTERVAL_MS = 1000;

/** A plain decimal number: optional minus, digits, optional fraction. */
const DECIMAL = /^-?\d+(\.\d+)?$/;

// Shared by every draft in the tab, so reopening the modal does not reset it.
let lastRequestAt = 0;

/**
 * Parse one coordinate field strictly: empty or malformed text is never 0.
 *
 * @param {string} text  Field text.
 * @param {number} limit Largest allowed absolute value (MAX_LAT or MAX_LNG).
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
	const lat = parseCoord(latText, MAX_LAT);
	const lng = parseCoord(lngText, MAX_LNG);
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
 * The error for search-box input that is a URL but not a readable location.
 *
 * @param {string} reason 'no-pin', 'not-google' or 'unreachable'.
 * @return {string} Message.
 */
function linkError(reason) {
	if (reason === 'no-pin') {
		return __(
			'That link has no pin in it. Drop a pin in Google Maps and share that.',
			'geotagr'
		);
	}
	if (reason === 'not-google') {
		return __('Only Google Maps links are supported.', 'geotagr');
	}
	return __('Could not open that link.', 'geotagr');
}

/**
 * Announce the count of search results.
 *
 * @param {number} count Results found.
 */
function announceCount(count) {
	speak(
		count
			? sprintf(
					/* translators: %d: number of results. */
					_n(
						'%d result found.',
						'%d results found.',
						count,
						'geotagr'
					),
					count
				)
			: __('No results found.', 'geotagr')
	);
}

/**
 * Run a geocoding request no sooner than MIN_INTERVAL_MS after the last.
 *
 * The slot is reserved when the request is queued, not when it runs, so
 * requests queued within the same second are spaced out rather than all
 * firing together when their timers expire. A run that turns out to be
 * stale still uses its slot.
 *
 * @param {Set<number>} timers Pending timer ids, cleared on unmount.
 * @param {() => void}  run    The request.
 */
function schedule(timers, run) {
	const now = Date.now();
	lastRequestAt = Math.max(now, lastRequestAt + MIN_INTERVAL_MS);
	const id = setTimeout(() => {
		timers.delete(id);
		run();
	}, lastRequestAt - now);
	timers.add(id);
}

/**
 * The location picker's working copy, separate from the post until applied.
 *
 * Every action that changes the location bumps a revision; a lookup whose
 * revision is no longer current is dropped, so a slow answer never
 * overwrites a newer pick, result or typed value. Every search, and every
 * location change, bumps the search sequence too, so a slow result list or
 * short-link answer never lands after something newer.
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
	// Bumped when the user types a place or address, so a reverse lookup
	// still in flight never overwrites it. Separate from the revision: the
	// point is unchanged, so a pending short-link resolve stays valid.
	const lookupRef = useRef(0);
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

	/**
	 * Start a new search, dropping any search or link lookup in flight.
	 *
	 * @return {number} The new search sequence.
	 */
	const nextSearch = useCallback(() => {
		const seq = ++searchSeqRef.current;
		setError('');
		setSearching(false);
		return seq;
	}, []);

	const textSearch = useCallback(
		(query) => {
			const seq = nextSearch();
			setSearching(true);
			schedule(timersRef.current, () => {
				// Superseded while queued: send nothing.
				if (seq !== searchSeqRef.current) {
					return;
				}
				geocodeSearch(query)
					.then((found) => {
						if (seq === searchSeqRef.current) {
							setResults(found);
							announceCount(found.length);
						}
					})
					.catch(() => {
						if (seq === searchSeqRef.current) {
							setResults([]);
							setError(
								__(
									'Search failed. Please try again.',
									'geotagr'
								)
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
		},
		[nextSearch]
	);

	const selectResult = useCallback((result) => {
		revisionRef.current++;
		searchSeqRef.current++;
		setSearching(false);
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
		const lookup = ++lookupRef.current;
		const live = () =>
			revision === revisionRef.current && lookup === lookupRef.current;
		searchSeqRef.current++;
		setSearching(false);
		const roundedLat = roundCoord(lat);
		const roundedLng = roundCoord(lng);
		const usable = parseCoords(
			coordText(roundedLat),
			coordText(roundedLng)
		).valid;
		setError('');
		setLocating(false);
		setReversing(usable);
		// A new point makes the old names stale; the lookup refills them.
		setFields({
			latText: coordText(roundedLat),
			lngText: coordText(roundedLng),
			place: '',
			address: '',
			fromLookup: true,
		});
		// Out of range or 0,0: the fields show why, and nothing is sent.
		if (!usable) {
			return;
		}
		schedule(timersRef.current, () => {
			if (!live()) {
				return;
			}
			geocodeReverse(roundedLat, roundedLng)
				.then((result) => {
					if (!live()) {
						return;
					}
					if (!result) {
						speak(
							__(
								'Coordinates set. No place name found.',
								'geotagr'
							)
						);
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
					if (live()) {
						setError(
							__(
								'Could not look up this point. Enter the place name and address by hand.',
								'geotagr'
							)
						);
					}
				})
				.finally(() => {
					if (live()) {
						setReversing(false);
					}
				});
		});
	}, []);

	/**
	 * Pick a point read from pasted text or a link, replacing old results.
	 *
	 * @param {number} lat     Latitude.
	 * @param {number} lng     Longitude.
	 * @param {string} message What to announce.
	 */
	const pickFromInput = useCallback(
		(lat, lng, message) => {
			setResults([]);
			setHasSearched(false);
			pickPoint(lat, lng);
			speak(message);
		},
		[pickPoint]
	);

	const resolveShortLink = useCallback(
		(link) => {
			const seq = nextSearch();
			const revision = revisionRef.current;
			const current = () =>
				seq === searchSeqRef.current &&
				revision === revisionRef.current;
			setSearching(true);
			resolveMapLink(link)
				.then((target) => {
					if (!current()) {
						return;
					}
					setSearching(false);
					const read = parseGoogleMapsUrl(target);
					if (read.ok) {
						pickFromInput(
							read.lat,
							read.lng,
							__('Location read from the link.', 'geotagr')
						);
					} else {
						setError(linkError(read.reason));
					}
				})
				.catch(() => {
					if (current()) {
						setSearching(false);
						setError(linkError('unreachable'));
					}
				});
		},
		[nextSearch, pickFromInput]
	);

	const search = useCallback(
		(query) => {
			if (!query.trim()) {
				setError(__('Enter a place or address to search.', 'geotagr'));
				return;
			}
			const input = classifySearchInput(query);
			if (input.kind === 'text') {
				textSearch(query);
				return;
			}
			if (input.kind === 'short-link') {
				resolveShortLink(input.url);
				return;
			}
			nextSearch();
			if (input.kind === 'coords') {
				pickFromInput(
					input.lat,
					input.lng,
					__('Location read from the coordinates.', 'geotagr')
				);
			} else if (input.kind === 'maps-url' && input.result.ok) {
				pickFromInput(
					input.result.lat,
					input.result.lng,
					__('Location read from the link.', 'geotagr')
				);
			} else {
				setError(
					linkError(
						input.kind === 'other-url'
							? 'not-google'
							: input.result.reason
					)
				);
			}
		},
		[textSearch, resolveShortLink, nextSearch, pickFromInput]
	);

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
				setError(geolocationErrorMessage(err));
			}
		);
	}, [pickPoint]);

	const setCoordText = useCallback((key, text) => {
		revisionRef.current++;
		searchSeqRef.current++;
		setSearching(false);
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
		// A hand edit wins over a reverse lookup still running.
		lookupRef.current++;
		setReversing(false);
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
