<?php
/**
 * Integration tests for the QuickPostr composer extension.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

use GeoTagr\QuickPostr;

require_once dirname( __DIR__ ) . '/stubs/quickpostr-functions.php';

/**
 * Registration, the save callback, and the config the chip receives.
 */
class Test_QuickPostr_Integration extends WP_UnitTestCase {

	/**
	 * Posts whose geo_tagr_meta_saved fired, with the meta reported.
	 *
	 * @var array<int, array<string, mixed>|null>
	 */
	private array $saved = array();

	/**
	 * Start every test with an empty registry and the meta keys registered.
	 */
	public function set_up(): void {
		parent::set_up();
		$GLOBALS['geotagr_test_quickpostr_extensions'] = array();
		( new \GeoTagr\Meta() )->register();
		add_action(
			'geo_tagr_meta_saved',
			function ( int $post_id, ?array $meta ): void {
				$this->saved[ $post_id ] = $meta;
			},
			10,
			2
		);
	}

	/**
	 * Clean up the option and filters.
	 */
	public function tear_down(): void {
		delete_option( 'geotagr_settings' );
		remove_all_filters( 'geo_tagr_quickpostr_extension' );
		remove_all_actions( 'geo_tagr_meta_saved' );
		wp_deregister_script( QuickPostr::SCRIPT_HANDLE );
		parent::tear_down();
	}

	/**
	 * A published post by an author, with that author logged in.
	 *
	 * @return WP_Post
	 */
	private function own_post(): WP_Post {
		$author_id = self::factory()->user->create( array( 'role' => 'author' ) );
		wp_set_current_user( $author_id );
		return get_post(
			self::factory()->post->create(
				array(
					'post_status' => 'publish',
					'post_author' => $author_id,
				)
			)
		);
	}

	/**
	 * The marker QuickPostr looks for is on by default and honours the filter.
	 */
	public function test_marker_reports_enabled_unless_filtered_off(): void {
		$this->assertTrue( geo_tagr_registers_quickpostr_extension() );

		add_filter( 'geo_tagr_quickpostr_extension', '__return_false' );

		$this->assertFalse( geo_tagr_registers_quickpostr_extension() );
	}

	/**
	 * The extension is registered under the contract QuickPostr documents.
	 */
	public function test_registers_the_geo_extension_with_quickpostr(): void {
		( new QuickPostr() )->register_extension();

		$this->assertArrayHasKey( 'geo', quickpostr_get_extensions() );
		$args = quickpostr_get_extensions()['geo'];
		$this->assertSame( QuickPostr::SCRIPT_HANDLE, $args['script'] );
		$this->assertSame( 'object', $args['schema']['type'] );
		$this->assertSame( array( 'lat', 'lng', 'place', 'address' ), array_keys( $args['schema']['properties'] ) );
		$this->assertIsCallable( $args['save_callback'] );
		$this->assertIsCallable( $args['config'] );
	}

	/**
	 * A QuickPostr that already registered geo (0.21.0) is left alone.
	 */
	public function test_does_not_register_over_an_existing_geo_extension(): void {
		$GLOBALS['geotagr_test_quickpostr_extensions']['geo'] = array( 'script' => 'quickpostr-composer-view' );

		( new QuickPostr() )->register_extension();

		$this->assertSame( 'quickpostr-composer-view', quickpostr_get_extensions()['geo']['script'] );
	}

	/**
	 * The filter turns the whole integration off.
	 */
	public function test_filter_disables_registration_and_the_script(): void {
		add_filter( 'geo_tagr_quickpostr_extension', '__return_false' );

		$quickpostr = new QuickPostr();
		$quickpostr->register_extension();
		$quickpostr->register_script();

		$this->assertSame( array(), quickpostr_get_extensions() );
		$this->assertFalse( wp_script_is( QuickPostr::SCRIPT_HANDLE, 'registered' ) );
	}

	/**
	 * The chip script is registered, not enqueued, and depends on QuickPostr's registry.
	 */
	public function test_registers_the_chip_script_with_the_registry_dependency(): void {
		if ( ! file_exists( GEOTAGR_PLUGIN_DIR . 'build/quickpostr.asset.php' ) ) {
			$this->markTestSkipped( 'Run npm run build first.' );
		}

		( new QuickPostr() )->register_script();

		$this->assertTrue( wp_script_is( QuickPostr::SCRIPT_HANDLE, 'registered' ) );
		$this->assertFalse( wp_script_is( QuickPostr::SCRIPT_HANDLE, 'enqueued' ) );
		$this->assertContains( 'quickpostr-extensions', wp_scripts()->registered[ QuickPostr::SCRIPT_HANDLE ]->deps );
		$this->assertContains( 'wp-element', wp_scripts()->registered[ QuickPostr::SCRIPT_HANDLE ]->deps );
	}

	/**
	 * The schema accepts a location and rejects an out-of-range coordinate.
	 */
	public function test_schema_bounds_coordinates(): void {
		$schema = QuickPostr::schema();

		$this->assertTrue(
			rest_validate_value_from_schema(
				array(
					'lat'   => 41.4993,
					'lng'   => -81.6944,
					'place' => 'Cleveland',
				),
				$schema,
				'geo'
			)
		);
		$this->assertWPError( rest_validate_value_from_schema( array( 'lat' => 95 ), $schema, 'geo' ) );
		$this->assertWPError( rest_validate_value_from_schema( array( 'lng' => -181 ), $schema, 'geo' ) );
		$this->assertWPError( rest_validate_value_from_schema( array( 'place' => array() ), $schema, 'geo' ) );
	}

