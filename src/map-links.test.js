/**
 * Unit tests for reading locations from pasted text and Google Maps links.
 */
import {
	classifySearchInput,
	isShortMapLink,
	parseCoordinateText,
	parseGoogleMapsUrl,
	resolveMapLink,
} from './map-links';

/** The redirect target of https://maps.app.goo.gl/5F7vnV7bL5sAcTJL6. */
const SHARED_PIN =
	"https://www.google.com/maps/place/41%C2%B019'11.0%22N+81%C2%B037'10.0%22W/@41.31957,-81.6201392,18.85z/data=!4m4!3m3!8m2!3d41.319722!4d-81.619444!18m1!1e1?entry=tts&g_ep=EgoyMDI2MTIwOS4wIOC7DCoASAFQAw%3D%3D&skid=09c4c952-ab54-48c2-b968-54ea2ea782ff";

describe('parseCoordinateText()', () => {
	it.each([
		['41.3197, -81.6194', 41.3197, -81.6194],
		['41.3197,-81.6194', 41.3197, -81.6194],
		['41.3197 -81.6194', 41.3197, -81.6194],
		['  -12.5 , +130  ', -12.5, 130],
	])('reads decimals %p', (text, lat, lng) => {
		expect(parseCoordinateText(text)).toEqual({ lat, lng });
	});

	it.each([
		[`41°19'11"N 81°37'10"W`],
		[`41°19'11.0"N, 81°37'10.0"W`],
		[`41°19′11″N 81°37′10″W`],
		[`41°19'11"n 81°37'10"w`],
		[`N41°19'11" W81°37'10"`],
	])('reads DMS %p', (text) => {
		const result = parseCoordinateText(text);
		expect(result.lat).toBeCloseTo(41.319722, 5);
		expect(result.lng).toBeCloseTo(-81.619444, 5);
	});

	it('reads decimal minutes', () => {
		const result = parseCoordinateText(`41°19.5'N 81°37.25'W`);
		expect(result.lat).toBeCloseTo(41.325, 6);
		expect(result.lng).toBeCloseTo(-81.620833, 5);
	});

	it.each([
		[`41°61'11"N 81°37'10"W`, '61 minutes'],
		[`41°19'60"N 81°37'10"W`, '60 seconds'],
		[`41°19'11"S 81°37'10"N`, 'N on longitude'],
		[`81°37'10"W 41°19'11"N`, 'W on latitude'],
		[`-41°19'11"N 81°37'10"W`, 'sign and hemisphere'],
		[`90°0'1"N 10°W`, 'past the pole'],
		[`41°19.5'11"N 81°W`, 'seconds after decimal minutes'],
		['West Side Market', 'words'],
		['West Side 123', 'words and a number'],
		['41.3', 'one number'],
	])('rejects %p (%s)', (text) => {
		expect(parseCoordinateText(text)).toBeNull();
	});
});

