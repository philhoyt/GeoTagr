/**
 * Unit tests for the QuickPostr extension's value handling.
 *
 * The composer does the collecting; what GeoTagr owns is the definition it
 * registers and the two functions that decide what is sent. The property
 * that matters: the geo key is omitted entirely when there is nothing to
 * save, and null coordinates are never sent.
 */

// The chip pulls in the geocoding hooks; its rendering is not under test.
jest.mock('./GeoChip', () => () => null);

const {
	EMPTY_GEO,
	isGeoEmpty,
	serializeGeo,
	registerGeoExtension,
} = require('./extension');

/**
 * A stand-in for window.quickpostr that records one registration.
 *
 * @param {string[]} taken Names already registered.
 * @return {Object} The registry.
 */
function fakeRegistry(taken = []) {
	const registered = taken.map((name) => ({ name }));
	return {
		registered,
		getExtensions: () => registered,
		registerExtension(name, definition) {
			if (registered.some((extension) => extension.name === name)) {
				return false;
			}
			registered.push({ name, ...definition });
			return true;
		},
	};
}

const activeGeo = {
	active: true,
	lat: 51.5072,
	lng: -0.1276,
	place: 'London',
	address: 'Westminster, London',
};

/**
 * What the composer would put under quickpostr_ext for this value, following
 * the contract: skip when isEmpty, otherwise serialize.
 *
 * @param {Object} value The geo value.
 * @return {Object} The request fields.
 */
function fields(value) {
	const registry = fakeRegistry();
	expect(registerGeoExtension(registry)).toBe(true);
	const [ext] = registry.registered;
	if (ext.isEmpty(value)) {
		return {};
	}
	return { quickpostr_ext: { geo: ext.serialize(value) } };
}

describe('registerGeoExtension', () => {
	it('registers as a persistent chip at priority 25', () => {
		const registry = fakeRegistry();
		expect(registerGeoExtension(registry)).toBe(true);
		const [ext] = registry.registered;
		expect(ext.name).toBe('geo');
		expect(ext.label).toBe('Location');
		expect(ext.priority).toBe(25);
		expect(ext.persist).toBe(true);
		expect(typeof ext.chip).toBe('function');
		expect(ext.initialValue()).toEqual(EMPTY_GEO);
		expect(ext.isEmpty).toBe(isGeoEmpty);
		expect(ext.serialize).toBe(serializeGeo);
	});

	it('does nothing without a registry', () => {
		expect(registerGeoExtension(undefined)).toBe(false);
		expect(registerGeoExtension({})).toBe(false);
	});

	it('stays out of the way when geo is already registered', () => {
		const registry = fakeRegistry(['geo']);
		expect(registerGeoExtension(registry)).toBe(false);
		expect(registry.registered).toEqual([{ name: 'geo' }]);
	});

	it('registers when other extensions are present', () => {
		const registry = fakeRegistry(['note']);
		expect(registerGeoExtension(registry)).toBe(true);
		expect(registry.registered.map((ext) => ext.name)).toEqual([
			'note',
			'geo',
		]);
	});
});

describe('the geo value', () => {
	it('maps active geo state onto quickpostr_ext.geo', () => {
		expect(fields(activeGeo)).toEqual({
			quickpostr_ext: {
				geo: {
					lat: 51.5072,
					lng: -0.1276,
					place: 'London',
					address: 'Westminster, London',
				},
			},
		});
	});

	it('sends nothing when the chip was dismissed', () => {
		expect(fields({ ...activeGeo, active: false })).toEqual({});
	});

	it('sends nothing before anything was attached', () => {
		expect(fields(EMPTY_GEO)).toEqual({});
	});

	it('sends nothing when geolocation failed and left a null lat', () => {
		expect(fields({ ...EMPTY_GEO, active: true })).toEqual({});
	});

	it('sends a typed place name even with no coordinates', () => {
		const result = fields({
			active: true,
			lat: null,
			lng: null,
			place: 'My Back Garden',
			address: '',
		});
		expect(result.quickpostr_ext.geo).toEqual({
			place: 'My Back Garden',
		});
	});

	it('omits lat/lng entirely rather than sending null', () => {
		const result = fields({
			active: true,
			lat: null,
			lng: null,
			place: 'Somewhere',
			address: 'Some road',
		});
		expect('lat' in result.quickpostr_ext.geo).toBe(false);
		expect('lng' in result.quickpostr_ext.geo).toBe(false);
		expect(result.quickpostr_ext.geo.address).toBe('Some road');
	});

	it('treats a whitespace-only place name as empty', () => {
		expect(
			fields({
				active: true,
				lat: null,
				lng: null,
				place: '   ',
				address: '',
			})
		).toEqual({});
	});

	it('accepts a zero latitude rather than treating it as missing', () => {
		const result = fields({
			active: true,
			lat: 0,
			lng: 0,
			place: 'Null Island',
			address: '',
		});
		expect(result.quickpostr_ext.geo.lat).toBe(0);
		expect(result.quickpostr_ext.geo.lng).toBe(0);
	});
});
