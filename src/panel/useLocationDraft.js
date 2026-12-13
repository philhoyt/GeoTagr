import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from '@wordpress/element';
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
 * Run a text search and store its results, unless a newer search started.
 *
 * @param {string}        query     Search text.
 * @param {() => boolean} isCurrent Whether this search is still the latest.
 * @param {Object}        set       The draft's state setters.
 */
function fetchResults(query, isCurrent, set) {
	geocodeSearch(query)
		.then((found) => {
			if (isCurrent()) {
				set.setResults(found);
				announceCount(found.length);
			}
		})
		.catch(() => {
			if (isCurrent()) {
				set.setResults([]);
				set.setError(__('Search failed. Please try again.', 'geotagr'));
			}
		})
		.finally(() => {
			if (isCurrent()) {
				set.setSearching(false);
				set.setHasSearched(true);
			}
		});
}

/**
 * Fill the place and address for a point, unless the draft moved on.
 *
 * @param {number}        lat  Latitude, already rounded.
 * @param {number}        lng  Longitude, already rounded.
 * @param {() => boolean} live Whether this lookup is still wanted.
 * @param {Object}        set  The draft's state setters.
 */
function fillNamesForPoint(lat, lng, live, set) {
	geocodeReverse(lat, lng)
		.then((result) => {
			if (!live()) {
				return;
			}
			if (!result) {
				speak(__('Coordinates set. No place name found.', 'geotagr'));
				return;
			}
			set.setFields((prev) => ({
				...prev,
				place: result.name ?? '',
				address: result.address ?? '',
				fromLookup: true,
			}));
			announceResult(result);
		})
		.catch(() => {
			if (live()) {
				set.setError(
					__(
						'Could not look up this point. Enter the place name and address by hand.',
						'geotagr'
					)
				);
			}
		})
		.finally(() => {
			if (live()) {
				set.setReversing(false);
			}
		});
}

/**
 * Make a search result the draft's location, dropping lookups in flight.
 *
 * @param {Object} result A geocodeSearch() result.
 * @param {Object} guards revisionRef and searchSeqRef.
 * @param {Object} set    The draft's state setters.
 */
function applyResult(result, guards, set) {
	guards.revisionRef.current++;
	guards.searchSeqRef.current++;
	set.setSearching(false);
	set.setReversing(false);
	set.setLocating(false);
	set.setError('');
	set.setFields({
		latText: coordText(roundCoord(result.lat)),
		lngText: coordText(roundCoord(result.lng)),
		place: result.name ?? '',
		address: result.address ?? '',
		fromLookup: true,
	});
	announceResult(result);
}

/**
 * Resolve a short map link and pick the point it leads to.
 *
 * @param {string}                                              link          Short link.
 * @param {() => boolean}                                       current       Whether this lookup is still wanted.
 * @param {Object}                                              set           The draft's state setters.
 * @param {(lat: number, lng: number, message: string) => void} pickFromInput Picks a point and announces it.
 */
function readShortLink(link, current, set, pickFromInput) {
	resolveMapLink(link)
		.then((target) => {
			if (!current()) {
				return;
			}
			set.setSearching(false);
			const read = parseGoogleMapsUrl(target);
			if (read.ok) {
				pickFromInput(
					read.lat,
					read.lng,
					__('Location read from the link.', 'geotagr')
				);
			} else {
				set.setError(linkError(read.reason));
			}
		})
		.catch(() => {
			if (current()) {
				set.setSearching(false);
				set.setError(linkError('unreachable'));
			}
		});
}

/**
 * The point a pasted value names, or the error to show for it.
 *
 * @param {Object} input A non-text, non-short-link classifySearchInput() result.
 * @return {{lat: number, lng: number, message: string}|{error: string}} Point and announcement, or error.
 */
function pointFromInput(input) {
	if (input.kind === 'coords') {
		return {
			lat: input.lat,
			lng: input.lng,
			message: __('Location read from the coordinates.', 'geotagr'),
		};
	}
	if (input.kind === 'maps-url' && input.result.ok) {
		return {
			lat: input.result.lat,
			lng: input.result.lng,
			message: __('Location read from the link.', 'geotagr'),
		};
	}
	return {
		error: linkError(
			input.kind === 'other-url' ? 'not-google' : input.result.reason
		),
	};
}

/**
 * The point side of the draft: picking a point and the device location.
 *
 * @param {Object} guards revisionRef, lookupRef, searchSeqRef and timersRef.
 * @param {Object} set    The draft's state setters.
 * @return {Object} pickPoint and locate.
 */
function useDraftPoint(guards, set) {
	const { revisionRef, lookupRef, searchSeqRef, timersRef } = guards;

	const pickPoint = useCallback(
		(lat, lng) => {
			const revision = ++revisionRef.current;
			const lookup = ++lookupRef.current;
			const live = () =>
				revision === revisionRef.current &&
				lookup === lookupRef.current;
			searchSeqRef.current++;
			const roundedLat = roundCoord(lat);
			const roundedLng = roundCoord(lng);
			const usable = parseCoords(
				coordText(roundedLat),
				coordText(roundedLng)
			).valid;
			set.setSearching(false);
			set.setError('');
			set.setLocating(false);
			set.setReversing(usable);
			// A new point makes the old names stale; the lookup refills them.
			set.setFields({
				latText: coordText(roundedLat),
				lngText: coordText(roundedLng),
				place: '',
				address: '',
				fromLookup: true,
			});
			// Out of range or 0,0: the fields show why, and nothing is sent.
			if (usable) {
				schedule(timersRef.current, () => {
					if (live()) {
						fillNamesForPoint(roundedLat, roundedLng, live, set);
					}
				});
			}
		},
		[revisionRef, lookupRef, searchSeqRef, timersRef, set]
	);

	const locate = useCallback(() => {
		if (!navigator.geolocation) {
			set.setError(geolocationErrorMessage(null));
			return;
		}
		const revision = ++revisionRef.current;
		const current = () => revision === revisionRef.current;
		set.setError('');
		set.setLocating(true);
		navigator.geolocation.getCurrentPosition(
			(position) => {
				if (current()) {
					set.setLocating(false);
					pickPoint(
						position.coords.latitude,
						position.coords.longitude
					);
				}
			},
			(err) => {
				if (current()) {
					set.setLocating(false);
					set.setError(geolocationErrorMessage(err));
				}
			}
		);
	}, [revisionRef, set, pickPoint]);

	return { pickPoint, locate };
}

