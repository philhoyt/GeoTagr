<?php
/**
 * Integration tests for the admin wiring: script registration, the inline
 * geocoding data, the settings page markup and the meta registration.
 *
 * Every test goes through the hooks GeoTagger binds rather than calling a
 * class directly, so they pin behaviour, not the class layout.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

require_once ABSPATH . 'wp-admin/includes/admin.php';

/**
 * What the editor screens, the settings page and the meta registration emit.
 */
class Test_Admin_Wiring_Integration extends WP_UnitTestCase {

	/**
	 * Fresh script and style registries for each test.
	 */
	public function set_up(): void {
		parent::set_up();
		$GLOBALS['wp_scripts'] = null;
		$GLOBALS['wp_styles']  = null;
	}

	/**
	 * Remove the option, the screen and filters a test added.
	 */
	public function tear_down(): void {
		delete_option( 'geotagr_settings' );
		remove_all_filters( 'use_block_editor_for_post_type' );
		unset( $GLOBALS['post'], $GLOBALS['current_screen'] );
		$GLOBALS['wp_scripts'] = null;
		$GLOBALS['wp_styles']  = null;
		parent::tear_down();
	}

	/**
	 * Decode the window.geoTagrData object printed before a script.
	 *
	 * @param string $handle Script handle.
	 * @return array<string, mixed>
	 */
	private function inline_data( string $handle ): array {
		$before = wp_scripts()->get_data( $handle, 'before' );
		$this->assertIsArray( $before, "No inline data before {$handle}." );
		$this->assertCount( 1, $before );
		$this->assertMatchesRegularExpression( '/^window\.geoTagrData = \{.*\};$/', $before[0] );

		return json_decode( substr( $before[0], strlen( 'window.geoTagrData = ' ), -1 ), true );
	}

	/**
	 * Load the classic edit screen for a post.
	 */
	private function load_classic_screen(): void {
		$GLOBALS['post'] = get_post( self::factory()->post->create() );
		add_filter( 'use_block_editor_for_post_type', '__return_false' );
		set_current_screen( 'post' );
		do_action( 'admin_enqueue_scripts', 'post.php' );
	}

	/**
	 * Load the block editor for a post.
	 */
	private function load_block_editor(): void {
		set_current_screen( 'post' );
		get_current_screen()->is_block_editor( true );
		do_action( 'enqueue_block_editor_assets' );
	}

	/**
	 * Render the settings page as an administrator.
	 *
	 * @return string Page HTML.
	 */
	private function render_settings_page(): string {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		do_action( 'admin_menu' );

		ob_start();
		do_settings_sections( 'geotagr-settings' );
		return (string) ob_get_clean();
	}

	/**
	 * The classic screen gets its script, translations and the inline data.
	 */
	public function test_classic_screen_enqueues_script_with_inline_data(): void {
		$this->load_classic_screen();

		$this->assertTrue( wp_script_is( 'geo-tagr-classic', 'enqueued' ) );
		$this->assertSame( 'geotagr', wp_scripts()->registered['geo-tagr-classic']->textdomain );
		$this->assertStringEndsWith( 'build/classic.js', wp_scripts()->registered['geo-tagr-classic']->src );

		$data = $this->inline_data( 'geo-tagr-classic' );
		$this->assertSame( array( 'version', 'geocodingProvider', 'geocodingHasKey', 'proxyUrl', 'linkResolverUrl', 'nonce' ), array_keys( $data ) );
		$this->assertSame( GEOTAGR_VERSION, $data['version'] );
		$this->assertSame( 'nominatim', $data['geocodingProvider'] );
		$this->assertFalse( $data['geocodingHasKey'] );
		$this->assertSame( rest_url( 'geotagr/v1/geocode' ), $data['proxyUrl'] );
		$this->assertSame( rest_url( 'geotagr/v1/resolve-link' ), $data['linkResolverUrl'] );
		$this->assertNotSame( '', $data['nonce'] );
	}

	/**
	 * The classic script is skipped where the block editor runs instead.
	 */
	public function test_classic_script_skipped_in_block_editor(): void {
		$GLOBALS['post'] = get_post( self::factory()->post->create() );
		set_current_screen( 'post' );
		do_action( 'admin_enqueue_scripts', 'post.php' );

		$this->assertFalse( wp_script_is( 'geo-tagr-classic', 'registered' ) );
	}

