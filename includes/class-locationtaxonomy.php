<?php
/**
 * Hidden location taxonomy — query/index layer over geo post meta.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers the geo_tagr_location taxonomy and keeps its terms in sync
 * with post meta whenever geo data is saved.
 */
class LocationTaxonomy {

	public const TAXONOMY = 'geo_tagr_location';

	/**
	 * Register the taxonomy and its term meta keys.
	 *
	 * @param bool $is_public Whether to register the taxonomy as publicly visible.
	 *                        When true, shows in admin UI, nav menus, and REST API.
	 */
	public function register( bool $is_public = false ): void {
		register_taxonomy(
			self::TAXONOMY,
			Settings::allowed_post_types(),
			array(
				'labels'             => array(
					'name'          => __( 'Geo Tags', 'geotagr' ),
					'singular_name' => __( 'Geo Tag', 'geotagr' ),
					'search_items'  => __( 'Search Geo Tags', 'geotagr' ),
					'all_items'     => __( 'All Geo Tags', 'geotagr' ),
					'edit_item'     => __( 'Edit Geo Tag', 'geotagr' ),
					'update_item'   => __( 'Update Geo Tag', 'geotagr' ),
					'add_new_item'  => __( 'Add New Geo Tag', 'geotagr' ),
					'new_item_name' => __( 'New Geo Tag Name', 'geotagr' ),
					'menu_name'     => __( 'Geo Tags', 'geotagr' ),
				),
				'public'             => $is_public,
				'publicly_queryable' => $is_public,
				'hierarchical'       => false,
				'show_ui'            => $is_public,
				'show_in_menu'       => $is_public,
				'show_in_nav_menus'  => $is_public,
				'show_tagcloud'      => $is_public,
				'show_in_quick_edit' => $is_public,
				'show_admin_column'  => $is_public,
				'show_in_rest'       => $is_public,
				'rewrite'            => $is_public,
				'query_var'          => $is_public,
				'capabilities'       => array(
					'manage_terms' => 'manage_categories',
					'edit_terms'   => 'manage_categories',
					'delete_terms' => 'manage_categories',
					'assign_terms' => 'edit_posts',
				),
			)
		);

		foreach ( array( Meta::KEY_LAT, Meta::KEY_LNG ) as $key ) {
			register_term_meta(
				self::TAXONOMY,
				$key,
				array(
					'type'              => 'number',
					'single'            => true,
					'sanitize_callback' => static fn( $v ): float => (float) $v,
				)
			);
		}

		foreach ( array( Meta::KEY_PLACE, Meta::KEY_ADDRESS ) as $key ) {
			register_term_meta(
				self::TAXONOMY,
				$key,
				array(
					'type'              => 'string',
					'single'            => true,
					'sanitize_callback' => 'sanitize_text_field',
				)
			);
		}
	}

	/**
	 * Build a deterministic, collision-free slug from lat/lng.
	 *
	 * Format: {lat_int}{N|S}-{lng_int}{E|W}
	 * e.g. 41.4993 N, -81.6944 W → "414993n-816944w"
	 *
	 * Integers are abs(round(coord, 4)) * 10000 cast to int, so two coordinates
	 * that differ only past the 4th decimal place produce the same slug.
	 *
	 * @param float $lat Latitude.
	 * @param float $lng Longitude.
	 * @return string Term slug.
	 */
	public static function slug_for( float $lat, float $lng ): string {
		$lat_int = (int) round( abs( round( $lat, 4 ) ) * 10000 );
		$lng_int = (int) round( abs( round( $lng, 4 ) ) * 10000 );
		$lat_dir = $lat >= 0 ? 'n' : 's';
		$lng_dir = $lng >= 0 ? 'e' : 'w';

		return "{$lat_int}{$lat_dir}-{$lng_int}{$lng_dir}";
	}

