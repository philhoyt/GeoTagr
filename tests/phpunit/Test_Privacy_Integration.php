<?php
/**
 * Integration tests for the personal-data exporter and eraser.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

use GeoTagr\LocationTaxonomy;
use GeoTagr\Meta;
use GeoTagr\Privacy;

/**
 * Export and erasure of the location data stored on a user's posts.
 */
class Test_Privacy_Integration extends WP_UnitTestCase {

	private const KEYS = array( '_geo_tagr_lat', '_geo_tagr_lng', '_geo_tagr_place', '_geo_tagr_address' );

	/**
	 * Create a geotagged post by the given author.
	 *
	 * @param int    $author Author ID.
	 * @param float  $lat    Latitude.
	 * @param string $status Post status.
	 * @return int Post ID.
	 */
	private function tagged_post( int $author, float $lat = 41.4993, string $status = 'publish' ): int {
		$post_id = self::factory()->post->create(
			array(
				'post_author' => $author,
				'post_status' => $status,
				'post_title'  => 'Tagged ' . $lat,
			)
		);
		update_post_meta( $post_id, '_geo_tagr_lat', $lat );
		update_post_meta( $post_id, '_geo_tagr_lng', -81.6944 );
		update_post_meta( $post_id, '_geo_tagr_place', 'Home' );
		update_post_meta( $post_id, '_geo_tagr_address', '1 Main St' );
		Meta::fire_saved_action( $post_id );

		return $post_id;
	}

	/**
	 * Fetch the registered callback for an exporter or eraser.
	 *
	 * @param string $filter Core filter name.
	 * @return callable
	 */
	private function privacy_callback( string $filter ): callable {
		$registered = apply_filters( $filter, array() );
		$this->assertArrayHasKey( Privacy::ID, $registered );
		return $registered[ Privacy::ID ]['callback'];
	}

	/**
	 * Both are registered with core.
	 */
	public function test_exporter_and_eraser_are_registered(): void {
		$this->assertArrayHasKey( 'exporter_friendly_name', apply_filters( 'wp_privacy_personal_data_exporters', array() )[ Privacy::ID ] );
		$this->assertArrayHasKey( 'eraser_friendly_name', apply_filters( 'wp_privacy_personal_data_erasers', array() )[ Privacy::ID ] );
	}

	/**
	 * The exporter returns the user's posts' locations only, drafts included.
	 */
	public function test_export_covers_only_the_requesters_posts(): void {
		$user  = self::factory()->user->create( array( 'user_email' => 'author@example.test' ) );
		$other = self::factory()->user->create();
		$mine  = $this->tagged_post( $user );
		$draft = $this->tagged_post( $user, 40.0, 'draft' );
		$this->tagged_post( $other, 39.0 );
		self::factory()->post->create( array( 'post_author' => $user ) );

		$result = call_user_func( $this->privacy_callback( 'wp_privacy_personal_data_exporters' ), 'author@example.test', 1 );

		$this->assertTrue( $result['done'] );
		$this->assertSame(
			array( 'geotagr-location-' . $mine, 'geotagr-location-' . $draft ),
			wp_list_pluck( $result['data'], 'item_id' )
		);
		$values = wp_list_pluck( $result['data'][0]['data'], 'value', 'name' );
		$this->assertSame( '41.4993', $values['Latitude'] );
		$this->assertSame( '-81.6944', $values['Longitude'] );
		$this->assertSame( 'Home', $values['Place name'] );
		$this->assertSame( '1 Main St', $values['Address'] );
	}

	/**
	 * Unknown email addresses export nothing.
	 */
	public function test_export_unknown_email_is_empty(): void {
		$result = call_user_func( $this->privacy_callback( 'wp_privacy_personal_data_exporters' ), 'nobody@example.test', 1 );
		$this->assertSame(
			array(
				'data' => array(),
				'done' => true,
			),
			$result
		);
	}

	/**
	 * The exporter pages in batches of 100.
	 */
	public function test_export_is_paged(): void {
		$user = self::factory()->user->create( array( 'user_email' => 'many@example.test' ) );
		for ( $i = 0; $i < 101; $i++ ) {
			$post_id = self::factory()->post->create( array( 'post_author' => $user ) );
			update_post_meta( $post_id, '_geo_tagr_place', 'P' . $i );
		}
		$export = $this->privacy_callback( 'wp_privacy_personal_data_exporters' );

		$first = call_user_func( $export, 'many@example.test', 1 );
		$this->assertCount( 100, $first['data'] );
		$this->assertFalse( $first['done'] );

		$second = call_user_func( $export, 'many@example.test', 2 );
		$this->assertCount( 1, $second['data'] );
		$this->assertTrue( $second['done'] );
	}

	/**
	 * The eraser removes meta and terms for the requester only, keeping shared terms.
	 */
	public function test_erase_removes_meta_and_orphaned_terms(): void {
		$user   = self::factory()->user->create( array( 'user_email' => 'erase@example.test' ) );
		$other  = self::factory()->user->create();
		$solo   = $this->tagged_post( $user, 10.0 );
		$shared = $this->tagged_post( $user, 41.4993 );
		$theirs = $this->tagged_post( $other, 41.4993 );

		$solo_term   = LocationTaxonomy::get_term_for_post( $solo );
		$shared_term = LocationTaxonomy::get_term_for_post( $shared );
		$this->assertInstanceOf( WP_Term::class, $solo_term );

		$result = call_user_func( $this->privacy_callback( 'wp_privacy_personal_data_erasers' ), 'erase@example.test', 1 );

		$this->assertTrue( $result['items_removed'] );
		$this->assertFalse( $result['items_retained'] );
		$this->assertTrue( $result['done'] );

		foreach ( array( $solo, $shared ) as $post_id ) {
			foreach ( self::KEYS as $key ) {
				$this->assertSame( '', get_post_meta( $post_id, $key, true ), "{$key} left on post {$post_id}" );
			}
			$this->assertNull( LocationTaxonomy::get_term_for_post( $post_id ) );
		}

		$this->assertNull( get_term( $solo_term->term_id, LocationTaxonomy::TAXONOMY ), 'Orphaned term must be deleted.' );
		$this->assertInstanceOf( WP_Term::class, get_term( $shared_term->term_id, LocationTaxonomy::TAXONOMY ), 'Term still used by another author is kept.' );
		$this->assertSame( 'Home', get_post_meta( $theirs, '_geo_tagr_place', true ) );

		$again = call_user_func( $this->privacy_callback( 'wp_privacy_personal_data_erasers' ), 'erase@example.test', 1 );
		$this->assertFalse( $again['items_removed'] );
		$this->assertTrue( $again['done'] );
	}
}