	/**
	 * No API key reaches the browser, only whether one is saved.
	 */
	public function test_inline_data_never_passes_an_api_key(): void {
		update_option(
			'geotagr_settings',
			array(
				'geocoding_provider' => 'google',
				'geocoding_api_key'  => 'g-secret',
			)
		);
		$this->load_block_editor();

		$data = $this->inline_data( 'geo-tagr-panel' );
		$this->assertSame( 'google', $data['geocodingProvider'] );
		$this->assertArrayNotHasKey( 'geocodingApiKey', $data );
		$this->assertTrue( $data['geocodingHasKey'] );

		$GLOBALS['wp_scripts'] = null;
		$this->load_classic_screen();

		$data = $this->inline_data( 'geo-tagr-classic' );
		$this->assertArrayNotHasKey( 'geocodingApiKey', $data );
		$this->assertTrue( $data['geocodingHasKey'] );
	}

	/**
	 * With Google in use, the browser Maps key, Map ID and (for admins) the
	 * settings link reach the editor; the geocoding key still does not.
	 */
	public function test_inline_data_passes_google_map_settings_for_google(): void {
		update_option(
			'geotagr_settings',
			array(
				'geocoding_provider' => 'google',
				'geocoding_api_key'  => 'g-secret',
				'google_maps_key'    => 'AIza-browser',
				'google_map_id'      => 'map123',
			)
		);
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		$this->load_block_editor();

		$data = $this->inline_data( 'geo-tagr-panel' );
		$this->assertSame( 'AIza-browser', $data['googleMapsKey'] );
		$this->assertSame( 'map123', $data['googleMapId'] );
		$this->assertStringContainsString( 'options-general.php?page=geotagr-settings', $data['settingsUrl'] );
		$this->assertStringNotContainsString( 'g-secret', wp_json_encode( $data ) );
	}

	/**
	 * A Nominatim site, or Google without a geocoding key, gets no Google map data.
	 */
	public function test_inline_data_omits_google_map_settings_without_google(): void {
		update_option(
			'geotagr_settings',
			array(
				'geocoding_provider' => 'google',
				'geocoding_api_key'  => '',
				'google_maps_key'    => 'AIza-browser',
			)
		);
		$this->load_block_editor();

		$data = $this->inline_data( 'geo-tagr-panel' );
		$this->assertArrayNotHasKey( 'googleMapsKey', $data );
		$this->assertArrayNotHasKey( 'settingsUrl', $data );
	}

	/**
	 * The block editor gets the panel script, its stylesheet and the inline data.
	 */
	public function test_block_editor_enqueues_panel_script_and_style(): void {
		$this->load_block_editor();

		$this->assertTrue( wp_script_is( 'geo-tagr-panel', 'enqueued' ) );
		$this->assertTrue( wp_style_is( 'geo-tagr-panel', 'enqueued' ) );
		$this->assertSame( 'geotagr', wp_scripts()->registered['geo-tagr-panel']->textdomain );
		$this->assertSame( 'nominatim', $this->inline_data( 'geo-tagr-panel' )['geocodingProvider'] );
	}

	/**
	 * The panel is not loaded for post types GeoTagr is not enabled on.
	 */
	public function test_block_editor_skips_disallowed_post_type(): void {
		set_current_screen( 'page' );
		get_current_screen()->is_block_editor( true );
		do_action( 'enqueue_block_editor_assets' );

		$this->assertFalse( wp_script_is( 'geo-tagr-panel', 'registered' ) );
	}

	/**
	 * The settings script and style load on the settings page only.
	 */
	public function test_settings_assets_load_on_settings_page_only(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		do_action( 'admin_menu' );

		set_current_screen( 'dashboard' );
		do_action( 'admin_enqueue_scripts', 'index.php' );
		$this->assertFalse( wp_script_is( 'geo-tagr-settings', 'registered' ) );

		// Outside a full admin load the Settings menu has no slug, so ask core
		// for the suffix add_options_page() produced here.
		$hook_suffix = get_plugin_page_hookname( 'geotagr-settings', 'options-general.php' );
		set_current_screen( $hook_suffix );
		do_action( 'admin_enqueue_scripts', $hook_suffix );
		$this->assertTrue( wp_script_is( 'geo-tagr-settings', 'enqueued' ) );
		$this->assertTrue( wp_style_is( 'geo-tagr-settings', 'enqueued' ) );
		$this->assertSame( 'geotagr', wp_scripts()->registered['geo-tagr-settings']->textdomain );
	}