	/**
	 * Sync the location term for a post whenever geo meta is saved.
	 *
	 * Hooked to `geo_tagr_meta_saved`. When meta is null (geo data cleared),
	 * the term assignment is removed but the term itself is preserved for
	 * other posts that may share it.
	 *
	 * Only published posts get a term: a public taxonomy lists its terms
	 * over REST and on archives, so a draft, pending, scheduled or private
	 * post's location must not create, rename or describe one. Such posts
	 * are detached here and synced by `sync_on_status_change()` once they
	 * are published.
	 *
	 * @since 0.12.0 Skips posts that are not published; names a term after
	 *               its slug, not the street address, when there is no place.
	 * @since 0.14.0 A post joins a term another post already uses without
	 *               renaming it or overwriting its details.
	 *
	 * @param int                                                                          $post_id Post ID.
	 * @param array{lat: float|null, lng: float|null, place: string, address: string}|null $meta    Saved meta, or null when cleared.
	 */
	public function sync( int $post_id, ?array $meta ): void {
		if ( null === $meta || null === $meta['lat'] || null === $meta['lng'] || 'publish' !== get_post_status( $post_id ) ) {
			wp_remove_object_terms( $post_id, wp_get_object_terms( $post_id, self::TAXONOMY, array( 'fields' => 'ids' ) ), self::TAXONOMY );
			return;
		}

		$slug     = self::slug_for( $meta['lat'], $meta['lng'] );
		$name     = ! empty( $meta['place'] ) ? $meta['place'] : $slug;
		$term     = get_term_by( 'slug', $slug, self::TAXONOMY );
		$describe = ! $term instanceof \WP_Term || self::may_describe( $term, $post_id, $meta );

		if ( ! $term instanceof \WP_Term ) {
			$term = self::insert_term( $slug, $name );
		} elseif ( $describe ) {
			$term = self::rename_term( $term, $name );
		}

		if ( ! $term instanceof \WP_Term ) {
			return;
		}

		if ( $describe ) {
			update_term_meta( $term->term_id, Meta::KEY_LAT, $meta['lat'] );
			update_term_meta( $term->term_id, Meta::KEY_LNG, $meta['lng'] );
			update_term_meta( $term->term_id, Meta::KEY_PLACE, $meta['place'] );
			update_term_meta( $term->term_id, Meta::KEY_ADDRESS, $meta['address'] );
		}

		wp_set_object_terms( $post_id, $term->term_id, self::TAXONOMY );

		/**
		 * Filters the location term after it has been resolved and updated.
		 *
		 * @param \WP_Term $term    The resolved location term.
		 * @param int      $post_id Post ID.
		 */
		$term = apply_filters( 'geo_tagr_location_term', $term, $post_id );

		/**
		 * Fires after a location term is assigned to a post.
		 *
		 * @param int      $post_id Post ID.
		 * @param \WP_Term $term    The assigned location term.
		 */
		do_action( 'geo_tagr_location_term_assigned', $post_id, $term );
	}

	/**
	 * Create the term for a location.
	 *
	 * @since 0.14.0
	 *
	 * @param string $slug Term slug from `slug_for()`.
	 * @param string $name Term name.
	 * @return \WP_Term|null The new term, or null when it could not be created.
	 */
	private static function insert_term( string $slug, string $name ): ?\WP_Term {
		$result = wp_insert_term( $name, self::TAXONOMY, array( 'slug' => $slug ) );
		if ( is_wp_error( $result ) ) {
			return null;
		}

		$term = get_term( $result['term_id'], self::TAXONOMY );

		return $term instanceof \WP_Term ? $term : null;
	}

	/**
	 * Whether a post may set the name and details of a term it shares.
	 *
	 * Posts within about 11 m share one term, so the first post to use it
	 * names it and later posts only join it. A post may still describe the
	 * term when no other post uses it (its own edits keep the term current)
	 * or when the term has no place name yet and this post brings one.
	 *
	 * @since 0.14.0
	 *
	 * @param \WP_Term                                                                $term    The existing term.
	 * @param int                                                                     $post_id Post being synced.
	 * @param array{lat: float|null, lng: float|null, place: string, address: string} $meta    The post's meta.
	 */
	private static function may_describe( \WP_Term $term, int $post_id, array $meta ): bool {
		if ( $term->name === $term->slug && '' !== $meta['place'] ) {
			return true;
		}

		$users = get_objects_in_term( $term->term_id, self::TAXONOMY );
		if ( is_wp_error( $users ) ) {
			return false;
		}

		return array() === array_diff( array_map( 'intval', $users ), array( $post_id ) );
	}

