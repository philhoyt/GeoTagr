/**
 * Unit tests for the block editor GeoTagr panel and its location picker.
 *
 * Pins the summary, the meta edits made by Remove and by applying the
 * picker, and that cancelling the picker leaves the post untouched.
 */
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { speak } from '@wordpress/a11y';
import L from 'leaflet';
import { geocodeSearch } from '../geocoding';

global.IS_REACT_ACT_ENVIRONMENT = true;

let mockRender;
let mockInitialMeta;
const mockMetaEdits = [];

jest.mock('@wordpress/plugins', () => ({
	registerPlugin: (name, settings) => {
		mockRender = settings.render;
	},
}));
jest.mock('@wordpress/editor', () => ({
	PluginDocumentSettingPanel: ({ children }) => <div>{children}</div>,
}));
jest.mock('@wordpress/data', () => ({ useSelect: () => 'post' }));
jest.mock('@wordpress/core-data', () => ({
	useEntityProp: () => {
		const [meta, setMeta] = require('react').useState(mockInitialMeta);
		return [
			meta,
			(next) => {
				mockMetaEdits.push(next);
				setMeta(next);
			},
		];
	},
}));
jest.mock('@wordpress/components', () => {
	const { forwardRef } = require('react');
	return {
		TextControl: ({ label, value, onChange, help }) => (
			<div>
				<input
					aria-label={label}
					value={value}
					onChange={(event) => onChange(event.target.value)}
				/>
				{help && <span className="help">{help}</span>}
			</div>
		),
		Button: forwardRef(
			({ children, onClick, disabled, type: kind }, ref) => (
				<button
					ref={ref}

					type={kind ?? 'button'}
					onClick={onClick}
					data-disabled={disabled ? 'true' : 'false'}
				>
					{children}
				</button>
			)
		),
		Modal: ({ title, children, onRequestClose }) => (
			<div role="dialog" aria-label={title}>
				<button type="button" onClick={onRequestClose}>
					Close dialog
				</button>
				{children}
			</div>
		),
		Notice: ({ children }) => <div role="alert">{children}</div>,
	};
});
jest.mock('@wordpress/a11y', () => ({ speak: jest.fn() }));
jest.mock('../geocoding', () => ({
	config: () => ({ provider: 'nominatim' }),
	geocodeSearch: jest.fn(),
	geocodeReverse: jest.fn(),
}));
jest.mock('leaflet', () => {
	const marker = {
		addTo: jest.fn(),
		setLatLng: jest.fn(),
		on: jest.fn(),
		remove: jest.fn(),
	};
	marker.addTo.mockReturnValue(marker);
	const map = {
		setView: jest.fn(),
		remove: jest.fn(),
		on: jest.fn(),
		getZoom: () => 12,
		getBounds: () => ({ contains: () => false }),
		invalidateSize: jest.fn(),
	};
	map.setView.mockReturnValue(map);
	return {
		__esModule: true,
		default: {
			Icon: { Default: { prototype: {}, mergeOptions: jest.fn() } },
			map: jest.fn(() => map),
			tileLayer: jest.fn(() => ({ addTo: jest.fn() })),
			marker: jest.fn(() => marker),
			_map: map,
		},
	};
});

require('./index');

let container;
let root;

async function mount(meta) {
	mockInitialMeta = meta;
	const Panel = mockRender;
	// Async act: maps are created behind a promise.
	await act(async () => root.render(<Panel />));
}

const field = (label) =>
	container.querySelector(`input[aria-label="${label}"]`);
const button = (name) =>
	[...container.querySelectorAll('button')].find(
		(b) => b.textContent === name
	);
const dialog = () => container.querySelector('[role="dialog"]');

async function type(label, value) {
	const input = field(label);
	const setter = Object.getOwnPropertyDescriptor(
		window.HTMLInputElement.prototype,
		'value'
	).set;
	await act(async () => {
		setter.call(input, value);
		input.dispatchEvent(new Event('input', { bubbles: true }));
	});
}

async function click(name) {
	await act(async () => {
		button(name).dispatchEvent(
			new window.MouseEvent('click', { bubbles: true })
		);
	});
}

