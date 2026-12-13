<?php
/**
 * Unit tests for GeoTagr\Settings — option reading and sanitization.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

use GeoTagr\Settings;
use GeoTagr\SettingsPage;

/**
 * Tests for Settings::get() and Settings::sanitize().
 */
class Test_Settings extends WP_UnitTestCase {

	/**
	 * Removes the option between tests.
	 */
	public function tear_down(): void {
		delete_option( 'geotagr_settings' );
		parent::tear_down();
	}

	/**
	 * Built-in defaults are returned when no option is stored.
	 */
	public function test_get_returns_default_when_option_missing(): void {
		$this->assertSame( array( 'post' ), Settings::get( 'allowed_post_types' ) );
		$this->assertFalse( Settings::get( 'taxonomy_public' ) );
	}

	/**
	 * Caller-supplied fallback is returned for unknown keys.
	 */
	public function test_get_returns_fallback_for_unknown_key(): void {
		$this->assertSame( 'my-fallback', Settings::get( 'nonexistent_key', 'my-fallback' ) );
	}

	/**
	 * Saved value is returned when the option has been stored.
	 */
	public function test_get_returns_saved_value(): void {
		update_option(
			'geotagr_settings',
			array(
				'allowed_post_types' => array( 'post', 'page' ),
				'taxonomy_public'    => true,
			)
		);

		$this->assertSame( array( 'post', 'page' ), Settings::get( 'allowed_post_types' ) );
		$this->assertTrue( Settings::get( 'taxonomy_public' ) );
	}

	/**
	 * Invalid post type names are stripped by sanitize().
	 */
	public function test_sanitize_filters_out_invalid_post_types(): void {
		$settings = new Settings();

		$result = $settings->sanitize( array( 'allowed_post_types' => array( 'post', 'fake_type_xyz' ) ) );

		$this->assertContains( 'post', $result['allowed_post_types'] );
		$this->assertNotContains( 'fake_type_xyz', $result['allowed_post_types'] );
	}

	/**
	 * Truthy value is cast to true for taxonomy_public by sanitize().
	 */
	public function test_sanitize_casts_taxonomy_public_to_bool(): void {
		$settings = new Settings();

		$result = $settings->sanitize(
			array(
				'allowed_post_types' => array( 'post' ),
				'taxonomy_public'    => '1',
			)
		);

		$this->assertTrue( $result['taxonomy_public'] );
	}

	/**
	 * Absent taxonomy_public key (unchecked checkbox) is sanitized to false.
	 */
	public function test_sanitize_defaults_taxonomy_public_false_when_absent(): void {
		$settings = new Settings();

		$result = $settings->sanitize( array( 'allowed_post_types' => array( 'post' ) ) );

		$this->assertFalse( $result['taxonomy_public'] );
	}

	/**
	 * Unknown provider value falls back to nominatim.
	 */
	public function test_sanitize_rejects_unknown_provider(): void {
		$settings = new Settings();

		$result = $settings->sanitize(
			array(
				'allowed_post_types' => array( 'post' ),
				'geocoding_provider' => 'fakeprovider',
			)
		);

		$this->assertSame( 'nominatim', $result['geocoding_provider'] );
	}

	/**
	 * Known provider values pass through sanitize unchanged.
	 */
	public function test_sanitize_preserves_valid_provider(): void {
		$settings = new Settings();

		foreach ( array( 'nominatim', 'google' ) as $provider ) {
			$result = $settings->sanitize(
				array(
					'allowed_post_types' => array( 'post' ),
					'geocoding_provider' => $provider,
				)
			);
			$this->assertSame( $provider, $result['geocoding_provider'], "Failed for provider: {$provider}" );
		}
	}

	/**
	 * HTML tags are stripped from the API key value.
	 */
	public function test_sanitize_strips_api_key_html(): void {
		$settings = new Settings();

		$result = $settings->sanitize(
			array(
				'allowed_post_types' => array( 'post' ),
				'geocoding_api_key'  => '<b>mykey</b>123',
			)
		);

		// sanitize_text_field strips tags but keeps inner text for non-script elements.
		$this->assertSame( 'mykey123', $result['geocoding_api_key'] );
	}

	/**
	 * The Google map settings default to empty strings.
	 */
	public function test_google_map_settings_default_empty(): void {
		delete_option( 'geotagr_settings' );
		$this->assertSame( '', Settings::get( 'google_maps_key' ) );
		$this->assertSame( '', Settings::get( 'google_map_id' ) );
	}

	/**
	 * The Maps key is stripped of tags; the Map ID keeps only ID characters.
	 */
	public function test_sanitize_google_map_settings(): void {
		$result = ( new Settings() )->sanitize(
			array(
				'google_maps_key' => '<b>AIza</b>Key ',
				'google_map_id'   => 'abc_12-3"><script>',
			)
		);

		$this->assertSame( 'AIzaKey', $result['google_maps_key'] );
		$this->assertSame( 'abc_12-3', $result['google_map_id'] );
	}

	/**
	 * The Maps key and Map ID fields render with their saved values.
	 */
	public function test_google_map_fields_render_saved_values(): void {
		update_option(
			'geotagr_settings',
			array(
				'google_maps_key' => 'AIza-browser',
				'google_map_id'   => 'map123',
			)
		);
		$page = new SettingsPage();

		ob_start();
		$page->render_maps_key_field();
		$page->render_map_id_field();
		$html = (string) ob_get_clean();

		$this->assertStringContainsString( 'name="geotagr_settings[google_maps_key]" value="AIza-browser"', $html );
		$this->assertStringContainsString( 'name="geotagr_settings[google_map_id]" value="map123"', $html );
		$this->assertStringContainsString( 'Maps JavaScript API', $html );
	}

