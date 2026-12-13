<?php
/**
 * Integration test for uninstall.php.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

use GeoTagr\LocationTaxonomy;
use GeoTagr\Meta;

/**
 * Running uninstall.php removes every trace of GeoTagr data.
 */
class Test_Uninstall_Integration extends WP_UnitTestCase {

	/**
	 * Post meta, location terms, term meta, options and GeoTagr's transients are all removed.
	 */
	public function test_uninstall_removes_meta_terms_and_options(): void {
		$post_id = self::factory()->post->create();
		update_post_meta( $post_id, '_geo_tagr_lat', 41.4993 );
		update_post_meta( $post_id, '_geo_tagr_lng', -81.6944 );
		update_post_meta( $post_id, '_geo_tagr_place', 'Cleveland' );
		update_post_meta( $post_id, '_geo_tagr_address', 'Cleveland, OH' );
		Meta::fire_saved_action( $post_id );

		update_option( 'geotagr_settings', array( 'taxonomy_public' => true ) );
		update_option( 'external_updates-geotagr', array( 'x' => 1 ) );
		update_option( 'geotagr_mapbox_removed_notice', 1 );
		set_transient( 'geotagr_geo_abc123', array( 'name' => 'Cached' ), DAY_IN_SECONDS );
		set_transient( 'geotagr_rate_1', array( 'count' => 1 ), MINUTE_IN_SECONDS );
		set_transient( 'other_plugin_geo', 'keep', DAY_IN_SECONDS );

		$term = LocationTaxonomy::get_term_for_post( $post_id );
		$this->assertInstanceOf( WP_Term::class, $term, 'Fixture: a location term should exist before uninstall.' );
		$term_id = $term->term_id;

		if ( ! defined( 'WP_UNINSTALL_PLUGIN' ) ) {
			define( 'WP_UNINSTALL_PLUGIN', true );
		}
		require_once dirname( __DIR__, 2 ) . '/uninstall.php';

		$this->assertSame( '', get_post_meta( $post_id, '_geo_tagr_lat', true ) );
		$this->assertSame( '', get_post_meta( $post_id, '_geo_tagr_place', true ) );
		$this->assertNull( get_term( $term_id, LocationTaxonomy::TAXONOMY ) );
		$this->assertSame( '', get_term_meta( $term_id, '_geo_tagr_lat', true ) );
		$this->assertFalse( get_option( 'geotagr_settings' ) );
		$this->assertFalse( get_option( 'external_updates-geotagr' ) );
		$this->assertFalse( get_option( 'geotagr_mapbox_removed_notice' ) );
		// The prefix delete bypasses the options cache, as the real uninstall
		// request ends right after; read the table, not the cache.
		wp_cache_flush();
		$this->assertFalse( get_option( '_transient_geotagr_geo_abc123' ) );
		$this->assertFalse( get_option( '_transient_timeout_geotagr_geo_abc123' ) );
		$this->assertFalse( get_option( '_transient_geotagr_rate_1' ) );
		$this->assertSame( 'keep', get_transient( 'other_plugin_geo' ) );
	}
}
