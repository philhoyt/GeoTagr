/* Classic editor metabox — geolocation + geocoding. */

import { __ } from '@wordpress/i18n';
import { speak } from '@wordpress/a11y';
import { geocodeForward, geocodeReverse } from '../geocoding';
import { announceResult } from '../announce';
import { geolocationErrorMessage } from '../geolocation-errors';
import { roundCoord } from '../coords';

/**
 * The metabox's buttons, error line and fields, plus whether a lookup is running.
 *
 * @typedef {Object} MetaboxUi
 * @property {?HTMLElement}      useLocationBtn   "Use my location" button.
 * @property {?HTMLElement}      searchAddressBtn "Search on Address" button.
 * @property {?HTMLElement}      errorEl          Error line (role="alert").
 * @property {?HTMLInputElement} latInput         Latitude field.
 * @property {?HTMLInputElement} lngInput         Longitude field.
 * @property {?HTMLInputElement} placeInput       Place name field.
 * @property {?HTMLInputElement} addressInput     Address field.
 * @property {boolean}           isBusy           True while a lookup runs.
 */

/**
 * Set a field's value when the field is on the page.
 *
 * @param {?HTMLInputElement} input Field.
 * @param {string|number}     value New value.
 */
function setValue(input, value) {
	if (input) {
		input.value = value;
	}
}

/**
 * Show an error, or clear it with ''.
 *
 * The span has role="alert" and stays in the DOM, so changing its text is
 * announced once; a speak() as well would read it twice.
 *
 * @param {MetaboxUi} ui  Metabox elements.
 * @param {string}    msg Message, or '' to clear.
 */
function setError(ui, msg) {
	if (ui.errorEl) {
		ui.errorEl.textContent = msg;
	}
}

/**
 * Mark both buttons busy or idle.
 *
 * aria-disabled keeps the buttons focusable while a lookup runs, so
 * keyboard focus is not dropped; the click handlers check isBusy.
 *
 * @param {MetaboxUi} ui   Metabox elements.
 * @param {boolean}   busy Whether a lookup is running.
 */
function setBusy(ui, busy) {
	ui.isBusy = busy;
	[ui.useLocationBtn, ui.searchAddressBtn].forEach((btn) => {
		if (btn) {
			btn.setAttribute('aria-disabled', busy ? 'true' : 'false');
			btn.setAttribute('aria-busy', busy ? 'true' : 'false');
		}
	});
}

/**
 * End a lookup: mark the buttons idle and restore one button's label.
 *
 * @param {MetaboxUi}   ui    Metabox elements.
 * @param {HTMLElement} btn   Button that started the lookup.
 * @param {string}      label Its idle label.
 */
function resetButton(ui, btn, label) {
	setBusy(ui, false);
	btn.textContent = label;
}

/**
 * Write a result's place name and address into the fields.
 *
 * @param {MetaboxUi}                       ui     Metabox elements.
 * @param {{name: string, address: string}} result Geocoding result.
 */
function fillNames(ui, result) {
	setValue(ui.placeInput, result.name);
	setValue(ui.addressInput, result.address);
}

/**
 * "Use my location": write the device position, then its reverse-geocoded names.
 *
 * @param {MetaboxUi} ui Metabox elements.
 */
function handleUseLocation(ui) {
	if (ui.isBusy) {
		return;
	}
	setError(ui, '');

	if (!navigator.geolocation) {
		setError(
			ui,
			__('Geolocation is not supported by your browser.', 'geotagr')
		);
		return;
	}

	const btn = ui.useLocationBtn;
	const idleLabel = __('Use my location', 'geotagr');
	setBusy(ui, true);
	btn.textContent = __('Detecting…', 'geotagr');

	navigator.geolocation.getCurrentPosition(
		(position) => {
			const latitude = roundCoord(position.coords.latitude);
			const longitude = roundCoord(position.coords.longitude);
			setValue(ui.latInput, latitude);
			setValue(ui.lngInput, longitude);

			geocodeReverse(latitude, longitude)
				.then((result) => {
					if (result) {
						fillNames(ui, result);
						announceResult(result);
					} else {
						speak(
							__(
								'Coordinates set. No place name found.',
								'geotagr'
							)
						);
					}
				})
				.catch(() =>
					setError(
						ui,
						__(
							'Could not look up this point. Enter the place name and address by hand.',
							'geotagr'
						)
					)
				)
				.finally(() => resetButton(ui, btn, idleLabel));
		},
		(err) => {
			resetButton(ui, btn, idleLabel);
			setError(ui, geolocationErrorMessage(err));
		}
	);
}

/**
 * "Search on Address": geocode the address field and fill all four fields.
 *
 * @param {MetaboxUi} ui Metabox elements.
 */
function handleSearchAddress(ui) {
	if (ui.isBusy) {
		return;
	}
	const query = ui.addressInput?.value.trim();
	if (!query) {
		setError(ui, __('Enter an address to search.', 'geotagr'));
		return;
	}

	const btn = ui.searchAddressBtn;
	setError(ui, '');
	setBusy(ui, true);
	btn.textContent = __('Searching…', 'geotagr');

	geocodeForward(query)
		.then((result) => {
			if (!result) {
				setError(
					ui,
					__('No results found for that address.', 'geotagr')
				);
				return;
			}
			setValue(ui.latInput, result.lat);
			setValue(ui.lngInput, result.lng);
			fillNames(ui, result);
			announceResult(result);
		})
		.catch(() =>
			setError(
				ui,
				__('Address lookup failed. Please try again.', 'geotagr')
			)
		)
		.finally(() =>
			resetButton(ui, btn, __('Search on Address', 'geotagr'))
		);
}

/**
 * Bind the metabox buttons, if the metabox is on the page.
 */
function initMetabox() {
	const ui = {
		useLocationBtn: document.getElementById('geo-tagr-use-location'),
		searchAddressBtn: document.getElementById('geo-tagr-search-address'),
		errorEl: document.getElementById('geo-tagr-location-error'),
		latInput: document.getElementById('geo_tagr_lat'),
		lngInput: document.getElementById('geo_tagr_lng'),
		placeInput: document.getElementById('geo_tagr_place'),
		addressInput: document.getElementById('geo_tagr_address'),
		isBusy: false,
	};

	ui.useLocationBtn?.addEventListener('click', () => handleUseLocation(ui));
	ui.searchAddressBtn?.addEventListener('click', () =>
		handleSearchAddress(ui)
	);
}

document.addEventListener('DOMContentLoaded', initMetabox);
