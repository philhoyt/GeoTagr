import { useState, useRef, useEffect, useId } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';
import { speak } from '@wordpress/a11y';
import useGeoLocation from './useGeoLocation';
import useNominatimSearch from './useNominatimSearch';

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
	const [error, setError] = useState('');
	const { detect, loading: detecting } = useGeoLocation(geocoding);
	const { results, loading, hasSearched, search, clearResults } =
		useNominatimSearch(geocoding);
	const toggleRef = useRef(null);
	const searchRef = useRef(null);
	const panelId = useId();
	const wasLoading = useRef(false);

	// Announce the outcome once a search finishes. A live region that mounts
	// together with its text is skipped by many screen readers, so speak()
	// carries the announcement instead.
	useEffect(() => {
		if (loading) {
			wasLoading.current = true;
			return;
		}
		if (!wasLoading.current || !hasSearched) {
			return;
		}
		wasLoading.current = false;
		speak(
			results.length > 0
				? sprintf(
						/* translators: %d: number of locations found. */
						_n(
							'%d location found.',
							'%d locations found.',
							results.length,
							'geotagr'
						),
						results.length
					)
				: __('No results found.', 'geotagr')
		);
	}, [loading, hasSearched, results.length]);

	// Move focus into the panel as it opens. Keyed on `isOpen` alone so typing
	// a query never re-fires it.
	useEffect(() => {
		if (isOpen) {
			searchRef.current?.focus();
		}
	}, [isOpen]);

	const hasLocation =
		geoData?.active && (geoData.lat !== null || !!geoData.place);
	const label = hasLocation
		? geoData.place || __('Location added', 'geotagr')
		: __('Location', 'geotagr');

	function commit(result) {
		onLocationSelect(result);
		setQuery('');
		setError('');
		clearResults();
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
		try {
			commit(await detect());
		} catch (err) {
			let message = __(
				'Could not detect your location. Search for a place instead.',
				'geotagr'
			);
			if (err?.code === 1) {
				message = __(
					'Location permission denied. Search for a place instead.',
					'geotagr'
				);
			} else if (err?.code === 2) {
				message = __(
					'Location unavailable. Search for a place instead.',
					'geotagr'
				);
			} else if (err?.code === 3) {
				message = __(
					'Location request timed out. Search for a place instead.',
					'geotagr'
				);
			} else if (err?.message === 'geolocation-unavailable') {
				message = __(
					'Geolocation is not supported by your browser. Search for a place instead.',
					'geotagr'
				);
			}
			setError(message);
		}
	}

	// Typing only updates the field. Geocoding runs on Enter or the Search
	// button: Nominatim's usage policy forbids search-as-you-type, and an
	// explicit search also stops every keystroke leaking to a third party.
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
		const bias =
			geoData?.lat !== null && geoData?.lat !== undefined
				? { lat: geoData.lat, lng: geoData.lng }
				: null;
		search(query, bias);
	}

	function handleSearchKeyDown(event) {
		if (event.key === 'Enter') {
			event.preventDefault();
			runSearch();
		}
	}

	function handleUseTypedName() {
		commit({
			lat: geoData?.lat ?? null,
			lng: geoData?.lng ?? null,
			place: query.trim(),
			address: geoData?.address ?? '',
		});
	}

	function handleClear() {
		setQuery('');
		setError('');
		clearResults();
		onDismiss();
		toggleRef.current?.focus();
	}

	return (
		<div
			className={`qp-chip qp-chip--geo${isOpen ? ' qp-chip--open' : ''}`}
			role="presentation"
			onKeyDown={handleKeyDown}
		>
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
					<span className="qp-chip__label">{label}</span>
				</button>
				{hasLocation && (
					<button
						type="button"
						className="qp-chip__clear"
						onClick={handleClear}
						disabled={busy}
						aria-label={__('Remove location', 'geotagr')}
					>
						&#x2715;
					</button>
				)}
			</div>

			{isOpen && (
				<div className="qp-chip__panel" id={panelId}>
					<button
						type="button"
						className="qp-chip__panel-action qp-geo-chip__detect"
						onClick={handleDetect}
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

					<div className="qp-geo-search">
						<input
							ref={searchRef}
							type="search"
							className="qp-geo-search__input"
							placeholder={__('Search for a place…', 'geotagr')}
							value={query}
							onChange={handleSearchChange}
							onKeyDown={handleSearchKeyDown}
							aria-label={__('Search location', 'geotagr')}
							enterKeyHint="search"
						/>
						<button
							type="button"
							className="qp-geo-search__button"
							onClick={runSearch}
							disabled={!query.trim()}
							aria-disabled={loading}
						>
							{__('Search', 'geotagr')}
						</button>
					</div>

					{loading && (
						<p className="qp-geo-search__loading">
							{__('Searching…', 'geotagr')}
						</p>
					)}

					{!loading &&
						hasSearched &&
						query.trim() &&
						results.length === 0 && (
							<p className="qp-geo-search__no-results">
								{__('No results found.', 'geotagr')}
							</p>
						)}

					{results.length > 0 && (
						<ul
							className="qp-geo-search__results"
							aria-label={__('Location suggestions', 'geotagr')}
						>
							{results.map((result, index) => {
								const shortAddress = result.address
									.split(',')
									.slice(0, 2)
									.join(',')
									.trim();
								const optionLabel =
									result.place &&
									result.place !== shortAddress
										? `${result.place} — ${shortAddress}`
										: shortAddress;
								return (
									<li
										key={index}
										className="qp-geo-search__result"
									>
										<button
											type="button"
											className="qp-geo-search__result-btn"
											onClick={() => commit(result)}
										>
											{optionLabel}
										</button>
									</li>
								);
							})}
						</ul>
					)}

					{query.trim() && (
						<button
							type="button"
							className={`qp-geo-search__use-name${
								results.length > 0
									? ' qp-geo-search__use-name--has-results'
									: ''
							}`}
							onClick={handleUseTypedName}
						>
							{sprintf(
								/* translators: %s: typed place name */
								__('Use "%s" as place name', 'geotagr'),
								query.trim()
							)}
						</button>
					)}
				</div>
			)}
		</div>
	);
}
