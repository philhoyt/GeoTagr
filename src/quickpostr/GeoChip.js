import { useState, useRef, useEffect, useId } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { speak } from '@wordpress/a11y';
import useGeoLocation from './useGeoLocation';
import useGeocodeSearch from './useGeocodeSearch';
import { geolocationErrorMessage } from '../geolocation-errors';

/**
 * The message shown when detect() fails: what went wrong, then where to go.
 *
 * @param {?{code?: number, message?: string}} err GeolocationPositionError, or Error('geolocation-unavailable').
 * @return {string} Translated message pointing the user at search.
 */
function detectErrorMessage(err) {
	return sprintf(
		/* translators: %s: why the location could not be detected, one sentence. */
		__('%s Search for a place instead.', 'geotagr'),
		geolocationErrorMessage(err)
	);
}

/**
 * The message for a search that errored, as opposed to one with no matches.
 *
 * @return {string} Translated message.
 */
const SEARCH_FAILED = () => __('Search failed. Please try again.', 'geotagr');

/**
 * A search result's button text: the place and the first two address
 * segments, or just the segments when the place repeats them.
 *
 * @param {{place: string, address: string}} result Search result.
 * @return {string} Label.
 */
function resultLabel(result) {
	const shortAddress = result.address.split(',').slice(0, 2).join(',').trim();
	return result.place && result.place !== shortAddress
		? `${result.place} — ${shortAddress}`
		: shortAddress;
}

/**
 * The chip's map-pin icon.
 */
function LocationIcon() {
	return (
		<svg
			className="qp-chip__icon qp-chip__icon--svg"
			aria-hidden="true"
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
		>
			<path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z" />
			<circle cx="12" cy="9" r="2.5" />
		</svg>
	);
}

/**
 * The list of search results, one button each, and the OpenStreetMap credit
 * Nominatim's usage policy asks for wherever its results are shown.
 *
 * @param {Object}                                                                       props
 * @param {Array<{lat: number, lng: number, place: string, address: string}>}            props.results Results; renders nothing when empty.
 * @param {(result: {lat: number, lng: number, place: string, address: string}) => void} props.onPick  Attaches the picked result.
 * @param {boolean}                                                                      props.credit  Whether the results came from Nominatim.
 */
function GeoSearchResults({ results, onPick, credit }) {
	if (results.length === 0) {
		return null;
	}
	return (
		<>
			<ul
				className="qp-geo-search__results"
				aria-label={__('Location suggestions', 'geotagr')}
			>
				{results.map((result, index) => (
					<li key={index} className="qp-geo-search__result">
						<button
							type="button"
							className="qp-geo-search__result-btn"
							onClick={() => onPick(result)}
						>
							{resultLabel(result)}
						</button>
					</li>
				))}
			</ul>
			{credit && (
				<p className="qp-geo-search__attribution">
					{'© '}
					<a
						href="https://www.openstreetmap.org/copyright"
						target="_blank"
						rel="noopener noreferrer"
					>
						{__('OpenStreetMap contributors', 'geotagr')}
					</a>
				</p>
			)}
		</>
	);
}

/**
 * The search input and its Search button.
 *
 * @param {Object}                         props
 * @param {Object}                         props.searchRef Ref for the input, focused when the panel opens.
 * @param {string}                         props.query     Input value.
 * @param {boolean}                        props.canSearch Whether the trimmed query is non-empty.
 * @param {boolean}                        props.loading   Whether a search is running.
 * @param {(event: Event) => void}         props.onChange  Input change handler.
 * @param {(event: KeyboardEvent) => void} props.onKeyDown Input keydown handler.
 * @param {() => void}                     props.onSearch  Runs the search.
 */
