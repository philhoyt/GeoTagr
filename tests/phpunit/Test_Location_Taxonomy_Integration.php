<?php
/**
 * Integration tests for GeoTagr\LocationTaxonomy — requires WP bootstrap via wp-env.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

use GeoTagr\LocationTaxonomy;

/**
 * Integration tests for LocationTaxonomy::sync() and related helpers.
 */
class Test_Location_Taxonomy_Integration extends WP_UnitTestCase {

	private const LAT = 41.4993;
	private const LNG = -81.6944;

	/**
	 * Build a minimal meta array for a known location.
	 *
	 * @param float $lat Latitude.
	 * @param float $lng Longitude.
	 * @return array{lat: float, lng: float, place: string, address: string}
	 */
	private function make_meta( float $lat = self::LAT, float $lng = self::LNG ): array {
		return array(
			'lat'     => $lat,
			'lng'     => $lng,
			'place'   => 'Cleveland, OH',
			'address' => 'Cleveland, Cuyahoga County, Ohio, United States',
		);
	}

	/**
	 * Syncing creates the term, assigns it, and populates term meta.
	 */
	public function test_sync_creates_term_and_assigns_post(): void {
		$post_id  = self::factory()->post->create();
		$location = new LocationTaxonomy();

		$location->sync( $post_id, $this->make_meta() );

		$term = LocationTaxonomy::get_term_for_post( $post_id );

		$this->assertInstanceOf( \WP_Term::class, $term );
		$this->assertSame( LocationTaxonomy::slug_for( self::LAT, self::LNG ), $term->slug );
		$this->assertEqualsWithDelta( self::LAT, (float) get_term_meta( $term->term_id, '_geo_tagr_lat', true ), 0.0001 );
		$this->assertEqualsWithDelta( self::LNG, (float) get_term_meta( $term->term_id, '_geo_tagr_lng', true ), 0.0001 );
		$this->assertSame( 'Cleveland, OH', get_term_meta( $term->term_id, '_geo_tagr_place', true ) );
	}

	/**
	 * Two posts at the same location share one term — no duplicates.
	 */
	public function test_sync_reuses_existing_term_for_same_location(): void {
		$post_a   = self::factory()->post->create();
		$post_b   = self::factory()->post->create();
		$location = new LocationTaxonomy();

		$location->sync( $post_a, $this->make_meta() );
		$location->sync( $post_b, $this->make_meta() );

		$term_a = LocationTaxonomy::get_term_for_post( $post_a );
		$term_b = LocationTaxonomy::get_term_for_post( $post_b );

		$this->assertInstanceOf( \WP_Term::class, $term_a );
		$this->assertInstanceOf( \WP_Term::class, $term_b );
		$this->assertSame( $term_a->term_id, $term_b->term_id );

		$all_terms = get_terms(
			array(
				'taxonomy'   => LocationTaxonomy::TAXONOMY,
				'hide_empty' => false,
			)
		);
		$this->assertCount( 1, $all_terms );
	}

	/**
	 * Re-syncing the same post with updated place/address updates term meta.
	 */
	public function test_sync_updates_term_meta_on_place_change(): void {
		$post_id  = self::factory()->post->create();
		$location = new LocationTaxonomy();

		$location->sync( $post_id, $this->make_meta() );
		$location->sync(
			$post_id,
			array(
				'lat'     => self::LAT,
				'lng'     => self::LNG,
				'place'   => 'Updated Place',
				'address' => 'Updated Address',
			)
		);

		$term = LocationTaxonomy::get_term_for_post( $post_id );
		$this->assertSame( 'Updated Place', get_term_meta( $term->term_id, '_geo_tagr_place', true ) );
	}

