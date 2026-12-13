<?php
/**
 * Integration tests for GeoTagr\MetaSync — requires WP bootstrap via wp-env.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

use GeoTagr\LocationTaxonomy;
use GeoTagr\Meta;
use GeoTagr\MetaSync;

/**
 * The shutdown sync for geo meta written outside GeoTagr's save paths.
 *
 * Each test drives its own MetaSync and calls flush() directly: firing
 * `shutdown` would also run core's output-buffer flush inside PHPUnit.
 */
class Test_MetaSync_Integration extends WP_UnitTestCase {

	/**
	 * The sync under test.
	 *
	 * @var MetaSync
	 */
	private MetaSync $sync;

	/**
	 * Register a fresh sync for each test; WP_UnitTestCase restores hooks after.
	 */
	public function set_up(): void {
		parent::set_up();
		$this->sync = new MetaSync();
		$this->sync->register();
	}

	/**
	 * Write a full location the way an external caller would.
	 *
	 * @param int $post_id Post ID.
	 */
	private function write_location( int $post_id ): void {
		update_post_meta( $post_id, Meta::KEY_LAT, 41.4993 );
		update_post_meta( $post_id, Meta::KEY_LNG, -81.6944 );
		update_post_meta( $post_id, Meta::KEY_PLACE, 'Cleveland, OH' );
	}

	/**
	 * Location term IDs on a post.
	 *
	 * @param int $post_id Post ID.
	 * @return int[]
	 */
	private function terms( int $post_id ): array {
		return wp_get_object_terms( $post_id, LocationTaxonomy::TAXONOMY, array( 'fields' => 'ids' ) );
	}

	/**
	 * Meta written by another caller assigns the location term at flush, not before.
	 */
	public function test_external_write_assigns_term_at_flush(): void {
		$post_id = self::factory()->post->create();
		$this->write_location( $post_id );

		$this->assertSame( array(), $this->terms( $post_id ) );

		$this->sync->flush();

		$this->assertCount( 1, $this->terms( $post_id ) );
	}

	/**
	 * Deleting the meta through another caller removes the term at flush.
	 */
	public function test_external_delete_removes_term_at_flush(): void {
		$post_id = self::factory()->post->create();
		$this->write_location( $post_id );
		$this->sync->flush();

		foreach ( Meta::keys() as $key ) {
			delete_post_meta( $post_id, $key );
		}
		$this->sync->flush();

		$this->assertSame( array(), $this->terms( $post_id ) );
	}

	/**
	 * A post an explicit save path already synced is not synced again.
	 */
	public function test_explicit_save_dequeues_the_post(): void {
		$post_id = self::factory()->post->create();
		$this->write_location( $post_id );
		Meta::fire_saved_action( $post_id );
		$fired = did_action( 'geo_tagr_meta_saved' );

		$this->sync->flush();

		$this->assertSame( $fired, did_action( 'geo_tagr_meta_saved' ) );
	}

	/**
	 * Other meta keys queue nothing, and a flush empties the queue.
	 */
	public function test_other_keys_and_repeat_flush_fire_nothing(): void {
		$post_id = self::factory()->post->create();
		update_post_meta( $post_id, 'other_plugin_key', 'x' );
		$this->write_location( $post_id );
		$this->sync->flush();
		$fired = did_action( 'geo_tagr_meta_saved' );

		$this->sync->flush();
		update_post_meta( $post_id, 'other_plugin_key', 'y' );
		$this->sync->flush();

		$this->assertSame( $fired, did_action( 'geo_tagr_meta_saved' ) );
	}
}