function GeoSearchField({
	searchRef,
	query,
	canSearch,
	loading,
	onChange,
	onKeyDown,
	onSearch,
}) {
	return (
		<div className="qp-geo-search">
			<input
				ref={searchRef}
				type="search"
				className="qp-geo-search__input"
				placeholder={__('Search for a place…', 'geotagr')}
				value={query}
				onChange={onChange}
				onKeyDown={onKeyDown}
				aria-label={__('Search location', 'geotagr')}
				enterKeyHint="search"
			/>
			<button
				type="button"
				className="qp-geo-search__button"
				onClick={onSearch}
				disabled={!canSearch}
				aria-disabled={loading}
			>
				{__('Search', 'geotagr')}
			</button>
		</div>
	);
}

/**
 * The always-visible part of the chip: the toggle, and a clear button once
 * a location is attached.
 *
 * @param {Object}     props
 * @param {Object}     props.geoData   { lat, lng, place, address, active }
 * @param {Object}     props.toggleRef Ref for the toggle, which takes focus back.
 * @param {string}     props.panelId   Id of the panel the toggle controls.
 * @param {boolean}    props.isOpen    Whether the panel is open.
 * @param {boolean}    props.busy      True while the composer is submitting.
 * @param {() => void} props.onToggle  Opens or closes the panel.
 * @param {() => void} props.onClear   Clears the location.
 */
function GeoChipHeader({
	geoData,
	toggleRef,
	panelId,
	isOpen,
	busy,
	onToggle,
	onClear,
}) {
	const hasLocation =
		geoData?.active && (geoData.lat !== null || !!geoData.place);
	const label = hasLocation
		? geoData.place || __('Location added', 'geotagr')
		: __('Location', 'geotagr');

	return (
		<div className="qp-chip__header">
			<button
				type="button"
				ref={toggleRef}
				className={`qp-chip__toggle${
					hasLocation ? ' qp-chip__toggle--set' : ''
				}`}
				onClick={onToggle}
				disabled={busy}
				aria-expanded={isOpen}
				aria-controls={panelId}
				aria-label={
					hasLocation
						? sprintf(
								/* translators: %s: the attached place name. */
								__('Location: %s. Change it.', 'geotagr'),
								label
							)
						: __('Add location', 'geotagr')
				}
			>
				<LocationIcon />
				<span className="qp-chip__label">{label}</span>
			</button>
			{hasLocation && (
				<button
					type="button"
					className="qp-chip__clear"
					onClick={onClear}
					disabled={busy}
					aria-label={__('Remove location', 'geotagr')}
				>
					&#x2715;
				</button>
			)}
		</div>
	);
}

/**
 * What a finished search with nothing to list found: no matches, or an error.
 *
 * @param {Object} props
 * @param {Object} props.search useGeocodeSearch() state.
 */
function SearchOutcome({ search }) {
	const { results, loading, hasSearched, failed } = search;
	if (loading || !hasSearched || results.length > 0) {
		return null;
	}
	return (
		<p className="qp-geo-search__no-results">
			{failed ? SEARCH_FAILED() : __('No results found.', 'geotagr')}
		</p>
	);
}

/**
 * The open panel: detect, the error line, the search field and its results,
 * and the "use typed name" button.
 *
 * @param {Object}                         props
 * @param {string}                         props.panelId         Element id the toggle controls.
 * @param {boolean}                        props.detecting       Whether detect() is running.
 * @param {() => void}                     props.onDetect        Starts detection.
 * @param {string}                         props.error           Error message, or ''.
 * @param {Object}                         props.searchRef       Ref for the search field.
 * @param {string}                         props.query           Search field value.
 * @param {string}                         props.trimmedQuery    The value trimmed.
 * @param {(event: Event) => void}         props.onSearchChange  Field change handler.
 * @param {(event: KeyboardEvent) => void} props.onSearchKeyDown Field keydown handler.
 * @param {() => void}                     props.onSearch        Runs the search.
 * @param {Object}                         props.search          useGeocodeSearch() state: results, loading, hasSearched, usesNominatim.
 * @param {(result: Object) => void}       props.onPick          Attaches a result.
 * @param {() => void}                     props.onUseTypedName  Attaches the typed name.
 */