describe('parseGoogleMapsUrl()', () => {
	it('takes the pin, not the view centre', () => {
		expect(parseGoogleMapsUrl(SHARED_PIN)).toEqual({
			ok: true,
			lat: 41.319722,
			lng: -81.619444,
		});
	});

	it.each([
		['https://www.google.com/maps?q=41.3,-81.6'],
		['https://www.google.com/maps/search/?api=1&query=41.3%2C-81.6'],
		['https://maps.google.com/?ll=41.3,-81.6'],
		['https://www.google.com/maps/place/41.3,-81.6'],
		['https://google.com/maps/place/41.3+-81.6/@1,2,3z'],
	])('reads coordinates from %p', (url) => {
		expect(parseGoogleMapsUrl(url)).toEqual({
			ok: true,
			lat: 41.3,
			lng: -81.6,
		});
	});

	it.each([
		['https://www.google.com/maps/@41.3,-81.6,15z', 'view centre only'],
		[
			'https://www.google.com/maps/dir/a/b/data=!3d1!4d2!3d3!4d4',
			'two pins',
		],
		[
			'https://www.google.com/maps/place/Some+Cafe/@41.3,-81.6,15z',
			'name only',
		],
		['https://www.google.com/maps/place/%E0%A4%A', 'bad encoding'],
	])('finds no pin in %p (%s)', (url) => {
		expect(parseGoogleMapsUrl(url)).toEqual({
			ok: false,
			reason: 'no-pin',
		});
	});

	it('accepts the same pin repeated', () => {
		expect(
			parseGoogleMapsUrl(
				'https://www.google.com/maps/data=!3d1.5!4d2.5!3d1.5!4d2.5'
			)
		).toEqual({ ok: true, lat: 1.5, lng: 2.5 });
	});

	it.each([
		['https://google.com.evil.com/maps?q=1,2'],
		['https://maps.google.evil.com/?q=1,2'],
		['https://www.google.co.uk/maps?q=1,2'],
		['http://www.google.com/maps?q=1,2'],
		['https://user@www.google.com/maps?q=1,2'],
		['https://www.google.com:8443/maps?q=1,2'],
		['https://www.google.com/mapsfoo?q=1,2'],
		['https://www.google.com/search?q=1,2'],
		['not a url'],
	])('refuses %p', (url) => {
		expect(parseGoogleMapsUrl(url)).toEqual({
			ok: false,
			reason: 'not-google',
		});
	});
});

describe('isShortMapLink()', () => {
	it.each([
		['https://maps.app.goo.gl/5F7vnV7bL5sAcTJL6', true],
		['https://goo.gl/maps/abc123', true],
		['https://goo.gl/abc123', false],
		['https://maps.app.goo.gl/', false],
		['http://maps.app.goo.gl/abc', false],
		['https://maps.app.goo.gl.evil.com/abc', false],
		['https://evil.com/maps.app.goo.gl/abc', false],
	])('%p → %p', (url, expected) => {
		expect(isShortMapLink(url)).toBe(expected);
	});
});

describe('classifySearchInput()', () => {
	it('sorts each kind of input', () => {
		expect(classifySearchInput('41.3, -81.6')).toEqual({
			kind: 'coords',
			lat: 41.3,
			lng: -81.6,
		});
		expect(classifySearchInput(' https://maps.app.goo.gl/x1 ')).toEqual({
			kind: 'short-link',
			url: 'https://maps.app.goo.gl/x1',
		});
		expect(classifySearchInput(SHARED_PIN).kind).toBe('maps-url');
		expect(
			classifySearchInput('https://www.google.com/maps/@1,2,3z').result
		).toEqual({ ok: false, reason: 'no-pin' });
		expect(classifySearchInput('https://example.com/rock')).toEqual({
			kind: 'other-url',
		});
		expect(classifySearchInput('West Side Market')).toEqual({
			kind: 'text',
		});
	});
});

describe('resolveMapLink()', () => {
	beforeEach(() => {
		window.geoTagrData = {
			linkResolverUrl:
				'https://example.test/wp-json/geotagr/v1/resolve-link',
			nonce: 'n1',
		};
	});
	afterEach(() => {
		delete window.geoTagrData;
		delete global.fetch;
	});

	it('sends the link with the nonce and returns the target', async () => {
		global.fetch = jest.fn(() =>
			Promise.resolve({
				ok: true,
				json: () => Promise.resolve({ url: SHARED_PIN }),
			})
		);
		await expect(
			resolveMapLink('https://maps.app.goo.gl/x1')
		).resolves.toBe(SHARED_PIN);
		const [called, opts] = global.fetch.mock.calls[0];
		expect(new URL(called).searchParams.get('url')).toBe(
			'https://maps.app.goo.gl/x1'
		);
		expect(opts.headers['X-WP-Nonce']).toBe('n1');
	});

	it('rejects with the server message', async () => {
		global.fetch = jest.fn(() =>
			Promise.resolve({
				ok: false,
				statusText: 'Unprocessable',
				json: () => Promise.resolve({ message: 'Not a map link.' }),
			})
		);
		await expect(
			resolveMapLink('https://maps.app.goo.gl/x1')
		).rejects.toThrow('Not a map link.');
	});
});
