/**
 * Unit tests for the QuickPostr chip's detect() hook.
 *
 * detect() resolves to { lat, lng, place, address } from the Google proxy or
 * Nominatim, and rejects with the geolocation error or
 * Error('geolocation-unavailable'); loading is true only while it runs.
 */
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import useGeoLocation from './useGeoLocation';
import { resetNominatimPacing } from '../nominatim';

global.IS_REACT_ACT_ENVIRONMENT = true;

function renderHook(geocoding) {
	const result = {};
	function Harness() {
		Object.assign(result, useGeoLocation(geocoding));
		return null;
	}
	const root = createRoot(document.createElement('div'));
	act(() => root.render(<Harness />));
	return { result, unmount: () => act(() => root.unmount()) };
}

function mockPosition(lat, lng) {
	navigator.geolocation = {
		getCurrentPosition: jest.fn((resolve) =>
			resolve({ coords: { latitude: lat, longitude: lng } })
		),
	};
}

function mockFetch(body) {
	global.fetch = jest.fn(() =>
		Promise.resolve({ ok: true, json: () => Promise.resolve(body) })
	);
}

beforeEach(() => {
	resetNominatimPacing();
});

afterEach(() => {
	delete navigator.geolocation;
	delete global.fetch;
});

describe('useGeoLocation().detect()', () => {
	it('rejects with geolocation-unavailable when the API is missing', async () => {
		const { result, unmount } = renderHook({ provider: 'nominatim' });
		await expect(result.detect()).rejects.toThrow(
			'geolocation-unavailable'
		);
		unmount();
	});

	it('passes a position error through and clears loading', async () => {
		const positionError = { code: 1, message: 'denied' };
		navigator.geolocation = {
			getCurrentPosition: jest.fn((resolve, reject) =>
				reject(positionError)
			),
		};
		const { result, unmount } = renderHook({ provider: 'nominatim' });

		let caught;
		await act(async () => {
			caught = await result.detect().catch((err) => err);
		});

		expect(caught).toBe(positionError);
		expect(result.loading).toBe(false);
		expect(
			navigator.geolocation.getCurrentPosition.mock.calls[0][2]
		).toEqual({ timeout: 10000, maximumAge: 60000 });
		unmount();
	});

	it('reverse-geocodes through the Google proxy with the nonce', async () => {
		mockPosition(41.5, -81.7);
		mockFetch({ name: 'Cafe', address: '1 Main St' });
		const { result, unmount } = renderHook({
			provider: 'google',
			proxyUrl: 'https://example.test/wp-json/geotagr/v1/geocode',
			nonce: 'n1',
		});

		let location;
		await act(async () => {
			location = await result.detect();
		});

		expect(location).toEqual({
			lat: 41.5,
			lng: -81.7,
			place: 'Cafe',
			address: '1 Main St',
		});
		const [url, options] = global.fetch.mock.calls[0];
		expect(url).toBe(
			'https://example.test/wp-json/geotagr/v1/geocode?type=reverse&lat=41.5&lng=-81.7'
		);
		expect(options).toEqual({ headers: { 'X-WP-Nonce': 'n1' } });
		expect(result.loading).toBe(false);
		unmount();
	});

	it('rounds the device position to five decimals before using it', async () => {
		mockPosition(41.1234567, -81.7654321);
		mockFetch({ name: 'Cafe', display_name: '1 Main St' });
		const { result, unmount } = renderHook({ provider: 'nominatim' });

		let location;
		await act(async () => {
			location = await result.detect();
		});

		expect(location.lat).toBe(41.12346);
		expect(location.lng).toBe(-81.76543);
		expect(global.fetch.mock.calls[0][0]).toContain(
			'lat=41.12346&lon=-81.76543'
		);
		unmount();
	});

	it('uses Nominatim for google without a proxy URL, and for anything else', async () => {
		mockPosition(41.5, -81.7);
		mockFetch({ display_name: 'Main Street, Cleveland, Ohio' });
		const { result, unmount } = renderHook({ provider: 'google' });

		let location;
		await act(async () => {
			location = await result.detect();
		});

		expect(global.fetch.mock.calls[0][0]).toBe(
			'https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=41.5&lon=-81.7'
		);
		// Like the block editor panel, an unnamed spot gets no place name
		// rather than the first part of its address.
		expect(location).toEqual({
			lat: 41.5,
			lng: -81.7,
			place: '',
			address: 'Main Street, Cleveland, Ohio',
		});
		unmount();
	});

	it('does not take a road name as the place, as the panel does not', async () => {
		mockPosition(41.5, -81.7);
		mockFetch({
			name: 'Main Street',
			category: 'highway',
			display_name: 'Main Street, Cleveland, Ohio',
		});
		const { result, unmount } = renderHook({ provider: 'nominatim' });

		let location;
		await act(async () => {
			location = await result.detect();
		});

		expect(location.place).toBe('');
		expect(location.address).toBe('Main Street, Cleveland, Ohio');
		unmount();
	});

	it('prefers the Nominatim name and tolerates an empty answer', async () => {
		mockPosition(1, 2);
		mockFetch({ name: 'Park', display_name: 'Park, Town' });
		const { result, unmount } = renderHook(undefined);

		let location;
		await act(async () => {
			location = await result.detect();
		});
		expect(location.place).toBe('Park');

		mockFetch({});
		await act(async () => {
			location = await result.detect();
		});
		expect(location).toEqual({ lat: 1, lng: 2, place: '', address: '' });
		unmount();
	});

	it.each([
		['Nominatim', { provider: 'nominatim' }],
		[
			'the Google proxy',
			{
				provider: 'google',
				proxyUrl: 'https://example.test/wp-json/geotagr/v1/geocode',
				nonce: 'n1',
			},
		],
	])(
		'keeps the position when %s answers with an error status',
		async (_, config) => {
			mockPosition(41.5, -81.7);
			global.fetch = jest.fn(() =>
				Promise.resolve({
					ok: false,
					status: 403,
					json: () => Promise.resolve({ code: 'rest_forbidden' }),
				})
			);
			const { result, unmount } = renderHook(config);

			let location;
			await act(async () => {
				location = await result.detect();
			});

			expect(location).toEqual({
				lat: 41.5,
				lng: -81.7,
				place: '',
				address: '',
				lookupFailed: true,
			});
			expect(result.loading).toBe(false);
			unmount();
		}
	);
});