	/**
	 * A second post at the same spot joins the term without renaming it or
	 * replacing its details (ARC-05).
	 */
	public function test_second_post_does_not_rewrite_shared_term(): void {
		$location = new LocationTaxonomy();
		$first    = self::factory()->post->create();
		$second   = self::factory()->post->create();

		$location->sync( $first, $this->make_meta() );
		$location->sync(
			$second,
			array(
				'lat'     => self::LAT + 0.00002,
				'lng'     => self::LNG,
				'place'   => 'Cafe Patio',
				'address' => '2 Patio Way',
			)
		);

		$term = LocationTaxonomy::get_term_for_post( $second );
		$this->assertSame( LocationTaxonomy::get_term_for_post( $first )->term_id, $term->term_id );
		$this->assertSame( 'Cleveland, OH', $term->name );
		$this->assertSame( 'Cleveland, OH', get_term_meta( $term->term_id, '_geo_tagr_place', true ) );
		$this->assertSame( 'Cleveland, Cuyahoga County, Ohio, United States', get_term_meta( $term->term_id, '_geo_tagr_address', true ) );
		$this->assertEqualsWithDelta( self::LAT, (float) get_term_meta( $term->term_id, '_geo_tagr_lat', true ), 0.000001 );
	}

	/**
	 * A term named after its slug takes the first place name a post brings.
	 */
	public function test_unnamed_shared_term_takes_first_place_name(): void {
		$location = new LocationTaxonomy();
		$first    = self::factory()->post->create();
		$second   = self::factory()->post->create();
		$unnamed  = array_merge(
			$this->make_meta(),
			array(
				'place'   => '',
				'address' => '',
			)
		);

		$location->sync( $first, $unnamed );
		$location->sync( $second, $this->make_meta() );

		$term = LocationTaxonomy::get_term_for_post( $first );
		$this->assertSame( 'Cleveland, OH', $term->name );
		$this->assertSame( 'Cleveland, OH', get_term_meta( $term->term_id, '_geo_tagr_place', true ) );
	}

	/**
	 * Once the naming post leaves, the post left using the term may rename it.
	 */
	public function test_sole_remaining_post_may_rename_term(): void {
		$location = new LocationTaxonomy();
		$first    = self::factory()->post->create();
		$second   = self::factory()->post->create();
		$renamed  = array_merge( $this->make_meta(), array( 'place' => 'Cafe Patio' ) );

		$location->sync( $first, $this->make_meta() );
		$location->sync( $second, $renamed );
		$location->sync( $first, null );
		$location->sync( $second, $renamed );

		$this->assertSame( 'Cafe Patio', LocationTaxonomy::get_term_for_post( $second )->name );
	}

	/**
	 * Passing null meta removes the term assignment but keeps the term itself.
	 */
	public function test_sync_removes_assignment_when_meta_cleared(): void {
		$post_id  = self::factory()->post->create();
		$location = new LocationTaxonomy();

		$location->sync( $post_id, $this->make_meta() );
		$this->assertInstanceOf( \WP_Term::class, LocationTaxonomy::get_term_for_post( $post_id ) );

		$location->sync( $post_id, null );
		$this->assertNull( LocationTaxonomy::get_term_for_post( $post_id ) );

		// Term itself is retained for other posts that may reference it.
		$term = get_term_by( 'slug', LocationTaxonomy::slug_for( self::LAT, self::LNG ), LocationTaxonomy::TAXONOMY );
		$this->assertInstanceOf( \WP_Term::class, $term );
	}

