<?php
/**
 * Location Name block — dynamic render.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers and renders the geotagr/location-name dynamic block.
 */
class LocationNameBlock {

	/**
	 * Block name, as in block.json.
	 */
	private const NAME = 'geotagr/location-name';

	/**
	 * Built block directory, holding block.json and the editor script.
	 */
	private const BUILD_DIR = 'build/blocks/location-name';

	/**
	 * Register the block type from its built block.json.
	 *
	 * The "editorScript" field registers build/blocks/location-name/index.js
	 * with its generated dependencies. Core looks for that script's
	 * translations in the global languages folder only, so the plugin's own
	 * bundled folder is added here.
	 */
	public function register(): void {
		$dir = GEOTAGR_PLUGIN_DIR . self::BUILD_DIR;
		if ( ! file_exists( $dir . '/index.asset.php' ) ) {
			return;
		}

		register_block_type_from_metadata(
			$dir,
			array( 'render_callback' => array( $this, 'render' ) )
		);

		wp_set_script_translations(
			generate_block_asset_handle( self::NAME, 'editorScript' ),
			'geotagr',
			GEOTAGR_PLUGIN_DIR . 'languages'
		);
	}

	/**
	 * Render the block on the front end.
	 *
	 * Returns an empty string when the post has no place name set, so the
	 * block leaves no footprint in the markup for untagged posts.
	 *
	 * @param array<string, mixed> $attributes Block attributes (unused).
	 * @param string               $content    Inner block content (unused).
	 * @param \WP_Block            $block      Block instance used to resolve post context.
	 * @return string HTML output, or empty string when no place name is set.
	 */
	public function render( array $attributes, string $content, \WP_Block $block ): string {
		$post_id = isset( $block->context['postId'] ) ? (int) $block->context['postId'] : get_the_ID();
		$place   = (string) get_post_meta( (int) $post_id, Meta::KEY_PLACE, true );

		if ( '' === $place ) {
			return '';
		}

		return sprintf(
			'<p %s>%s</p>',
			get_block_wrapper_attributes(),
			esc_html( $place )
		);
	}
}