function GeoChipPanel({
	panelId,
	detecting,
	onDetect,
	error,
	searchRef,
	query,
	trimmedQuery,
	onSearchChange,
	onSearchKeyDown,
	onSearch,
	search,
	onPick,
	onUseTypedName,
}) {
	const { results, loading, usesNominatim } = search;
	const hasResults = results.length > 0;
	return (
		<div className="qp-chip__panel" id={panelId}>
			<button
				type="button"
				className="qp-chip__panel-action qp-geo-chip__detect"
				onClick={onDetect}
				aria-disabled={detecting}
			>
				{detecting
					? __('Detecting…', 'geotagr')
					: __('Use my current location', 'geotagr')}
			</button>

			{error && (
				<p className="qp-geo-error" role="alert">
					{error}
				</p>
			)}

			<GeoSearchField
				searchRef={searchRef}
				query={query}
				canSearch={!!trimmedQuery}
				loading={loading}
				onChange={onSearchChange}
				onKeyDown={onSearchKeyDown}
				onSearch={onSearch}
			/>

			{loading && (
				<p className="qp-geo-search__loading">
					{__('Searching…', 'geotagr')}
				</p>
			)}

			{trimmedQuery && <SearchOutcome search={search} />}

			<GeoSearchResults
				results={results}
				onPick={onPick}
				credit={usesNominatim}
			/>

			{trimmedQuery && (
				<button
					type="button"
					className={`qp-geo-search__use-name${
						hasResults
							? ' qp-geo-search__use-name--has-results'
							: ''
					}`}
					onClick={onUseTypedName}
				>
					{sprintf(
						/* translators: %s: typed place name */
						__('Use "%s" as place name', 'geotagr'),
						trimmedQuery
					)}
				</button>
			)}
		</div>
	);
}

/**
 * Announce the outcome once a search finishes.
 *
 * A live region that mounts together with its text is skipped by many
 * screen readers, so speak() carries the announcement instead.
 *
 * @param {boolean} loading     Whether a search is running.
 * @param {boolean} hasSearched Whether a search has completed.
 * @param {number}  count       Number of results.
 * @param {boolean} failed      Whether the search errored.
 */
function useSearchAnnouncement(loading, hasSearched, count, failed) {
	const wasLoading = useRef(false);

	useEffect(() => {
		if (loading) {
			wasLoading.current = true;
			return;
		}
		if (!wasLoading.current || !hasSearched) {
			return;
		}
		wasLoading.current = false;
		if (failed) {
			speak(SEARCH_FAILED(), 'assertive');
			return;
		}
		speak(
			count > 0
				? sprintf(
						/* translators: %d: number of locations found. */
						_n(
							'%d location found.',
							'%d locations found.',
							count,
							'geotagr'
						),
						count
					)
				: __('No results found.', 'geotagr')
		);
	}, [loading, hasSearched, count, failed]);
}

/**
 * Handlers for the search field: typing, Enter and the Search button.
 *
 * Typing only updates the field. Geocoding runs on Enter or the Search
 * button: Nominatim's usage policy forbids search-as-you-type, and an
 * explicit search also stops every keystroke leaking to a third party.
 * A search is biased towards the attached location, when there is one.
 *
 * @param {Object}                  args
 * @param {string}                  args.query       Search field text.
 * @param {(query: string) => void} args.setQuery    Search field setter.
 * @param {Object}                  args.geoData     The attached location.
 * @param {Object}                  args.searchState useGeocodeSearch() state.
 * @return {{handleSearchChange: (event: Event) => void, runSearch: () => void, handleSearchKeyDown: (event: KeyboardEvent) => void}} Handlers.
 */
