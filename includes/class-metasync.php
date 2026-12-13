<?php
/**
 * Location sync for meta written outside GeoTagr's own save paths.
 *
 * @package GeoTagr
 * @since   0.14.0
 */

declare(strict_types=1);

namespace GeoTagr;

defined( 'ABSPATH' ) || exit;

/**
 * Collects posts whose geo meta changed through any caller (the REST API,
 * another plugin, WP-CLI, including deletes) and fires the saved action
 * for each once, at shutdown, when every key has been written.
 *
 * GeoTagr's own save paths fire the action themselves; a post they already
 * handled is dropped from the queue.
 *
 * @since 0.14.0
 */
final class MetaSync {

	/**
	 * Post IDs waiting for a sync, as keys.
	 *
	 * @var array<int, true>
	 */
	private array $pending = array();

	/**
	 * Hook the queue, the dequeue and the flush.
	 */
	public function register(): void {
		add_action( 'added_post_meta', array( $this, 'queue' ), 10, 3 );
		add_action( 'updated_post_meta', array( $this, 'queue' ), 10, 3 );
		add_action( 'deleted_post_meta', array( $this, 'queue' ), 10, 3 );
		add_action( 'geo_tagr_meta_saved', array( $this, 'dequeue' ) );
		add_action( 'shutdown', array( $this, 'flush' ) );
	}

	/**
	 * Queue a post when one of GeoTagr's keys changed.
	 *
	 * @param int|int[] $meta_id  Meta ID, or IDs for a delete. Unused.
	 * @param int       $post_id  Post ID.
	 * @param string    $meta_key Meta key.
	 */
	public function queue( $meta_id, $post_id, $meta_key ): void {
		if ( in_array( $meta_key, Meta::keys(), true ) ) {
			$this->pending[ (int) $post_id ] = true;
		}
	}

	/**
	 * Drop a post an explicit save path already synced.
	 *
	 * @param int $post_id Post ID.
	 */
	public function dequeue( int $post_id ): void {
		unset( $this->pending[ $post_id ] );
	}

	/**
	 * Fire the saved action for every queued post.
	 */
	public function flush(): void {
		$post_ids      = array_keys( $this->pending );
		$this->pending = array();
		foreach ( $post_ids as $post_id ) {
			Meta::fire_saved_action( $post_id );
		}
	}
}
