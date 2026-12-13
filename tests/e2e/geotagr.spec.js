/**
 * E2E: block editor panel, Location Name block, and asset gating.
 */

const { test, expect } = require('@wordpress/e2e-test-utils-playwright');

/**
 * Expand the GeoTagr document panel if it is collapsed.
 *
 * @param {import('@playwright/test').Page} page
 */
async function openGeoTagrPanel(page) {
	const toggle = page
		.getByRole('region', { name: 'Editor settings' })
		.getByRole('button', { name: 'GeoTagr' });
	if ((await toggle.getAttribute('aria-expanded')) === 'false') {
		await toggle.click();
	}
}

/**
 * Open the location picker from the GeoTagr panel.
 *
 * @param {import('@playwright/test').Page} page
 * @return {import('@playwright/test').Locator} The picker dialog.
 */
async function openPicker(page) {
	const sidebar = page.getByRole('region', { name: 'Editor settings' });
	await sidebar
		.getByRole('button', { name: /^(Set|Change) location$/ })
		.click();
	const dialog = page.getByRole('dialog', { name: 'Set location' });
	await expect(dialog).toBeVisible();
	return dialog;
}

/**
 * Answer map tiles and Nominatim locally, so no test reaches the network.
 *
 * @param {import('@playwright/test').Page} page
 * @param {Object}                          [reverse] Body for /reverse.
 */
async function stubOpenStreetMap(page, reverse = {}) {
	await page.route('**/tile.openstreetmap.org/**', (route) =>
		route.fulfill({ status: 204 })
	);
	await page.route('**/nominatim.openstreetmap.org/reverse**', (route) =>
		route.fulfill({ json: reverse })
	);
}

/**
 * Save the geocoding provider and server key on the settings page.
 *
 * @param {Object}                          admin    Admin utils.
 * @param {import('@playwright/test').Page} page     Page.
 * @param {string}                          provider 'nominatim' or 'google'.
 * @param {string}                          key      Server geocoding key.
 */
async function setProvider(admin, page, provider, key) {
	await admin.visitAdminPage('options-general.php', 'page=geotagr-settings');
	await page.locator('#geotagr-provider').selectOption(provider);
	await page.locator('#geotagr-api-key').fill(key);
	await page.getByRole('button', { name: 'Save Changes' }).click();
	await expect(page.locator('#setting-error-settings_updated')).toBeVisible();
}

async function savedMeta(requestUtils, postId) {
	const saved = await requestUtils.rest({
		path: `/wp/v2/posts/${postId}`,
		params: { context: 'edit' },
	});
	return saved.meta;
}