	/**
	 * Rename a term when its name differs.
	 *
	 * @since 0.14.0
	 *
	 * @param \WP_Term $term The term.
	 * @param string   $name The name it should have.
	 * @return \WP_Term|null The current term, or null when it could not be read back.
	 */
	private static function rename_term( \WP_Term $term, string $name ): ?\WP_Term {
		if ( $term->name === $name ) {
			return $term;
		}

		wp_update_term( $term->term_id, self::TAXONOMY, array( 'name' => $name ) );
		$term = get_term( $term->term_id, self::TAXONOMY );

		return $term instanceof \WP_Term ? $term : null;
	}

	/**
	 * Re-sync a post's term when it is published or unpublished.
	 *
	 * Hooked to `transition_post_status`. Only crossings of the `publish`
	 * boundary matter; edits within one status are synced on save.
	 *
	 * @since 0.12.0
	 *
	 * @param string   $new_status New post status.
	 * @param string   $old_status Previous post status.
	 * @param \WP_Post $post       Post object.
	 */
	public function sync_on_status_change( string $new_status, string $old_status, \WP_Post $post ): void {
		if ( ( 'publish' === $new_status ) === ( 'publish' === $old_status ) ) {
			return;
		}

		if ( ! is_object_in_taxonomy( $post->post_type, self::TAXONOMY ) ) {
			return;
		}

		$this->sync( $post->ID, Meta::get( $post->ID ) );
	}

	/**
	 * Whether the current user may see location terms no published post uses.
	 *
	 * @return bool
	 */
	private static function can_see_unpublished(): bool {
		return current_user_can( 'edit_posts' );
	}

	/**
	 * Hide terms with no published posts from the REST collection.
	 *
	 * Hooked to `rest_geo_tagr_location_query`. A term's count only includes
	 * published posts, so `hide_empty` drops terms that exist only because
	 * of unpublished posts (including ones created before 0.12.0).
	 *
	 * @since 0.12.0
	 *
	 * @param array $args Term query arguments.
	 * @return array
	 */
	public function filter_rest_query( array $args ): array {
		if ( ! self::can_see_unpublished() ) {
			$args['hide_empty'] = true;
		}

		return $args;
	}

	/**
	 * Refuse a single REST term that no published post uses.
	 *
	 * Hooked to `rest_prepare_geo_tagr_location`.
	 *
	 * @since 0.12.0
	 *
	 * @param \WP_REST_Response $response Prepared response.
	 * @param \WP_Term          $term     Term object.
	 * @return \WP_REST_Response|\WP_Error
	 */
	public function filter_rest_prepare( \WP_REST_Response $response, \WP_Term $term ): \WP_REST_Response|\WP_Error {
		if ( $term->count > 0 || self::can_see_unpublished() ) {
			return $response;
		}

		return new \WP_Error( 'rest_term_invalid', __( 'Term does not exist.', 'geotagr' ), array( 'status' => 404 ) );
	}

	/**
	 * Serve a 404 for a term archive that no published post uses.
	 *
	 * Hooked to `template_redirect`. Core renders an empty term archive,
	 * title and all, rather than a 404.
	 *
	 * @since 0.12.0
	 */
	public function maybe_404_empty_archive(): void {
		if ( ! is_tax( self::TAXONOMY ) || self::can_see_unpublished() ) {
			return;
		}

		$term = get_queried_object();
		if ( $term instanceof \WP_Term && $term->count > 0 ) {
			return;
		}

		global $wp_query;
		$wp_query->set_404();
		status_header( 404 );
		nocache_headers();
	}

	/**
	 * Return the location term assigned to a post, or null if none.
	 *
	 * @param int $post_id Post ID.
	 * @return \WP_Term|null
	 */
	public static function get_term_for_post( int $post_id ): ?\WP_Term {
		$terms = wp_get_object_terms( $post_id, self::TAXONOMY, array( 'number' => 1 ) );

		if ( is_wp_error( $terms ) || empty( $terms ) ) {
			return null;
		}

		return $terms[0];
	}
}
