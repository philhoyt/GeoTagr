/**
 * Unit tests for the QuickPostr Location chip.
 *
 * Pins what the user sees and what reaches the composer: the toggle label,
 * the detect error for each failure, the result labels, and the location
 * committed by detect, a picked result, a typed name and clear.
 */
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { speak } from '@wordpress/a11y';
import GeoChip from './GeoChip';
import { resetNominatimPacing } from '../nominatim';

jest.mock('@wordpress/a11y', () => ({ speak: jest.fn() }));

global.IS_REACT_ACT_ENVIRONMENT = true;

const EMPTY = { lat: null, lng: null, place: '', address: '', active: false };

let container;
let root;

function render(props) {
	const all = {
		geoData: EMPTY,
		onLocationSelect: jest.fn(),
		onDismiss: jest.fn(),
		isOpen: true,
		onToggle: jest.fn(),
		geocoding: { provider: 'nominatim' },
		...props,
	};
	act(() => root.render(<GeoChip {...all} />));
	return all;
}

const $ = (selector) => container.querySelector(selector);
const text = (selector) => $(selector)?.textContent;

function click(selector) {
	act(() => {
		$(selector).dispatchEvent(
			new window.MouseEvent('click', { bubbles: true })
		);
	});
}

function type(value) {
	const input = $('.qp-geo-search__input');
	const setter = Object.getOwnPropertyDescriptor(
		window.HTMLInputElement.prototype,
		'value'
	).set;
	act(() => {
		setter.call(input, value);
		input.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

function keyDown(selector, key) {
	act(() => {
		$(selector).dispatchEvent(
			new window.KeyboardEvent('keydown', { key, bubbles: true })
		);
	});
}

async function flush() {
	await act(async () => {
		jest.runOnlyPendingTimers();
	});
}

function failDetect(error) {
	navigator.geolocation = {
		getCurrentPosition: (resolve, reject) => reject(error),
	};
}

beforeEach(() => {
	resetNominatimPacing();
	jest.useFakeTimers();
	container = document.createElement('div');
	document.body.appendChild(container);
	root = createRoot(container);
	speak.mockClear();
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	jest.useRealTimers();
	delete navigator.geolocation;
	delete global.fetch;
});

describe('GeoChip toggle', () => {
	it('labels an empty chip and offers no clear button', () => {
		render({ isOpen: false });
		expect(text('.qp-chip__label')).toBe('Location');
		expect($('.qp-chip__toggle').getAttribute('aria-label')).toBe(
			'Add location'
		);
		expect($('.qp-chip__clear')).toBeNull();
		expect($('.qp-chip__panel')).toBeNull();
	});

	it('labels an attached location and clears it', () => {
		const props = render({
			isOpen: false,
			geoData: {
				lat: 1,
				lng: 2,
				place: 'Cafe',
				address: '',
				active: true,
			},
		});
		expect(text('.qp-chip__label')).toBe('Cafe');
		expect($('.qp-chip__toggle').getAttribute('aria-label')).toBe(
			'Location: Cafe. Change it.'
		);
		expect($('.qp-chip__toggle').className).toContain(
			'qp-chip__toggle--set'
		);

		click('.qp-chip__clear');
		expect(props.onDismiss).toHaveBeenCalledTimes(1);
		expect(document.activeElement).toBe($('.qp-chip__toggle'));
	});

	it('says "Location added" for coordinates without a place', () => {
		render({
			isOpen: false,
			geoData: { lat: 1, lng: 2, place: '', address: '', active: true },
		});
		expect(text('.qp-chip__label')).toBe('Location added');
	});

	it('focuses the search field on open and closes on Escape', () => {
		const props = render();
		expect(document.activeElement).toBe($('.qp-geo-search__input'));

		keyDown('.qp-geo-search__input', 'Escape');
		expect(props.onToggle).toHaveBeenCalledTimes(1);
	});
});

describe('GeoChip detect', () => {
	it.each([
		[
			{ code: 1 },
			'Location permission denied. Search for a place instead.',
		],
		[{ code: 2 }, 'Location unavailable. Search for a place instead.'],
		[
			{ code: 3 },
			'Location request timed out. Search for a place instead.',
		],
		[
			{ code: 9 },
			'Could not detect your location. Search for a place instead.',
		],
	])('shows the message for %p', async (error, message) => {
		failDetect(error);
		const props = render();

		click('.qp-geo-chip__detect');
		await flush();

		expect(text('.qp-geo-error')).toBe(message);
		expect(props.onLocationSelect).not.toHaveBeenCalled();
	});

	it('explains a browser without geolocation', async () => {
		render();
		click('.qp-geo-chip__detect');
		await flush();
		expect(text('.qp-geo-error')).toBe(
			'Geolocation is not supported by your browser. Search for a place instead.'
		);
	});

	it('commits the detected location and returns focus to the toggle', async () => {
		navigator.geolocation = {
			getCurrentPosition: (resolve) =>
				resolve({ coords: { latitude: 1, longitude: 2 } }),
		};
		global.fetch = jest.fn(() =>
			Promise.resolve({
				ok: true,
				json: () =>
					Promise.resolve({
						name: 'Park',
						display_name: 'Park, Town',
					}),
			})
		);
		const props = render();

		click('.qp-geo-chip__detect');
		await flush();

		expect(props.onLocationSelect).toHaveBeenCalledWith({
			lat: 1,
			lng: 2,
			place: 'Park',
			address: 'Park, Town',
		});
		expect(props.onToggle).toHaveBeenCalledTimes(1);
		expect(document.activeElement).toBe($('.qp-chip__toggle'));
	});

	it('attaches the position and keeps the panel open when the name lookup fails', async () => {
		navigator.geolocation = {
			getCurrentPosition: (resolve) =>
				resolve({ coords: { latitude: 1, longitude: 2 } }),
		};
		global.fetch = jest.fn(() =>
			Promise.resolve({ ok: false, status: 502, json: () => ({}) })
		);
		const props = render();

		click('.qp-geo-chip__detect');
		await flush();

		expect(props.onLocationSelect).toHaveBeenCalledWith({
			lat: 1,
			lng: 2,
			place: '',
			address: '',
		});
		expect(props.onToggle).not.toHaveBeenCalled();
		expect(text('.qp-geo-error')).toBe(
			'Location attached, but its place name could not be looked up. Type a name below to add one.'
		);
	});
});

describe('GeoChip search', () => {
	function mockResults(body) {
		global.fetch = jest.fn(() =>
			Promise.resolve({ ok: true, json: () => Promise.resolve(body) })
		);
	}

	it('disables Search until something is typed', () => {
		render();
		expect($('.qp-geo-search__button').disabled).toBe(true);
		type('  ');
		expect($('.qp-geo-search__button').disabled).toBe(true);
		expect($('.qp-geo-search__use-name')).toBeNull();
		type('cafe');
		expect($('.qp-geo-search__button').disabled).toBe(false);
	});

	it('lists results with short labels, announces them, and commits a pick', async () => {
		mockResults([
			{
				lat: '41.5',
				lon: '-81.7',
				name: 'Cafe',
				display_name: 'Cafe, Main St, Cleveland',
			},
			{ lat: '1', lon: '2', name: '', display_name: 'Main St' },
		]);
		const props = render({
			geoData: {
				lat: 41,
				lng: -81,
				place: '',
				address: '',
				active: true,
			},
		});

		type('cafe');
		keyDown('.qp-geo-search__input', 'Enter');
		expect(text('.qp-geo-search__loading')).toBe('Searching…');
		expect($('.qp-geo-search__button').getAttribute('aria-disabled')).toBe(
			'true'
		);
		await flush();

		expect(global.fetch.mock.calls[0][0]).toContain('q=cafe');
		const labels = [
			...container.querySelectorAll('.qp-geo-search__result-btn'),
		].map((button) => button.textContent);
		expect(labels).toEqual(['Cafe — Cafe, Main St', 'Main St']);
		expect(speak).toHaveBeenCalledWith('2 locations found.');
		expect($('.qp-geo-search__use-name').className).toContain(
			'qp-geo-search__use-name--has-results'
		);

		click('.qp-geo-search__result-btn');
		expect(props.onLocationSelect).toHaveBeenCalledWith({
			lat: 41.5,
			lng: -81.7,
			place: 'Cafe',
			address: 'Cafe, Main St, Cleveland',
		});
		expect($('.qp-geo-search__input').value).toBe('');
		expect($('.qp-geo-search__results')).toBeNull();
	});

	it('credits OpenStreetMap under Nominatim results', async () => {
		mockResults([
			{ lat: '1', lon: '2', name: 'Cafe', display_name: 'Cafe, Main St' },
		]);
		render();
		expect($('.qp-geo-search__attribution')).toBeNull();

		type('cafe');
		keyDown('.qp-geo-search__input', 'Enter');
		await flush();

		const link = $('.qp-geo-search__attribution a');
		expect(link.href).toBe('https://www.openstreetmap.org/copyright');
		expect(link.textContent).toBe('OpenStreetMap contributors');
	});

	it('shows no OpenStreetMap credit for Google results', async () => {
		mockResults([
			{ lat: 1, lng: 2, name: 'Cafe', address: 'Cafe, Main St' },
		]);
		render({
			geocoding: {
				provider: 'google',
				proxyUrl: 'https://example.test/wp-json/geotagr/v1/geocode',
				nonce: 'n',
			},
		});

		type('cafe');
		keyDown('.qp-geo-search__input', 'Enter');
		await flush();

		expect(global.fetch.mock.calls[0][0]).toContain('type=forward');
		expect($('.qp-geo-search__result-btn')).not.toBeNull();
		expect($('.qp-geo-search__attribution')).toBeNull();
	});

	it('reports no results and still offers the typed name', async () => {
		mockResults([]);
		const props = render({
			geoData: {
				lat: 1,
				lng: 2,
				place: '',
				address: 'Addr',
				active: true,
			},
		});

		type(' Corner ');
		click('.qp-geo-search__button');
		await flush();

		expect(text('.qp-geo-search__no-results')).toBe('No results found.');
		expect(speak).toHaveBeenCalledWith('No results found.');
		expect(text('.qp-geo-search__use-name')).toBe(
			'Use "Corner" as place name'
		);

		click('.qp-geo-search__use-name');
		expect(props.onLocationSelect).toHaveBeenCalledWith({
			lat: 1,
			lng: 2,
			place: 'Corner',
			address: 'Addr',
		});
	});

	it('clearing the field drops the results', async () => {
		mockResults([{ lat: '1', lon: '2', name: 'A', display_name: 'A, B' }]);
		render();

		type('a');
		keyDown('.qp-geo-search__input', 'Enter');
		await flush();
		expect($('.qp-geo-search__results')).not.toBeNull();

		type('');
		expect($('.qp-geo-search__results')).toBeNull();
	});

	it('says the search failed instead of reporting no results', async () => {
		global.fetch = jest.fn(() =>
			Promise.resolve({ ok: false, status: 403, json: () => ({}) })
		);
		render();

		type('Corner');
		click('.qp-geo-search__button');
		await flush();

		expect(text('.qp-geo-search__no-results')).toBe(
			'Search failed. Please try again.'
		);
		expect(speak).toHaveBeenCalledWith(
			'Search failed. Please try again.',
			'assertive'
		);
	});
});