	/**
	 * Pins what a public taxonomy exposes over REST: no term meta, but the
	 * slug (coordinates to 4 decimals) and the term name, which falls back to
	 * the slug, never the street address, when the post has no place name.
	 * Fails loudly if the surface widens.
	 */
	public function test_public_taxonomy_rest_exposure_is_pinned(): void {
		if ( taxonomy_exists( LocationTaxonomy::TAXONOMY ) ) {
			unregister_taxonomy( LocationTaxonomy::TAXONOMY );
		}
		$location = new LocationTaxonomy();
		$location->register( true );

		global $wp_rest_server;
		$wp_rest_server = new WP_REST_Server();
		do_action( 'rest_api_init', $wp_rest_server );

		$post_id = self::factory()->post->create( array( 'post_status' => 'publish' ) );
		$location->sync(
			$post_id,
			array(
				'lat'     => self::LAT,
				'lng'     => self::LNG,
				'place'   => '',
				'address' => '591 Negley Ave, Turtle Creek, PA',
			)
		);

		wp_set_current_user( 0 );
		$response = rest_do_request( new WP_REST_Request( 'GET', '/wp/v2/' . LocationTaxonomy::TAXONOMY ) );
		$this->assertSame( 200, $response->get_status() );
		$terms = $response->get_data();
		$this->assertCount( 1, $terms );

		$this->assertSame( LocationTaxonomy::slug_for( self::LAT, self::LNG ), $terms[0]['slug'] );
		$this->assertSame( LocationTaxonomy::slug_for( self::LAT, self::LNG ), $terms[0]['name'] );
		$this->assertStringNotContainsString( 'Negley', wp_json_encode( $terms[0] ) );
		// Core always emits a meta key; it must be empty because register_term_meta has no show_in_rest.
		$this->assertSame( array(), (array) ( $terms[0]['meta'] ?? array() ), 'Term meta must not be exposed.' );
		$this->assertStringNotContainsString( '_geo_tagr_lat', wp_json_encode( $terms[0] ) );

		$wp_rest_server = null;
		unregister_taxonomy( LocationTaxonomy::TAXONOMY );
		$location->register( false );
	}

	/**
	 * A post with no geo data returns null.
	 */
	public function test_get_term_for_post_returns_null_when_untagged(): void {
		$post_id = self::factory()->post->create();

		$this->assertNull( LocationTaxonomy::get_term_for_post( $post_id ) );
	}

	/**
	 * Register the taxonomy as public with a fresh REST server.
	 *
	 * @return LocationTaxonomy
	 */
	private function register_public(): LocationTaxonomy {
		if ( taxonomy_exists( LocationTaxonomy::TAXONOMY ) ) {
			unregister_taxonomy( LocationTaxonomy::TAXONOMY );
		}
		$location = new LocationTaxonomy();
		$location->register( true );

		global $wp_rest_server;
		$wp_rest_server = new WP_REST_Server();
		do_action( 'rest_api_init', $wp_rest_server );

		return $location;
	}

	/**
	 * Restore the private taxonomy registration.
	 */
	private function restore_private(): void {
		global $wp_rest_server;
		$wp_rest_server = null;
		unregister_taxonomy( LocationTaxonomy::TAXONOMY );
		( new LocationTaxonomy() )->register( false );
	}

	/**
	 * Statuses that must never create or describe a location term.
	 *
	 * @return array<string, array{0: string}>
	 */
	public static function data_unpublished_statuses(): array {
		return array(
			'draft'   => array( 'draft' ),
			'pending' => array( 'pending' ),
			'private' => array( 'private' ),
			'future'  => array( 'future' ),
		);
	}

	/**
	 * Unpublished posts get no term and leave no term behind.
	 *
	 * @dataProvider data_unpublished_statuses
	 *
	 * @param string $status Post status.
	 */
	public function test_sync_skips_unpublished_posts( string $status ): void {
		$args = array( 'post_status' => $status );
		if ( 'future' === $status ) {
			$args['post_date'] = gmdate( 'Y-m-d H:i:s', time() + DAY_IN_SECONDS );
		}
		$post_id = self::factory()->post->create( $args );

		( new LocationTaxonomy() )->sync( $post_id, $this->make_meta() );

		$this->assertNull( LocationTaxonomy::get_term_for_post( $post_id ) );
		$this->assertFalse( get_term_by( 'slug', LocationTaxonomy::slug_for( self::LAT, self::LNG ), LocationTaxonomy::TAXONOMY ) );
	}

	/**
	 * A draft's save does not rename or re-describe a term a published post uses.
	 */
	public function test_draft_does_not_rewrite_shared_term(): void {
		$location  = new LocationTaxonomy();
		$published = self::factory()->post->create();
		$draft     = self::factory()->post->create( array( 'post_status' => 'draft' ) );

		$location->sync( $published, $this->make_meta() );
		$location->sync(
			$draft,
			array(
				'lat'     => self::LAT,
				'lng'     => self::LNG,
				'place'   => 'Secret Draft Place',
				'address' => '1 Hidden Rd',
			)
		);

		$term = LocationTaxonomy::get_term_for_post( $published );
		$this->assertSame( 'Cleveland, OH', $term->name );
		$this->assertSame( 'Cleveland, OH', get_term_meta( $term->term_id, '_geo_tagr_place', true ) );
		$this->assertNull( LocationTaxonomy::get_term_for_post( $draft ) );
	}