function searchFieldHandlers({ query, setQuery, geoData, searchState }) {
	const { loading, search, clearResults } = searchState;

	function handleSearchChange(event) {
		const value = event.target.value;
		setQuery(value);
		if (!value.trim()) {
			clearResults();
		}
	}

	function runSearch() {
		if (loading || !query.trim()) {
			return;
		}
		const hasBias = geoData?.lat !== null && geoData?.lat !== undefined;
		search(query, hasBias ? { lat: geoData.lat, lng: geoData.lng } : null);
	}

	function handleSearchKeyDown(event) {
		if (event.key === 'Enter') {
			event.preventDefault();
			runSearch();
		}
	}

	return { handleSearchChange, runSearch, handleSearchKeyDown };
}

/**
 * Detect the device location and attach it.
 *
 * When only the name lookup failed, the position is attached anyway and
 * the panel stays open, so a name can be typed and added with "Use as
 * place name".
 *
 * @param {Object}                     args
 * @param {() => Promise<Object>}      args.detect           useGeoLocation().detect.
 * @param {(location: Object) => void} args.commit           Attaches and closes the panel.
 * @param {(location: Object) => void} args.onLocationSelect Attaches only.
 * @param {(message: string) => void}  args.setError         Shows an error line.
 */
async function attachDetected({ detect, commit, onLocationSelect, setError }) {
	let location;
	try {
		location = await detect();
	} catch (err) {
		setError(detectErrorMessage(err));
		return;
	}
	const { lookupFailed, ...picked } = location;
	if (!lookupFailed) {
		commit(picked);
		return;
	}
	onLocationSelect(picked);
	setError(
		__(
			'Location attached, but its place name could not be looked up. Type a name below to add one.',
			'geotagr'
		)
	);
}

/**
 * The chip's event handlers and its error line.
 *
 * Detecting, picking a result and using a typed name all commit the same
 * way: the search resets, the panel closes if it was open, and focus goes
 * back to the chip button.
 *
 * @param {Object}                     args
 * @param {Object}                     args.geoData          { lat, lng, place, address, active }
 * @param {(location: Object) => void} args.onLocationSelect Attaches a location.
 * @param {() => void}                 args.onDismiss        Clears the location.
 * @param {boolean}                    args.isOpen           Whether the panel is open.
 * @param {() => void}                 args.onToggle         Opens or closes the panel.
 * @param {Object}                     args.toggleRef        Ref for the chip button.
 * @param {string}                     args.query            Search field text.
 * @param {(query: string) => void}    args.setQuery         Search field setter.
 * @param {() => Promise<Object>}      args.detect           useGeoLocation().detect.
 * @param {boolean}                    args.detecting        Whether detection is running.
 * @param {Object}                     args.searchState      useGeocodeSearch() state.
 * @return {Object} error, and the handlers GeoChip passes down.
 */
function useGeoChipActions({
	geoData,
	onLocationSelect,
	onDismiss,
	isOpen,
	onToggle,
	toggleRef,
	query,
	setQuery,
	detect,
	detecting,
	searchState,
}) {
	const [error, setError] = useState('');
	const { clearResults } = searchState;

	function resetSearch() {
		setQuery('');
		setError('');
		clearResults();
	}

	function commit(result) {
		onLocationSelect(result);
		resetSearch();
		if (isOpen) {
			onToggle?.();
		}
		toggleRef.current?.focus();
	}

	function handleKeyDown(event) {
		if (event.key === 'Escape' && isOpen) {
			event.stopPropagation();
			onToggle?.();
			toggleRef.current?.focus();
		}
	}

	async function handleDetect() {
		// aria-disabled keeps the button focusable while busy; guard here.
		if (detecting) {
			return;
		}
		setError('');
		await attachDetected({ detect, commit, onLocationSelect, setError });
	}

	const { handleSearchChange, runSearch, handleSearchKeyDown } =
		searchFieldHandlers({ query, setQuery, geoData, searchState });

	function handleUseTypedName() {
		commit({
			lat: geoData?.lat ?? null,
			lng: geoData?.lng ?? null,
			place: query.trim(),
			address: geoData?.address ?? '',
		});
	}

	function handleClear() {
		resetSearch();
		onDismiss();
		toggleRef.current?.focus();
	}

	return {
		error,
		commit,
		handleKeyDown,
		handleDetect,
		handleSearchChange,
		runSearch,
		handleSearchKeyDown,
		handleUseTypedName,
		handleClear,
	};
}