/**
 * Hand edits to the draft's fields.
 *
 * A typed coordinate is a new location: lookups in flight are dropped and
 * names a lookup filled are cleared. A typed name only stops a reverse
 * lookup from overwriting it.
 *
 * @param {Object} guards revisionRef, lookupRef and searchSeqRef.
 * @param {Object} set    The draft's state setters.
 * @return {Object} setCoordText and setDetail.
 */
function useDraftTyping(guards, set) {
	const { revisionRef, lookupRef, searchSeqRef } = guards;

	const setCoordText = useCallback(
		(key, text) => {
			revisionRef.current++;
			searchSeqRef.current++;
			set.setSearching(false);
			set.setReversing(false);
			set.setLocating(false);
			set.setFields((prev) => ({
				...prev,
				[key]: text,
				place: prev.fromLookup ? '' : prev.place,
				address: prev.fromLookup ? '' : prev.address,
				fromLookup: false,
			}));
		},
		[revisionRef, searchSeqRef, set]
	);

	const setDetail = useCallback(
		(key, text) => {
			// A hand edit wins over a reverse lookup still running.
			lookupRef.current++;
			set.setReversing(false);
			set.setFields((prev) => ({
				...prev,
				[key]: text,
				fromLookup: false,
			}));
		},
		[lookupRef, set]
	);

	return { setCoordText, setDetail };
}

/**
 * The search side of the draft: text searches, result picks, and pasted
 * coordinates and map links.
 *
 * @param {Object}                             guards    revisionRef, searchSeqRef and timersRef.
 * @param {Object}                             set       The draft's state setters.
 * @param {(lat: number, lng: number) => void} pickPoint useDraftPoint().pickPoint.
 * @return {Object} search and selectResult.
 */
function useDraftSearch(guards, set, pickPoint) {
	const { revisionRef, searchSeqRef, timersRef } = guards;

	// Start a new search, dropping any search or link lookup in flight.
	const nextSearch = useCallback(() => {
		const seq = ++searchSeqRef.current;
		set.setError('');
		set.setSearching(false);
		return seq;
	}, [searchSeqRef, set]);

	const selectResult = useCallback(
		(result) => applyResult(result, guards, set),
		[guards, set]
	);

	// Pick a point read from pasted text or a link, replacing old results.
	const pickFromInput = useCallback(
		(lat, lng, message) => {
			set.setResults([]);
			set.setHasSearched(false);
			pickPoint(lat, lng);
			speak(message);
		},
		[set, pickPoint]
	);

	const resolveShortLink = useCallback(
		(link) => {
			const seq = nextSearch();
			const revision = revisionRef.current;
			const current = () =>
				seq === searchSeqRef.current &&
				revision === revisionRef.current;
			set.setSearching(true);
			readShortLink(link, current, set, pickFromInput);
		},
		[nextSearch, revisionRef, searchSeqRef, set, pickFromInput]
	);

	const search = useCallback(
		(query) => {
			if (!query.trim()) {
				set.setError(
					__('Enter a place or address to search.', 'geotagr')
				);
				return;
			}
			const input = classifySearchInput(query);
			if (input.kind === 'short-link') {
				resolveShortLink(input.url);
				return;
			}
			const seq = nextSearch();
			if (input.kind === 'text') {
				const isCurrent = () => seq === searchSeqRef.current;
				set.setSearching(true);
				// Superseded while queued: send nothing.
				schedule(timersRef.current, () => {
					if (isCurrent()) {
						fetchResults(query, isCurrent, set);
					}
				});
				return;
			}
			const point = pointFromInput(input);
			if (point.error) {
				set.setError(point.error);
			} else {
				pickFromInput(point.lat, point.lng, point.message);
			}
		},
		[
			set,
			resolveShortLink,
			nextSearch,
			searchSeqRef,
			timersRef,
			pickFromInput,
		]
	);

	return { search, selectResult };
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
	const guards = useMemo(
		() => ({ revisionRef, searchSeqRef, lookupRef, timersRef }),
		[]
	);
	const set = useMemo(
		() => ({
			setFields,
			setResults,
			setSearching,
			setHasSearched,
			setReversing,
			setLocating,
			setError,
		}),
		[]
	);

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

	const point = useDraftPoint(guards, set);
	const typing = useDraftTyping(guards, set);
	const { search, selectResult } = useDraftSearch(
		guards,
		set,
		point.pickPoint
	);
	const coords = parseCoords(fields.latText, fields.lngText);

	return {
		...fields,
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
		pickPoint: point.pickPoint,
		locate: point.locate,
		setLatText: (text) => typing.setCoordText('latText', text),
		setLngText: (text) => typing.setCoordText('lngText', text),
		setPlace: (text) => typing.setDetail('place', text),
		setAddress: (text) => typing.setDetail('address', text),
	};
}
