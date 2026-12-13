import { Button, Modal, Notice, TextControl } from '@wordpress/components';
import { useId, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';
import { speak } from '@wordpress/a11y';
import { config } from '../geocoding';
import LocationMap from './LocationMap';
import useLocationDraft from './useLocationDraft';

/**
 * Search form: searches run on submit only, never as the user types
 * (the Nominatim usage policy forbids autocomplete). It also takes
 * coordinates and Google Maps links, which set the pin directly.
 *
 * The hint sits below the row rather than as TextControl help, which would
 * push the field's bottom edge below the Search button's.
 *
 * @param {Object}                  props
 * @param {boolean}                 props.searching Whether a search is running.
 * @param {(query: string) => void} props.onSearch  Runs a search.
 */
function SearchForm({ searching, onSearch }) {
	const [query, setQuery] = useState('');
	const hintId = useId();
	return (
		<>
			<form
				className="geo-tagr-picker__search"
				role="search"
				onSubmit={(event) => {
					event.preventDefault();
					onSearch(query);
				}}
			>
				<TextControl
					__next40pxDefaultSize
					__nextHasNoMarginBottom
					label={__('Search for a place or address', 'geotagr')}
					value={query}
					onChange={setQuery}
					aria-describedby={hintId}
				/>
				<Button
					__next40pxDefaultSize
					type="submit"
					variant="secondary"
					disabled={searching}
					accessibleWhenDisabled
				>
					{searching
						? __('Searching…', 'geotagr')
						: __('Search', 'geotagr')}
				</Button>
			</form>
			<p id={hintId} className="geo-tagr-picker__hint">
				{__(
					'You can also paste a Google Maps link or coordinates, such as 41.3197, -81.6194.',
					'geotagr'
				)}
			</p>
		</>
	);
}

/**
 * Credit for the search provider, as each provider's terms ask.
 */
function ProviderCredit() {
	return (
		<p className="geo-tagr-picker__credit">
			{config().provider === 'google'
				? __('Powered by Google', 'geotagr')
				: __('Search by OpenStreetMap Nominatim', 'geotagr')}
		</p>
	);
}

/**
 * Search results as a list of buttons.
 *
 * @param {Object}                                                           props
 * @param {Array<{lat: number, lng: number, name: string, address: string}>} props.results     Results.
 * @param {boolean}                                                          props.hasSearched Whether a search has finished.
 * @param {(result: Object) => void}                                         props.onSelect    Picks a result.
 */
function SearchResults({ results, hasSearched, onSelect }) {
	if (!hasSearched) {
		return null;
	}
	if (!results.length) {
		return (
			<p className="geo-tagr-picker__empty">
				{__('No results found.', 'geotagr')}
			</p>
		);
	}
	return (
		<>
			<ul
				className="geo-tagr-picker__results"
				aria-label={__('Search results', 'geotagr')}
			>
				{results.map((result) => (
					<li key={`${result.lat},${result.lng},${result.address}`}>
						<Button
							className="geo-tagr-picker__result"
							onClick={() => onSelect(result)}
						>
							<strong>{result.name || result.address}</strong>
							{result.name && result.address && (
								<span>{result.address}</span>
							)}
						</Button>
					</li>
				))}
			</ul>
			<ProviderCredit />
		</>
	);
}

/**
 * The typed path to a location: coordinates, place name and address.
 *
 * @param {Object} props
 * @param {Object} props.draft Value returned by useLocationDraft().
 */
function DetailFields({ draft }) {
	const { coords } = draft;
	return (
		<fieldset className="geo-tagr-picker__details">
			<legend>{__('Location details', 'geotagr')}</legend>
			<div className="geo-tagr-picker__coords">
				<TextControl
					__next40pxDefaultSize
					__nextHasNoMarginBottom
					label={__('Latitude', 'geotagr')}
					value={draft.latText}
					onChange={draft.setLatText}
					inputMode="decimal"
					help={coords.latError}
					aria-invalid={coords.latError ? true : undefined}
				/>
				<TextControl
					__next40pxDefaultSize
					__nextHasNoMarginBottom
					label={__('Longitude', 'geotagr')}
					value={draft.lngText}
					onChange={draft.setLngText}
					inputMode="decimal"
					help={coords.lngError}
					aria-invalid={coords.lngError ? true : undefined}
				/>
			</div>
			<TextControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				label={__('Place name', 'geotagr')}
				value={draft.place}
				onChange={draft.setPlace}
			/>
			<TextControl
				__next40pxDefaultSize
				__nextHasNoMarginBottom
				label={__('Full address', 'geotagr')}
				value={draft.address}
				onChange={draft.setAddress}
				help={draft.reversing ? __('Looking up…', 'geotagr') : ''}
			/>
		</fieldset>
	);
}

/**
 * Cancel and apply buttons.
 *
 * @param {Object}     props
 * @param {boolean}    props.isReady Whether the draft is a valid location with no lookup running.
 * @param {() => void} props.onClose Closes without changes.
 * @param {() => void} props.onApply Applies the draft.
 */
function PickerFooter({ isReady, onClose, onApply }) {
	return (
		<div className="geo-tagr-picker__footer">
			<Button __next40pxDefaultSize variant="tertiary" onClick={onClose}>
				{__('Cancel', 'geotagr')}
			</Button>
			<Button
				__next40pxDefaultSize
				variant="primary"
				onClick={onApply}
				disabled={!isReady}
				accessibleWhenDisabled
			>
				{__('Use this location', 'geotagr')}
			</Button>
		</div>
	);
}

/**
 * The location picker. Edits a draft; the post changes only on apply.
 *
 * @param {Object}                                                                         props
 * @param {{lat: ?number, lng: ?number, place: string, address: string}}                   props.initial Current post location.
 * @param {(location: {lat: number, lng: number, place: string, address: string}) => void} props.onApply Writes the location to the post.
 * @param {() => void}                                                                     props.onClose Closes without changes.
 */
export default function LocationPickerModal({ initial, onApply, onClose }) {
	const draft = useLocationDraft(initial);
	const { coords } = draft;

	function apply() {
		onApply({
			lat: coords.lat,
			lng: coords.lng,
			place: draft.place,
			address: draft.address,
		});
		speak(__('Location set.', 'geotagr'));
		onClose();
	}

	return (
		<Modal
			title={__('Set location', 'geotagr')}
			size="large"
			focusOnMount="firstContentElement"
			onRequestClose={onClose}
			className="geo-tagr-picker"
		>
			<div className="geo-tagr-picker__layout">
				<div className="geo-tagr-picker__side">
					<SearchForm
						searching={draft.searching}
						onSearch={draft.search}
					/>
					{draft.error && (
						<Notice status="error" onRemove={draft.clearError}>
							{draft.error}
						</Notice>
					)}
					<SearchResults
						results={draft.results}
						hasSearched={draft.hasSearched}
						onSelect={draft.selectResult}
					/>
					<Button
						__next40pxDefaultSize
						variant="secondary"
						onClick={draft.locate}
						disabled={draft.locating}
						accessibleWhenDisabled
					>
						{draft.locating
							? __('Locating…', 'geotagr')
							: __('Use my location', 'geotagr')}
					</Button>
					<DetailFields draft={draft} />
				</div>
				<div className="geo-tagr-picker__map-column">
					<LocationMap
						lat={coords.lat}
						lng={coords.lng}
						hasPoint={coords.valid}
						interactive
						onPick={draft.pickPoint}
						className="geo-tagr-picker__map"
						label={__('Location map', 'geotagr')}
						note={__(
							'Click the map or drag the marker to set the location. Without a pointer, use the search or the Latitude and Longitude fields.',
							'geotagr'
						)}
					/>
				</div>
			</div>
			<PickerFooter
				isReady={draft.isReady}
				onClose={onClose}
				onApply={apply}
			/>
		</Modal>
	);
}
