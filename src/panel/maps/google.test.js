/**
 * Unit tests for the Google Maps loader and adapter, against a fake API.
 */
import { loadGoogleMaps, resetGoogleMapsLoader } from './google-loader';
import { createGoogleMap } from './google';
import { pickMapFactory } from './index';

jest.mock('./leaflet', () => ({ createLeafletMap: 'leaflet' }));

function installFakeGoogle() {
	const mapListeners = {};
	const map = {
		addListener: jest.fn((name, fn) => {
			mapListeners[name] = fn;
			return { remove: jest.fn() };
		}),
		getZoom: jest.fn(() => 12),
		getBounds: jest.fn(() => ({ contains: () => false })),
		setCenter: jest.fn(),
		setZoom: jest.fn(),
	};
	const markers = [];
	function Map(container, opts) {
		map.container = container;
		map.opts = opts;
		return map;
	}
	function AdvancedMarkerElement(opts) {
		const listeners = {};
		const marker = {
			...opts,
			addEventListener: (name, fn) => {
				listeners[name] = fn;
			},
			fire: (name) => listeners[name](),
		};
		markers.push(marker);
		return marker;
	}
	window.google = {
		maps: {
			importLibrary: jest.fn((name) =>
				Promise.resolve(
					name === 'maps' ? { Map } : { AdvancedMarkerElement }
				)
			),
		},
	};
	return { map, markers, mapListeners };
}

afterEach(() => {
	resetGoogleMapsLoader();
	delete window.google;
	delete window.geoTagrData;
	document.head.innerHTML = '';
});

describe('loadGoogleMaps()', () => {
	it('injects one async script tag and resolves after the callback', async () => {
		const first = loadGoogleMaps('KEY');
		const second = loadGoogleMaps('KEY');
		expect(first).toBe(second);

		const scripts = document.head.querySelectorAll('script');
		expect(scripts).toHaveLength(1);
		const src = new URL(scripts[0].src);
		expect(src.origin + src.pathname).toBe(
			'https://maps.googleapis.com/maps/api/js'
		);
		expect(src.searchParams.get('key')).toBe('KEY');
		expect(src.searchParams.get('loading')).toBe('async');

		installFakeGoogle();
		window[src.searchParams.get('callback')]();
		const classes = await first;
		expect(typeof classes.Map).toBe('function');
		expect(typeof classes.AdvancedMarkerElement).toBe('function');
	});

	it('rejects when the script fails to load', async () => {
		const promise = loadGoogleMaps('KEY');
		document.head.querySelector('script').onerror();
		await expect(promise).rejects.toThrow('failed to load');
	});
});

describe('createGoogleMap()', () => {
	it('uses the saved Map ID, places a draggable marker and reports picks', async () => {
		const { map, markers, mapListeners } = installFakeGoogle();
		window.geoTagrData = { googleMapsKey: 'KEY', googleMapId: 'abc' };
		const onPick = jest.fn();
		const container = document.createElement('div');

		const handle = await createGoogleMap(container, {
			center: [1, 2],
			zoom: 12,
			point: [1, 2],
			interactive: true,
			onPick,
		});

		expect(map.opts.mapId).toBe('abc');
		expect(map.opts.center).toEqual({ lat: 1, lng: 2 });
		expect(markers[0].gmpDraggable).toBe(true);

		mapListeners.click({ latLng: { lat: () => 3, lng: () => 4 } });
		expect(onPick).toHaveBeenLastCalledWith(3, 4);

		markers[0].position = { lat: () => 5, lng: () => 6 };
		markers[0].fire('gmp-dragend');
		expect(onPick).toHaveBeenLastCalledWith(5, 6);

		handle.setPoint(7, 8);
		expect(markers[0].position).toEqual({ lat: 7, lng: 8 });
		expect(map.setCenter).toHaveBeenCalledWith({ lat: 7, lng: 8 });

		handle.clearPoint();
		expect(markers[0].map).toBeNull();
	});

	it('falls back to the demo Map ID and adds no click handler for a preview', async () => {
		const { map } = installFakeGoogle();
		window.geoTagrData = { googleMapsKey: 'KEY' };
		await createGoogleMap(document.createElement('div'), {
			center: [0, 0],
			zoom: 2,
			point: null,
			interactive: false,
			onPick: jest.fn(),
		});
		expect(map.opts.mapId).toBe('DEMO_MAP_ID');
		expect(map.addListener).not.toHaveBeenCalled();
	});
});

describe('pickMapFactory()', () => {
	it('picks leaflet for nominatim', () => {
		expect(pickMapFactory()).toBe('leaflet');
	});

	it('picks google for google with a maps key, nothing without one', () => {
		window.geoTagrData = {
			geocodingProvider: 'google',
			geocodingHasKey: true,
			googleMapsKey: 'KEY',
		};
		expect(pickMapFactory()).toBe(createGoogleMap);

		window.geoTagrData.googleMapsKey = '';
		expect(pickMapFactory()).toBeNull();
	});
});