	/**
	 * The save callback writes the four keys, sanitized, and announces the save.
	 */
	public function test_save_writes_meta_and_fires_the_saved_action(): void {
		$post = $this->own_post();

		$result = QuickPostr::save(
			array(
				'lat'     => 41.4993,
				'lng'     => -81.6944,
				'place'   => ' West Side Market <b>x</b> ',
				'address' => '1979 W 25th St, Cleveland, OH',
			),
			$post
		);

		$this->assertNull( $result );
		$this->assertEqualsWithDelta( 41.4993, (float) get_post_meta( $post->ID, '_geo_tagr_lat', true ), 0.0001 );
		$this->assertEqualsWithDelta( -81.6944, (float) get_post_meta( $post->ID, '_geo_tagr_lng', true ), 0.0001 );
		$this->assertSame( 'West Side Market x', get_post_meta( $post->ID, '_geo_tagr_place', true ) );
		$this->assertSame( '1979 W 25th St, Cleveland, OH', get_post_meta( $post->ID, '_geo_tagr_address', true ) );
		$this->assertArrayHasKey( $post->ID, $this->saved );
		$this->assertSame( 'West Side Market x', $this->saved[ $post->ID ]['place'] );
	}

	/**
	 * Keys the composer left out are not touched, so a name-only value never zeroes coordinates.
	 */
	public function test_save_leaves_absent_keys_alone(): void {
		$post = $this->own_post();
		update_post_meta( $post->ID, '_geo_tagr_lat', 41.4993 );
		update_post_meta( $post->ID, '_geo_tagr_lng', -81.6944 );

		QuickPostr::save( array( 'place' => 'My Back Garden' ), $post );

		$this->assertEqualsWithDelta( 41.4993, (float) get_post_meta( $post->ID, '_geo_tagr_lat', true ), 0.0001 );
		$this->assertSame( 'My Back Garden', get_post_meta( $post->ID, '_geo_tagr_place', true ) );
	}

	/**
	 * Nothing to write means nothing fired.
	 */
	public function test_save_ignores_an_empty_or_malformed_value(): void {
		$post = $this->own_post();

		$this->assertNull( QuickPostr::save( array(), $post ) );
		$this->assertNull( QuickPostr::save( 'Cleveland', $post ) );

		$this->assertSame( '', get_post_meta( $post->ID, '_geo_tagr_place', true ) );
		$this->assertSame( array(), $this->saved );
	}

	/**
	 * A user who cannot edit the post gets an error and writes nothing.
	 */
	public function test_save_refuses_a_user_who_cannot_edit_the_post(): void {
		$post = $this->own_post();
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );

		$result = QuickPostr::save( array( 'place' => 'Elsewhere' ), $post );

		$this->assertWPError( $result );
		$this->assertSame( 'geo_tagr_forbidden', $result->get_error_code() );
		$this->assertSame( '', get_post_meta( $post->ID, '_geo_tagr_place', true ) );
		$this->assertSame( array(), $this->saved );
	}

	/**
	 * A post type GeoTagr is not enabled on is left untouched.
	 */
	public function test_save_skips_a_post_type_geotagr_is_not_on(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'editor' ) ) );
		$page = get_post( self::factory()->post->create( array( 'post_type' => 'page' ) ) );

		$this->assertNull( QuickPostr::save( array( 'place' => 'Somewhere' ), $page ) );
		$this->assertSame( '', get_post_meta( $page->ID, '_geo_tagr_place', true ) );
		$this->assertSame( array(), $this->saved );
	}

	/**
	 * An out-of-range coordinate is dropped; the rest of the value is kept.
	 */
	public function test_save_drops_an_out_of_range_coordinate(): void {
		$post = $this->own_post();

		QuickPostr::save(
			array(
				'lat'   => 91,
				'lng'   => -81.6944,
				'place' => 'Nowhere',
			),
			$post
		);

		$this->assertSame( '', get_post_meta( $post->ID, '_geo_tagr_lat', true ) );
		$this->assertEqualsWithDelta( -81.6944, (float) get_post_meta( $post->ID, '_geo_tagr_lng', true ), 0.0001 );
		$this->assertSame( 'Nowhere', get_post_meta( $post->ID, '_geo_tagr_place', true ) );
	}

	/**
	 * The chip is told to use Google only when the proxy has a key to use.
	 */
	public function test_config_reports_google_only_with_a_saved_key(): void {
		$config = QuickPostr::config();
		$this->assertSame( 'nominatim', $config['provider'] );
		$this->assertStringContainsString( '/geotagr/v1/geocode', $config['proxyUrl'] );
		$this->assertNotSame( '', $config['nonce'] );

		update_option( 'geotagr_settings', array( 'geocoding_provider' => 'google' ) );
		$this->assertSame( 'nominatim', QuickPostr::config()['provider'] );

		update_option(
			'geotagr_settings',
			array(
				'geocoding_provider' => 'google',
				'geocoding_api_key'  => 'secret',
			)
		);
		$this->assertSame( 'google', QuickPostr::config()['provider'] );

		update_option(
			'geotagr_settings',
			array(
				'geocoding_provider' => 'mapbox',
				'geocoding_api_key'  => 'pk.secret',
			)
		);
		$this->assertSame( 'nominatim', QuickPostr::config()['provider'], 'Mapbox was removed; a saved mapbox value means Nominatim.' );
	}
}
