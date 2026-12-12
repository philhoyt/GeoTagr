<?php
/**
 * Personal-data exporter and eraser for GeoTagr locations.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Hooks GeoTagr's per-post location data into Tools → Export/Erase Personal Data.
 *
 * "Use my location" stores the author's device position and the
 * reverse-geocoded address as post meta, so a post's location is treated as
 * personal data of the post's author.
 *
 * @since 0.12.0
 */
class Privacy {

	/**
	 * Key used for both the exporter and the eraser.
	 */
	public const ID = 'geotagr-location';

	/**
	 * Posts handled per exporter/eraser call.
	 */
	private const BATCH = 100;

	/**
	 * The post meta keys holding a post's location.
	 */
	private const META_KEYS = array( '_geo_tagr_lat', '_geo_tagr_lng', '_geo_tagr_place', '_geo_tagr_address' );

	/**
	 * Location taxonomy instance, used to detach terms on erase.
	 *
	 * @var LocationTaxonomy
	 */
	private LocationTaxonomy $location;

	/**
	 * Constructor.
	 *
	 * @param LocationTaxonomy $location Location taxonomy instance.
	 */
	public function __construct( LocationTaxonomy $location ) {
		$this->location = $location;
	}

	/**
	 * Register the exporter.
	 *
	 * @param array $exporters Registered exporters.
	 * @return array
	 */
	public function register_exporter( array $exporters ): array {
		$exporters[ self::ID ] = array(
			'exporter_friendly_name' => __( 'GeoTagr post locations', 'geotagr' ),
			'callback'               => array( $this, 'export' ),
		);

		return $exporters;
	}

	/**
	 * Register the eraser.
	 *
	 * @param array $erasers Registered erasers.
	 * @return array
	 */
	public function register_eraser( array $erasers ): array {
		$erasers[ self::ID ] = array(
			'eraser_friendly_name' => __( 'GeoTagr post locations', 'geotagr' ),
			'callback'             => array( $this, 'erase' ),
		);

		return $erasers;
	}

	/**
	 * IDs of posts by the user that carry any GeoTagr location meta.
	 *
	 * @param int $user_id User ID.
	 * @param int $page    1-based page.
	 * @return int[]
	 */
	private function tagged_post_ids( int $user_id, int $page ): array {
		$meta_query = array( 'relation' => 'OR' );
		foreach ( self::META_KEYS as $key ) {
			$meta_query[] = array(
				'key'     => $key,
				'compare' => 'EXISTS',
			);
		}

		return array_map(
			'intval',
			get_posts(
				array(
					'author'                 => $user_id,
					'post_type'              => array_keys( get_post_types() ),
					'post_status'            => array_keys( get_post_stati() ),
					'meta_query'             => $meta_query, // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query -- Paged privacy request, admin-only.
					'posts_per_page'         => self::BATCH,
					'paged'                  => $page,
					'orderby'                => 'ID',
					'order'                  => 'ASC',
					'fields'                 => 'ids',
					'no_found_rows'          => true,
					'suppress_filters'       => true,
					'update_post_term_cache' => false,
				)
			)
		);
	}

	/**
	 * Export the location stored on each post the user authored.
	 *
	 * @param string $email_address Requester's email address.
	 * @param int    $page          1-based page.
	 * @return array{data: array, done: bool}
	 */
	public function export( string $email_address, int $page = 1 ): array {
		$user = get_user_by( 'email', $email_address );
		if ( ! $user instanceof \WP_User ) {
			return array(
				'data' => array(),
				'done' => true,
			);
		}

		$ids   = $this->tagged_post_ids( $user->ID, max( 1, $page ) );
		$items = array();

		foreach ( $ids as $post_id ) {
			$fields = array(
				'_geo_tagr_lat'     => __( 'Latitude', 'geotagr' ),
				'_geo_tagr_lng'     => __( 'Longitude', 'geotagr' ),
				'_geo_tagr_place'   => __( 'Place name', 'geotagr' ),
				'_geo_tagr_address' => __( 'Address', 'geotagr' ),
			);
			$data   = array(
				array(
					'name'  => __( 'Post', 'geotagr' ),
					'value' => get_the_title( $post_id ),
				),
			);

			foreach ( $fields as $key => $label ) {
				$value = get_post_meta( $post_id, $key, true );
				if ( '' !== $value ) {
					$data[] = array(
						'name'  => $label,
						'value' => (string) $value,
					);
				}
			}

			$items[] = array(
				'group_id'    => self::ID,
				'group_label' => __( 'Post locations', 'geotagr' ),
				'item_id'     => 'geotagr-location-' . $post_id,
				'data'        => $data,
			);
		}

		return array(
			'data' => $items,
			'done' => count( $ids ) < self::BATCH,
		);
	}

	/**
	 * Erase the location stored on each post the user authored.
	 *
	 * Removes the four meta keys, detaches the location term, and deletes
	 * any location term no post uses afterwards. Always reads page 1: erased
	 * posts drop out of the query, so paging would skip posts.
	 *
	 * @param string $email_address Requester's email address.
	 * @param int    $page          1-based page (unused; see above).
	 * @return array{items_removed: bool, items_retained: bool, messages: string[], done: bool}
	 */
	public function erase( string $email_address, int $page = 1 ): array { // phpcs:ignore Generic.CodeAnalysis.UnusedFunctionParameter.FoundAfterLastUsed -- Core passes it.
		$result = array(
			'items_removed'  => false,
			'items_retained' => false,
			'messages'       => array(),
			'done'           => true,
		);

		$user = get_user_by( 'email', $email_address );
		if ( ! $user instanceof \WP_User ) {
			return $result;
		}

		$ids = $this->tagged_post_ids( $user->ID, 1 );

		foreach ( $ids as $post_id ) {
			$term_ids = wp_get_object_terms( $post_id, LocationTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) );

			foreach ( self::META_KEYS as $key ) {
				delete_post_meta( $post_id, $key );
			}
			$this->location->sync( $post_id, null );

			foreach ( is_array( $term_ids ) ? $term_ids : array() as $term_id ) {
				$this->delete_if_unused( (int) $term_id );
			}

			$result['items_removed'] = true;
		}

		$result['done'] = count( $ids ) < self::BATCH;

		return $result;
	}

	/**
	 * Delete a location term once no post uses it.
	 *
	 * @param int $term_id Term ID.
	 */
	private function delete_if_unused( int $term_id ): void {
		$objects = get_objects_in_term( $term_id, LocationTaxonomy::TAXONOMY );

		if ( is_array( $objects ) && empty( $objects ) ) {
			wp_delete_term( $term_id, LocationTaxonomy::TAXONOMY );
		}
	}
}
