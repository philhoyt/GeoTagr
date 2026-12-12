/**
 * Unit tests for the block editor GeoTagr panel.
 *
 * Pins the meta edits each control and lookup makes, the 0,0 placeholder
 * handling, the announcements, and the map following the coordinates.
 */
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { speak } from '@wordpress/a11y';
import L from 'leaflet';
import { geocodeForward, geocodeReverse } from '../geocoding';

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
jest.mock('@wordpress/components', () => ({
	TextControl: ({ label, value, onChange }) => (
		<input
			aria-label={label}
			value={value}
			onChange={(event) => onChange(event.target.value)}
		/>
	),
	Button: ({ children, onClick, disabled }) => (
		<button type="button" onClick={onClick} data-disabled={disabled}>
			{children}
		</button>
	),
	Notice: ({ children }) => <div role="alert">{children}</div>,
	Spinner: () => null,
}));
jest.mock('@wordpress/a11y', () => ({ speak: jest.fn() }));
jest.mock('../geocoding', () => ({
	config: () => ({ provider: 'nominatim' }),
	geocodeForward: jest.fn(),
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
			_marker: marker,
		},
	};
});

require('./index');

let container;
let root;

async function mount(meta) {
	mockInitialMeta = meta;
	const Panel = mockRender;
	// Async act: the map is created behind a promise.
	await act(async () => root.render(<Panel />));
}

const field = (label) => container.querySelector(`[aria-label="${label}"]`);
const button = (name) =>
	[...container.querySelectorAll('button')].find((b) =>
		b.textContent.includes(name)
	);

function type(label, value) {
	const input = field(label);
	const setter = Object.getOwnPropertyDescriptor(
		window.HTMLInputElement.prototype,
		'value'
	).set;
	act(() => {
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
	geocodeForward.mockReset();
	geocodeReverse.mockReset();
	L.map.mockClear();
	L.marker.mockClear();
	L._map.setView.mockClear();
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	delete navigator.geolocation;
});

describe('GeoTagrPanel fields', () => {
	it('shows stored values and hides the 0,0 placeholder', async () => {
		await mount({
			_geo_tagr_lat: 0,
			_geo_tagr_lng: 0,
			_geo_tagr_place: 'Cafe',
			_geo_tagr_address: '1 Main St',
		});
		expect(field('Latitude').value).toBe('');
		expect(field('Longitude').value).toBe('');
		expect(field('Place name').value).toBe('Cafe');
		expect(field('Full address').value).toBe('1 Main St');
		expect(L._map.setView).toHaveBeenCalledWith([0, 0], 2);
		expect(L.marker).not.toHaveBeenCalled();
	});

	it('editing a text field never persists the placeholder', async () => {
		await mount({
			_geo_tagr_lat: 0,
			_geo_tagr_lng: 0,
			_geo_tagr_place: '',
		});
		type('Place name', 'Corner');
		expect(mockMetaEdits).toEqual([{ _geo_tagr_place: 'Corner' }]);
	});

	it('a cleared coordinate sends null and a typed one a number', async () => {
		await mount({ _geo_tagr_lat: 41.5, _geo_tagr_lng: -81.7 });
		expect(L._map.setView).toHaveBeenCalledWith([41.5, -81.7], 12);
		expect(L.marker).toHaveBeenCalledWith([41.5, -81.7], {
			draggable: false,
		});

		type('Latitude', '');
		expect(mockMetaEdits[0]).toEqual({
			_geo_tagr_lat: null,
			_geo_tagr_lng: -81.7,
		});

		type('Latitude', '40.25');
		expect(mockMetaEdits[1]._geo_tagr_lat).toBe(40.25);
		expect(L._map.setView).toHaveBeenLastCalledWith([40.25, -81.7], 12);
		// Clearing the latitude removed the marker, so a new one is placed.
		expect(L._marker.remove).toHaveBeenCalled();
		expect(L.marker).toHaveBeenLastCalledWith([40.25, -81.7], {
			draggable: false,
		});
	});
});

describe('GeoTagrPanel lookups', () => {
	it('Search on Address asks for an address first', async () => {
		await mount({});
		await click('Search on Address');
		expect(container.querySelector('[role="alert"]').textContent).toBe(
			'Enter an address to search.'
		);
		expect(geocodeForward).not.toHaveBeenCalled();
	});

	it('Search on Address writes all four keys and announces', async () => {
		geocodeForward.mockResolvedValue({
			lat: 41.5,
			lng: -81.7,
			name: 'Cafe',
			address: '1 Main St, Cleveland',
		});
		await mount({ _geo_tagr_address: '1 main' });

		await click('Search on Address');

		expect(geocodeForward).toHaveBeenCalledWith('1 main');
		expect(mockMetaEdits).toEqual([
			{
				_geo_tagr_lat: 41.5,
				_geo_tagr_lng: -81.7,
				_geo_tagr_place: 'Cafe',
				_geo_tagr_address: '1 Main St, Cleveland',
			},
		]);
		expect(speak).toHaveBeenCalledWith('Location found: Cafe');
	});

	it('Search on Address reports no result and failure', async () => {
		await mount({ _geo_tagr_address: 'x' });
		geocodeForward.mockResolvedValue(null);
		await click('Search on Address');
		expect(container.querySelector('[role="alert"]').textContent).toBe(
			'No results found for that address.'
		);

		geocodeForward.mockRejectedValue(new Error('x'));
		await click('Search on Address');
		expect(container.querySelector('[role="alert"]').textContent).toBe(
			'Address lookup failed. Please try again.'
		);
		expect(mockMetaEdits).toEqual([]);
	});

	it('Use my location rounds the position, then adds the names', async () => {
		navigator.geolocation = {
			getCurrentPosition: (resolve) =>
				resolve({
					coords: { latitude: 41.1234567, longitude: -81.7654321 },
				}),
		};
		geocodeReverse.mockResolvedValue({ name: '', address: 'Main St' });
		await mount({ _geo_tagr_lat: 0, _geo_tagr_lng: 0 });

		await click('Use my location');

		expect(geocodeReverse).toHaveBeenCalledWith(41.12346, -81.76543);
		expect(mockMetaEdits).toEqual([
			{ _geo_tagr_lat: 41.12346, _geo_tagr_lng: -81.76543 },
			{
				_geo_tagr_lat: 41.12346,
				_geo_tagr_lng: -81.76543,
				_geo_tagr_place: '',
				_geo_tagr_address: 'Main St',
			},
		]);
		expect(speak).toHaveBeenCalledWith('Location found: Main St');
		expect(button('Use my location')).toBeDefined();
	});

	it('Use my location shows a geolocation error', async () => {
		await mount({});
		await click('Use my location');
		expect(container.querySelector('[role="alert"]').textContent).toBe(
			'Geolocation is not supported by your browser.'
		);

		navigator.geolocation = {
			getCurrentPosition: (resolve, reject) =>
				reject({ message: 'User denied' }),
		};
		await click('Use my location');
		expect(container.querySelector('[role="alert"]').textContent).toBe(
			'User denied'
		);
	});
});