	/**
	 * Publishing assigns the term; unpublishing removes it.
	 */
	public function test_status_transitions_resync_the_term(): void {
		$post_id = self::factory()->post->create( array( 'post_status' => 'draft' ) );
		update_post_meta( $post_id, '_geo_tagr_lat', self::LAT );
		update_post_meta( $post_id, '_geo_tagr_lng', self::LNG );
		update_post_meta( $post_id, '_geo_tagr_place', 'Cleveland, OH' );
		$this->assertNull( LocationTaxonomy::get_term_for_post( $post_id ) );

		wp_publish_post( $post_id );
		$this->assertInstanceOf( \WP_Term::class, LocationTaxonomy::get_term_for_post( $post_id ) );

		wp_update_post(
			array(
				'ID'          => $post_id,
				'post_status' => 'private',
			)
		);
		$this->assertNull( LocationTaxonomy::get_term_for_post( $post_id ) );
	}

	/**
	 * Over REST, anonymous callers never see a term only unpublished posts use
	 * (e.g. one created by an earlier version); editors still do.
	 */
	public function test_rest_hides_terms_without_published_posts(): void {
		$this->register_public();

		$published = self::factory()->post->create();
		( new LocationTaxonomy() )->sync( $published, $this->make_meta() );

		// A legacy term attached directly to a draft, as versions before 0.12.0 did.
		$draft  = self::factory()->post->create( array( 'post_status' => 'draft' ) );
		$legacy = wp_insert_term( '1 Hidden Rd', LocationTaxonomy::TAXONOMY, array( 'slug' => '10000n-20000e' ) );
		wp_set_object_terms( $draft, $legacy['term_id'], LocationTaxonomy::TAXONOMY );

		$route = '/wp/v2/' . LocationTaxonomy::TAXONOMY;

		wp_set_current_user( 0 );
		$list = rest_do_request( new WP_REST_Request( 'GET', $route ) );
		$this->assertSame( 200, $list->get_status() );
		$this->assertSame( array( 'Cleveland, OH' ), wp_list_pluck( $list->get_data(), 'name' ) );
		$this->assertStringNotContainsString( 'Hidden', wp_json_encode( $list->get_data() ) );

		$single = rest_do_request( new WP_REST_Request( 'GET', $route . '/' . $legacy['term_id'] ) );
		$this->assertSame( 404, $single->get_status() );
		$this->assertStringNotContainsString( 'Hidden', wp_json_encode( $single->get_data() ) );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'editor' ) ) );
		$editor_list = rest_do_request( new WP_REST_Request( 'GET', $route ) );
		$this->assertCount( 2, $editor_list->get_data() );
		$this->assertSame( 200, rest_do_request( new WP_REST_Request( 'GET', $route . '/' . $legacy['term_id'] ) )->get_status() );

		$this->restore_private();
	}

	/**
	 * The front-end archive of a term no published post uses is a 404.
	 */
	public function test_empty_term_archive_is_404_for_visitors(): void {
		$location = $this->register_public();

		$draft  = self::factory()->post->create( array( 'post_status' => 'draft' ) );
		$legacy = wp_insert_term( '1 Hidden Rd', LocationTaxonomy::TAXONOMY, array( 'slug' => '10000n-20000e' ) );
		wp_set_object_terms( $draft, $legacy['term_id'], LocationTaxonomy::TAXONOMY );

		wp_set_current_user( 0 );
		$this->go_to( add_query_arg( LocationTaxonomy::TAXONOMY, '10000n-20000e', home_url( '/' ) ) );
		$this->assertTrue( is_tax( LocationTaxonomy::TAXONOMY ) );

		$location->maybe_404_empty_archive();
		$this->assertTrue( is_404() );

		$this->restore_private();
	}
}