/**
 * Location control for the QuickPostr composer meta bar.
 *
 * Rendered through GeoExtensionChip (see extension.js), which maps the
 * composer's extension props onto these. Same markup and class names as the
 * chip QuickPostr shipped before GeoTagr took the registration over, so
 * QuickPostr's composer stylesheet styles it.
 *
 * The button is always mounted and acts purely as a toggle: click to open the
 * panel, click again to close it. Opening it does not commit anything; the
 * attached location only changes when the user detects, picks a result, or
 * clears it.
 *
 * Open state is owned by the composer so only one chip panel is ever open:
 * the panels are absolutely positioned over the same strip and would
 * otherwise overlap each other.
 *
 * Detection lives inside the panel rather than on the button, so a failed or
 * blocked detect leaves the button exactly where it was. Browsers refuse
 * geolocation outside a secure context, so on an http:// site detect always
 * fails instantly with a permission error.
 *
 * @param {Object}                                                                         props
 * @param {Object}                                                                         props.geoData          { lat, lng, place, address, active }
 * @param {(location: {lat: number, lng: number, place: string, address: string}) => void} props.onLocationSelect Attaches a location.
 * @param {() => void}                                                                     props.onDismiss        Clears the location.
 * @param {boolean}                                                                        props.isOpen           Whether this chip's panel is the open one.
 * @param {() => void}                                                                     props.onToggle         Opens or closes the panel.
 * @param {boolean}                                                                        props.busy             True while the composer is submitting.
 * @param {Object}                                                                         props.geocoding        GeoTagr\QuickPostr::config(): provider, proxyUrl, nonce.
 */
export default function GeoChip({
	geoData,
	onLocationSelect,
	onDismiss,
	isOpen = false,
	onToggle,
	busy = false,
	geocoding,
}) {
	const [query, setQuery] = useState('');
	const { detect, loading: detecting } = useGeoLocation(geocoding);
	const searchState = useGeocodeSearch(geocoding);
	const toggleRef = useRef(null);
	const searchRef = useRef(null);
	const panelId = useId();
	const trimmedQuery = query.trim();

	useSearchAnnouncement(
		searchState.loading,
		searchState.hasSearched,
		searchState.results.length,
		searchState.failed
	);

	// Move focus into the panel as it opens. Keyed on `isOpen` alone so typing
	// a query never re-fires it.
	useEffect(() => {
		if (isOpen) {
			searchRef.current?.focus();
		}
	}, [isOpen]);

	const actions = useGeoChipActions({
		geoData,
		onLocationSelect,
		onDismiss,
		isOpen,
		onToggle,
		toggleRef,
		query,
		setQuery,
		detect,
		detecting,
		searchState,
	});

	return (
		<div
			className={`qp-chip qp-chip--geo${isOpen ? ' qp-chip--open' : ''}`}
			role="presentation"
			onKeyDown={actions.handleKeyDown}
		>
			<GeoChipHeader
				geoData={geoData}
				toggleRef={toggleRef}
				panelId={panelId}
				isOpen={isOpen}
				busy={busy}
				onToggle={onToggle}
				onClear={actions.handleClear}
			/>

			{isOpen && (
				<GeoChipPanel
					panelId={panelId}
					detecting={detecting}
					onDetect={actions.handleDetect}
					error={actions.error}
					searchRef={searchRef}
					query={query}
					trimmedQuery={trimmedQuery}
					onSearchChange={actions.handleSearchChange}
					onSearchKeyDown={actions.handleSearchKeyDown}
					onSearch={actions.runSearch}
					search={searchState}
					onPick={actions.commit}
					onUseTypedName={actions.handleUseTypedName}
				/>
			)}
		</div>
	);
}