beforeEach(() => {
	container = document.createElement('div');
	document.body.appendChild(container);
	root = createRoot(container);
	mockMetaEdits.length = 0;
	speak.mockClear();
	geocodeSearch.mockReset();
	L.map.mockClear();
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

describe('GeoTagrPanel summary', () => {
	it('shows "No location set" and a Set location button, with no map', async () => {
		await mount({ _geo_tagr_lat: 0, _geo_tagr_lng: 0 });
		expect(container.textContent).toContain('No location set.');
		expect(button('Set location')).toBeDefined();
		expect(button('Remove location')).toBeUndefined();
		expect(L.map).not.toHaveBeenCalled();
	});

	it('shows the place, address, coordinates and a preview map', async () => {
		await mount({
			_geo_tagr_lat: 41.5,
			_geo_tagr_lng: -81.7,
			_geo_tagr_place: 'Cafe',
			_geo_tagr_address: '1 Main St',
		});
		expect(container.textContent).toContain('Cafe');
		expect(container.textContent).toContain('1 Main St');
		expect(container.textContent).toContain('41.5, -81.7');
		expect(button('Change location')).toBeDefined();
		expect(L.map).toHaveBeenCalledTimes(1);
		expect(L._map.setView).toHaveBeenCalledWith([41.5, -81.7], 12);
	});

	it('Remove location deletes all four keys', async () => {
		await mount({
			_geo_tagr_lat: 41.5,
			_geo_tagr_lng: -81.7,
			_geo_tagr_place: 'Cafe',
			_geo_tagr_address: '1 Main St',
		});
		await click('Remove location');
		expect(mockMetaEdits).toEqual([
			{
				_geo_tagr_lat: null,
				_geo_tagr_lng: null,
				_geo_tagr_place: null,
				_geo_tagr_address: null,
			},
		]);
		expect(container.textContent).toContain('No location set.');
		expect(document.activeElement).toBe(button('Set location'));
	});
});

describe('Location picker', () => {
	it('applies typed coordinates and names to the post in one edit', async () => {
		await mount({ _geo_tagr_lat: 0, _geo_tagr_lng: 0 });
		await click('Set location');
		expect(dialog()).not.toBeNull();
		expect(button('Use this location').dataset.disabled).toBe('true');

		await type('Latitude', '41.4993');
		await type('Longitude', '-81.6944');
		await type('Place name', 'West Side Market');
		expect(button('Use this location').dataset.disabled).toBe('false');

		await click('Use this location');
		expect(mockMetaEdits).toEqual([
			{
				_geo_tagr_lat: 41.4993,
				_geo_tagr_lng: -81.6944,
				_geo_tagr_place: 'West Side Market',
				_geo_tagr_address: '',
			},
		]);
		expect(dialog()).toBeNull();
		expect(speak).toHaveBeenCalledWith('Location set.');
	});

	it.each(['Cancel', 'Close dialog'])(
		'%s leaves the post untouched',
		async (closer) => {
			await mount({
				_geo_tagr_lat: 41.5,
				_geo_tagr_lng: -81.7,
				_geo_tagr_place: 'Cafe',
			});
			await click('Change location');
			expect(field('Latitude').value).toBe('41.5');
			await type('Latitude', '10');
			await type('Place name', 'Elsewhere');

			await click(closer);
			expect(dialog()).toBeNull();
			expect(mockMetaEdits).toEqual([]);
			expect(container.textContent).toContain('Cafe');
		}
	);

	it('shows a field error and stays disabled for an out-of-range latitude', async () => {
		await mount({});
		await click('Set location');
		await type('Latitude', '95');
		await type('Longitude', '10');
		expect(container.textContent).toContain(
			'Enter a value between -90 and 90.'
		);
		expect(button('Use this location').dataset.disabled).toBe('true');
	});

	it('fills the fields from a chosen search result', async () => {
		geocodeSearch.mockResolvedValue([
			{
				lat: 41.48469,
				lng: -81.70298,
				name: 'West Side Market',
				address: '1979 W 25th St, Cleveland',
			},
		]);
		await mount({});
		await click('Set location');
		await type('Search for a place or address', 'west side market');
		await act(async () => {
			container.querySelector('form').dispatchEvent(
				new window.Event('submit', {
					bubbles: true,
					cancelable: true,
				})
			);
		});
		// The first request runs on the next tick (no earlier request to pace).
		await act(async () => new Promise((r) => setTimeout(r, 0)));
		expect(geocodeSearch).toHaveBeenCalledWith('west side market');
		expect(container.textContent).toContain(
			'Search by OpenStreetMap Nominatim'
		);

		await act(async () => {
			[...container.querySelectorAll('li button')][0].dispatchEvent(
				new window.MouseEvent('click', { bubbles: true })
			);
		});
		expect(field('Latitude').value).toBe('41.48469');
		expect(field('Place name').value).toBe('West Side Market');
		expect(field('Full address').value).toBe('1979 W 25th St, Cleveland');
	});
});