test.describe('GeoTagr', () => {
	test.beforeAll(async ({ requestUtils }) => {
		// The PHPUnit bootstrap reinstalls the tests site with no active
		// plugin or theme, so set both before each E2E run.
		await requestUtils.activatePlugin('geotagr');
		await requestUtils.activateTheme('twentytwentyfive');
	});

	test.afterAll(async ({ requestUtils }) => {
		await requestUtils.deleteAllPosts();
	});

	test('picker applies typed details; the Location Name block renders them', async ({
		admin,
		editor,
		page,
		requestUtils,
	}) => {
		await stubOpenStreetMap(page);
		await admin.createNewPost({ title: 'Geotagged post' });
		await editor.openDocumentSettingsSidebar();
		await openGeoTagrPanel(page);

		const dialog = await openPicker(page);
		await dialog.getByRole('textbox', { name: 'Latitude' }).fill('41.4993');
		await dialog
			.getByRole('textbox', { name: 'Longitude' })
			.fill('-81.6944');
		await dialog
			.getByRole('textbox', { name: 'Place name' })
			.fill('West Side Market');
		await dialog.getByRole('button', { name: 'Use this location' }).click();
		await expect(dialog).toBeHidden();

		await editor.insertBlock({ name: 'geotagr/location-name' });
		await expect(
			editor.canvas.locator('[data-type="geotagr/location-name"]')
		).toHaveText('West Side Market');

		const postId = await editor.publishPost();
		const meta = await savedMeta(requestUtils, postId);
		expect(meta._geo_tagr_lat).toBeCloseTo(41.4993, 4);
		expect(meta._geo_tagr_lng).toBeCloseTo(-81.6944, 4);
		expect(meta._geo_tagr_place).toBe('West Side Market');

		await page.goto(`/?p=${postId}`);
		await expect(
			page.locator('.wp-block-geotagr-location-name')
		).toHaveText('West Side Market');
	});

	test('search, pick a result, apply and save', async ({
		admin,
		editor,
		page,
		requestUtils,
	}) => {
		await stubOpenStreetMap(page);
		await page.route('**/nominatim.openstreetmap.org/search**', (route) =>
			route.fulfill({
				json: [
					{
						lat: '41.4847',
						lon: '-81.7030',
						name: 'West Side Market',
						display_name:
							'West Side Market, 1979 W 25th St, Cleveland',
					},
				],
			})
		);
		await admin.createNewPost({ title: 'Searched post' });
		await editor.openDocumentSettingsSidebar();
		await openGeoTagrPanel(page);

		const dialog = await openPicker(page);
		await dialog
			.getByRole('textbox', { name: 'Search for a place or address' })
			.fill('west side market');
		await dialog
			.getByRole('button', { name: 'Search', exact: true })
			.click();
		await dialog.getByRole('button', { name: /^West Side Market/ }).click();
		await expect(
			dialog.getByRole('textbox', { name: 'Latitude' })
		).toHaveValue('41.4847');
		await dialog.getByRole('button', { name: 'Use this location' }).click();

		await editor.saveDraft();
		const postId = await editor.page.evaluate(() =>
			window.wp.data.select('core/editor').getCurrentPostId()
		);
		const meta = await savedMeta(requestUtils, postId);
		expect(meta._geo_tagr_lat).toBeCloseTo(41.4847, 4);
		expect(meta._geo_tagr_lng).toBeCloseTo(-81.703, 4);
		expect(meta._geo_tagr_place).toBe('West Side Market');
		expect(meta._geo_tagr_address).toBe(
			'West Side Market, 1979 W 25th St, Cleveland'
		);
	});

	test('coordinates and a full Google Maps URL set the pin without a search', async ({
		admin,
		editor,
		page,
	}) => {
		await stubOpenStreetMap(page, {
			name: 'Rock',
			display_name: 'Rock, The Woods',
		});
		const searches = [];
		page.on('request', (request) => {
			if (/nominatim\.openstreetmap\.org\/search/.test(request.url())) {
				searches.push(request.url());
			}
		});
		await admin.createNewPost({ title: 'Pasted location post' });
		await editor.openDocumentSettingsSidebar();
		await openGeoTagrPanel(page);

		const dialog = await openPicker(page);
		const box = dialog.getByRole('textbox', {
			name: 'Search for a place or address',
		});
		const searchButton = dialog.getByRole('button', {
			name: 'Search',
			exact: true,
		});
		const lat = dialog.getByRole('textbox', { name: 'Latitude' });
		const lng = dialog.getByRole('textbox', { name: 'Longitude' });

		await box.fill(`41°19'11"N 81°37'10"W`);
		await searchButton.click();
		await expect(lat).toHaveValue('41.31972');
		await expect(lng).toHaveValue('-81.61944');
		await expect(
			dialog.getByRole('textbox', { name: 'Place name' })
		).toHaveValue('Rock');

		await box.fill(
			'https://www.google.com/maps/place/x/@41.31957,-81.6201392,18.85z/data=!4m4!3m3!8m2!3d41.5!4d-81.5!18m1!1e1'
		);
		await searchButton.click();
		await expect(lat).toHaveValue('41.5');
		await expect(lng).toHaveValue('-81.5');

		await box.fill('https://example.com/rock');
		await searchButton.click();
		await expect(
			dialog.getByText('Only Google Maps links are supported.')
		).toBeVisible();
		expect(searches).toEqual([]);
	});

	test('a Google Maps short link is resolved and saved', async ({
		admin,
		editor,
		page,
		requestUtils,
	}) => {
		await stubOpenStreetMap(page, {
			name: 'Rock',
			display_name: 'Rock, The Woods',
		});
		const asked = [];
		// The server's call to Google is covered by PHPUnit with a faked
		// HTTP layer; here the route's answer is stubbed.
		// A predicate, since the tests site may use ?rest_route= URLs.
		await page.route(/resolve-link/, (route) => {
			asked.push(new URL(route.request().url()).searchParams.get('url'));
			return route.fulfill({
				json: {
					url: 'https://www.google.com/maps/place/x/@41.31957,-81.6201392,18.85z/data=!4m4!3m3!8m2!3d41.319722!4d-81.619444!18m1!1e1',
				},
			});
		});
		await admin.createNewPost({ title: 'Short link post' });
		await editor.openDocumentSettingsSidebar();
		await openGeoTagrPanel(page);

		const dialog = await openPicker(page);
		await dialog
			.getByRole('textbox', { name: 'Search for a place or address' })
			.fill('https://maps.app.goo.gl/5F7vnV7bL5sAcTJL6');
		await dialog
			.getByRole('button', { name: 'Search', exact: true })
			.click();
		await expect(
			dialog.getByRole('textbox', { name: 'Latitude' })
		).toHaveValue('41.31972');
		expect(asked).toEqual(['https://maps.app.goo.gl/5F7vnV7bL5sAcTJL6']);
		await expect(
			dialog.getByRole('textbox', { name: 'Place name' })
		).toHaveValue('Rock');
		await dialog.getByRole('button', { name: 'Use this location' }).click();

		await editor.saveDraft();
		const postId = await editor.page.evaluate(() =>
			window.wp.data.select('core/editor').getCurrentPostId()
		);
		const meta = await savedMeta(requestUtils, postId);
		expect(meta._geo_tagr_lat).toBeCloseTo(41.31972, 5);
		expect(meta._geo_tagr_lng).toBeCloseTo(-81.61944, 5);
		expect(meta._geo_tagr_place).toBe('Rock');
	});

	test('clicking the map sets the point and fills the names', async ({
		admin,
		editor,
		page,
		requestUtils,
	}) => {
		await stubOpenStreetMap(page, {
			name: 'Clicked Place',
			category: 'amenity',
			display_name: 'Clicked Place, Somewhere',
		});
		await admin.createNewPost({ title: 'Clicked post' });
		await editor.openDocumentSettingsSidebar();
		await openGeoTagrPanel(page);

		const dialog = await openPicker(page);
		// Off-centre: the world view is centred on 0,0, which means "no location".
		await dialog
			.getByRole('region', { name: 'Location map' })
			.click({ position: { x: 150, y: 120 } });
		const latitude = dialog.getByRole('textbox', { name: 'Latitude' });
		await expect(latitude).not.toHaveValue('');
		await expect(
			dialog.getByRole('textbox', { name: 'Place name' })
		).toHaveValue('Clicked Place');
		const lat = parseFloat(await latitude.inputValue());
		const lng = parseFloat(
			await dialog
				.getByRole('textbox', { name: 'Longitude' })
				.inputValue()
		);
		// Rounded to five decimals.
		expect(Math.round(lat * 1e5) / 1e5).toBe(lat);

		await dialog.getByRole('button', { name: 'Use this location' }).click();
		await editor.saveDraft();
		const postId = await page.evaluate(() =>
			window.wp.data.select('core/editor').getCurrentPostId()
		);
		const meta = await savedMeta(requestUtils, postId);
		expect(meta._geo_tagr_lat).toBeCloseTo(lat, 5);
		expect(meta._geo_tagr_lng).toBeCloseTo(lng, 5);
		expect(meta._geo_tagr_address).toBe('Clicked Place, Somewhere');
	});

	test('cancelling the picker leaves the post unchanged', async ({
		admin,
		editor,
		page,
		requestUtils,
	}) => {
		await stubOpenStreetMap(page);
		const post = await requestUtils.createPost({
			title: 'Keep me',
			status: 'draft',
			meta: {
				_geo_tagr_lat: 10.5,
				_geo_tagr_lng: 20.5,
				_geo_tagr_place: 'Somewhere',
			},
		});
		await admin.editPost(post.id);
		await editor.openDocumentSettingsSidebar();
		await openGeoTagrPanel(page);

		const dialog = await openPicker(page);
		await expect(
			dialog.getByRole('textbox', { name: 'Latitude' })
		).toHaveValue('10.5');
		await dialog.getByRole('textbox', { name: 'Latitude' }).fill('11');
		await dialog.getByRole('button', { name: 'Cancel' }).click();
		await expect(dialog).toBeHidden();

		expect(
			await page.evaluate(() =>
				window.wp.data.select('core/editor').isEditedPostDirty()
			)
		).toBe(false);
		const meta = await savedMeta(requestUtils, post.id);
		expect(meta._geo_tagr_lat).toBeCloseTo(10.5, 4);
	});

	test('Remove location deletes the location on save', async ({
		admin,
		editor,
		page,
		requestUtils,
	}) => {
		await stubOpenStreetMap(page);
		const post = await requestUtils.createPost({
			title: 'Clear me',
			status: 'draft',
			meta: {
				_geo_tagr_lat: 10.5,
				_geo_tagr_lng: 20.5,
				_geo_tagr_place: 'Somewhere',
				_geo_tagr_address: '1 Main St',
			},
		});
		await admin.editPost(post.id);
		await editor.openDocumentSettingsSidebar();
		await openGeoTagrPanel(page);

		const sidebar = page.getByRole('region', { name: 'Editor settings' });
		await sidebar.getByRole('button', { name: 'Remove location' }).click();
		await expect(sidebar.getByText('No location set.')).toBeVisible();
		await editor.saveDraft();

		const meta = await savedMeta(requestUtils, post.id);
		// Core returns 0 and '' for unset registered meta.
		expect(meta._geo_tagr_lat).toBe(0);
		expect(meta._geo_tagr_lng).toBe(0);
		expect(meta._geo_tagr_place).toBe('');
		expect(meta._geo_tagr_address).toBe('');
	});

	test('the picker works from the keyboard and Escape returns focus', async ({
		admin,
		editor,
		page,
	}) => {
		await stubOpenStreetMap(page);
		await page.route('**/nominatim.openstreetmap.org/search**', (route) =>
			route.fulfill({
				json: [
					{
						lat: '1.5',
						lon: '2.5',
						name: 'Keyboard Cafe',
						display_name: 'Keyboard Cafe, Tab St',
					},
				],
			})
		);
		await admin.createNewPost({ title: 'Keyboard post' });
		await editor.openDocumentSettingsSidebar();
		await openGeoTagrPanel(page);

		const sidebar = page.getByRole('region', { name: 'Editor settings' });
		const opener = sidebar.getByRole('button', { name: 'Set location' });
		await opener.focus();
		await page.keyboard.press('Enter');
		const dialog = page.getByRole('dialog', { name: 'Set location' });
		const search = dialog.getByRole('textbox', {
			name: 'Search for a place or address',
		});
		await expect(search).toBeFocused();

		await page.keyboard.type('keyboard cafe');
		await page.keyboard.press('Enter');
		const result = dialog.getByRole('button', { name: /^Keyboard Cafe/ });
		await expect(result).toBeVisible();
		await page.keyboard.press('Tab');
		await page.keyboard.press('Tab');
		await expect(result).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(
			dialog.getByRole('textbox', { name: 'Latitude' })
		).toHaveValue('1.5');

		const apply = dialog.getByRole('button', { name: 'Use this location' });
		await apply.focus();
		await page.keyboard.press('Enter');
		await expect(dialog).toBeHidden();
		await expect(
			sidebar.getByRole('button', { name: 'Change location' })
		).toBeFocused();

		await page.keyboard.press('Enter');
		await expect(dialog).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(dialog).toBeHidden();
		await expect(
			sidebar.getByRole('button', { name: 'Change location' })
		).toBeFocused();
	});

	test('Google without a browser Maps key draws no map at all', async ({
		admin,
		editor,
		page,
	}) => {
		const mapRequests = [];
		page.on('request', (request) => {
			if (
				/tile\.openstreetmap\.org|maps\.googleapis\.com/.test(
					request.url()
				)
			) {
				mapRequests.push(request.url());
			}
		});

		await setProvider(admin, page, 'google', 'server-key-for-test');
		try {
			await admin.createNewPost({ title: 'Google, no map key' });
			await editor.openDocumentSettingsSidebar();
			await openGeoTagrPanel(page);

			const dialog = await openPicker(page);
			await expect(
				dialog.getByText(
					'Map unavailable: no Google Maps browser key is saved.'
				)
			).toBeVisible();
			await expect(
				dialog.getByRole('region', { name: 'Location map' })
			).toHaveCount(0);
			expect(mapRequests).toEqual([]);
		} finally {
			await setProvider(admin, page, 'nominatim', '');
		}
	});

	test('Location Name block renders nothing when the post has no place', async ({
		admin,
		editor,
		page,
	}) => {
		await admin.createNewPost({ title: 'Untagged post' });
		await editor.insertBlock({ name: 'geotagr/location-name' });
		await expect(
			editor.canvas.locator('[data-type="geotagr/location-name"]')
		).toHaveText('No location set');

		const postId = await editor.publishPost();

		await page.goto(`/?p=${postId}`);
		await expect(
			page.locator('.wp-block-geotagr-location-name')
		).toHaveCount(0);
	});

	test('panel is absent on post types GeoTagr is not enabled for', async ({
		admin,
		editor,
		page,
	}) => {
		await admin.createNewPost({ postType: 'page', title: 'A page' });
		await editor.openDocumentSettingsSidebar();

		const sidebar = page.getByRole('region', { name: 'Editor settings' });
		await expect(
			sidebar.getByRole('button', { name: 'GeoTagr' })
		).toHaveCount(0);
		await expect(page.locator('script[src*="build/panel.js"]')).toHaveCount(
			0
		);
	});

	test('classic metabox does not render inside the block editor', async ({
		admin,
		page,
	}) => {
		await admin.createNewPost({ title: 'No duplicate UI' });
		await expect(page.locator('#geo-tagr')).toHaveCount(0);
		await expect(
			page.locator('script[src*="build/classic.js"]')
		).toHaveCount(0);
	});
});