	/**
	 * The settings page renders every field with the saved values selected.
	 */
	public function test_settings_page_renders_fields_with_saved_values(): void {
		update_option(
			'geotagr_settings',
			array(
				'allowed_post_types'       => array( 'page' ),
				'taxonomy_public'          => true,
				'rest_location_visibility' => 'rounded',
				'geocoding_provider'       => 'google',
				'geocoding_api_key'        => 'g-token',
			)
		);

		$html = $this->render_settings_page();

		$this->assertMatchesRegularExpression( '/value="page" checked=\'checked\'/', $html );
		$this->assertDoesNotMatchRegularExpression( '/value="post" checked/', $html );
		$this->assertStringContainsString( 'name="geotagr_settings[taxonomy_public]" value="1" checked=\'checked\'', $html );
		$this->assertStringContainsString( '<option value="private">', $html );
		$this->assertStringContainsString( '<option value="exact">', $html );
		$this->assertStringContainsString( '<option value="rounded" selected=\'selected\'>', $html );
		$this->assertStringContainsString( '<option value="nominatim">', $html );
		$this->assertStringContainsString( '<option value="google" selected=\'selected\'>', $html );
		$this->assertStringNotContainsString( 'value="mapbox"', $html );
		$this->assertStringContainsString( 'value="g-token"', $html );
	}

	/**
	 * The key instructions and Map ID help keep their external links, announced as opening a new tab.
	 */
	public function test_settings_page_key_instructions_keep_external_links(): void {
		$html = $this->render_settings_page();

		$urls = array(
			'https://console.cloud.google.com/',
			'https://console.cloud.google.com/apis/credentials',
			'https://developers.google.com/maps/documentation/javascript/map-ids/get-map-id',
		);
		foreach ( $urls as $url ) {
			$this->assertStringContainsString( '<a href="' . $url . '" rel="noopener" target="_blank">', $html );
		}
		$this->assertSame( 3, substr_count( $html, '<span class="screen-reader-text"> (opens in a new tab)</span>' ) );
		$this->assertStringContainsString( 'id="geotagr-key-instructions-google"', $html );
		$this->assertStringNotContainsString( 'geotagr-key-instructions-mapbox', $html );
	}

	/**
	 * The Location Name block registers its editor script from block.json, translated from the plugin's folder.
	 */
	public function test_location_name_block_registers_editor_script(): void {
		unregister_block_type( 'geotagr/location-name' );
		( new \GeoTagr\LocationNameBlock() )->register();

		$handle = 'geotagr-location-name-editor-script';
		$this->assertTrue( wp_script_is( $handle, 'registered' ) );
		$this->assertStringEndsWith( 'build/blocks/location-name/index.js', wp_scripts()->registered[ $handle ]->src );
		$this->assertSame( 'geotagr', wp_scripts()->registered[ $handle ]->textdomain );
		$this->assertStringEndsWith( 'languages', wp_scripts()->registered[ $handle ]->translations_path );

		$block = WP_Block_Type_Registry::get_instance()->get_registered( 'geotagr/location-name' );
		$this->assertNotNull( $block );
		$this->assertContains( $handle, $block->editor_script_handles );
	}

	/**
	 * The four meta keys register with their types, bounds and sanitizers.
	 */
	public function test_meta_keys_register_with_bounds_and_sanitizers(): void {
		$keys = get_registered_meta_keys( 'post', 'post' );

		$this->assertSame( 'number', $keys['_geo_tagr_lat']['type'] );
		$this->assertSame( -90, $keys['_geo_tagr_lat']['show_in_rest']['schema']['minimum'] );
		$this->assertSame( 90, $keys['_geo_tagr_lat']['show_in_rest']['schema']['maximum'] );
		$this->assertSame( -180, $keys['_geo_tagr_lng']['show_in_rest']['schema']['minimum'] );
		$this->assertSame( 180, $keys['_geo_tagr_lng']['show_in_rest']['schema']['maximum'] );
		$this->assertSame( 'string', $keys['_geo_tagr_place']['type'] );
		$this->assertTrue( $keys['_geo_tagr_place']['show_in_rest'] );
		$this->assertTrue( $keys['_geo_tagr_address']['show_in_rest'] );

		$this->assertSame( 41.5, sanitize_meta( '_geo_tagr_lat', '41.5', 'post', 'post' ) );
		$this->assertSame( -81.25, sanitize_meta( '_geo_tagr_lng', '-81.25', 'post', 'post' ) );
		$this->assertSame( 'Cafe', sanitize_meta( '_geo_tagr_place', '<b>Cafe</b>', 'post', 'post' ) );
		$this->assertSame( '1 Main St', sanitize_meta( '_geo_tagr_address', "1 Main St\n", 'post', 'post' ) );
	}
}