	/**
	 * The API key renders as a masked field with autocomplete off and a reveal toggle.
	 */
	public function test_api_key_field_is_masked_with_toggle(): void {
		update_option( 'geotagr_settings', array( 'geocoding_api_key' => 'pk.secret' ) );

		ob_start();
		( new SettingsPage() )->render_api_key_field();
		$html = (string) ob_get_clean();

		$this->assertStringContainsString( 'type="password"', $html );
		$this->assertStringContainsString( 'autocomplete="off"', $html );
		$this->assertStringContainsString( 'value="pk.secret"', $html );
		$this->assertStringContainsString( 'geotagr-api-key-toggle', $html );
		$this->assertStringContainsString( 'aria-controls="geotagr-api-key"', $html );
	}

	/**
	 * Default provider is nominatim when no option is saved.
	 */
	public function test_get_returns_default_provider(): void {
		$this->assertSame( 'nominatim', Settings::get( 'geocoding_provider' ) );
	}

	/**
	 * REST visibility defaults to private when no option is saved.
	 */
	public function test_get_returns_default_rest_visibility(): void {
		$this->assertSame( 'private', Settings::get( 'rest_location_visibility' ) );
	}

	/**
	 * Unknown or missing visibility values sanitize to private.
	 */
	public function test_sanitize_rejects_unknown_rest_visibility(): void {
		$settings = new Settings();

		$junk = $settings->sanitize(
			array(
				'allowed_post_types'       => array( 'post' ),
				'rest_location_visibility' => 'public',
			)
		);
		$this->assertSame( 'private', $junk['rest_location_visibility'] );

		$missing = $settings->sanitize( array( 'allowed_post_types' => array( 'post' ) ) );
		$this->assertSame( 'private', $missing['rest_location_visibility'] );
	}

	/**
	 * Each valid visibility mode round-trips through sanitize().
	 */
	public function test_sanitize_preserves_valid_rest_visibility(): void {
		$settings = new Settings();

		foreach ( Settings::VISIBILITY_MODES as $mode ) {
			$result = $settings->sanitize(
				array(
					'allowed_post_types'       => array( 'post' ),
					'rest_location_visibility' => $mode,
				)
			);
			$this->assertSame( $mode, $result['rest_location_visibility'], "Failed for mode: {$mode}" );
		}
	}

	/**
	 * Google without a key, junk, and the removed Mapbox provider all
	 * resolve to nominatim.
	 */
	public function test_effective_provider_falls_back_to_nominatim(): void {
		$this->assertFalse( Settings::has_api_key() );
		$this->assertSame( 'nominatim', Settings::effective_provider() );

		$cases = array(
			array( 'google', '', 'nominatim' ),
			array( 'google', 'k', 'google' ),
			array( 'mapbox', 'pk', 'nominatim' ),
			array( 'mapbox', '', 'nominatim' ),
			array( 'nominatim', 'k', 'nominatim' ),
			array( 'bogus', 'k', 'nominatim' ),
		);

		foreach ( $cases as list( $provider, $key, $expected ) ) {
			update_option(
				'geotagr_settings',
				array(
					'geocoding_provider' => $provider,
					'geocoding_api_key'  => $key,
				)
			);
			$this->assertSame( '' !== $key, Settings::has_api_key() );
			$this->assertSame( $expected, Settings::effective_provider(), "{$provider} / '{$key}'" );
		}
	}

	/**
	 * Sanitize turns the removed mapbox value into nominatim.
	 */
	public function test_sanitize_rejects_removed_mapbox_provider(): void {
		$result = ( new Settings() )->sanitize(
			array(
				'allowed_post_types' => array( 'post' ),
				'geocoding_provider' => 'mapbox',
			)
		);

		$this->assertSame( 'nominatim', $result['geocoding_provider'] );
	}

	/**
	 * A saved Mapbox setting is switched to Nominatim, its token cleared,
	 * and the notice shown once to administrators.
	 */
	public function test_migrate_removed_mapbox_switches_to_nominatim_and_notices_once(): void {
		update_option(
			'geotagr_settings',
			array(
				'allowed_post_types' => array( 'post' ),
				'taxonomy_public'    => true,
				'geocoding_provider' => 'mapbox',
				'geocoding_api_key'  => 'pk.token',
			)
		);

		Settings::migrate_removed_mapbox();

		$option = get_option( 'geotagr_settings' );
		$this->assertSame( 'nominatim', $option['geocoding_provider'] );
		$this->assertSame( '', $option['geocoding_api_key'] );
		$this->assertTrue( $option['taxonomy_public'] );
		$this->assertSame( '1', (string) get_option( Settings::MAPBOX_NOTICE_FLAG ) );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		ob_start();
		Settings::mapbox_removed_notice();
		$this->assertStringContainsString( 'no longer supports Mapbox', (string) ob_get_clean() );
		$this->assertFalse( get_option( Settings::MAPBOX_NOTICE_FLAG ) );

		ob_start();
		Settings::mapbox_removed_notice();
		$this->assertSame( '', ob_get_clean() );
	}

	/**
	 * Sites on another provider are left alone.
	 */
	public function test_migrate_removed_mapbox_leaves_other_providers(): void {
		$saved = array(
			'geocoding_provider' => 'google',
			'geocoding_api_key'  => 'k',
		);
		update_option( 'geotagr_settings', $saved );

		Settings::migrate_removed_mapbox();

		$this->assertSame( $saved, get_option( 'geotagr_settings' ) );
		$this->assertFalse( get_option( Settings::MAPBOX_NOTICE_FLAG ) );
	}
}
