<?php
/**
 * Classic editor metabox.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers and renders the classic editor metabox; handles save_post.
 */
class Metabox {

	private const NONCE_ACTION = 'geo_tagr_metabox';
	private const NONCE_FIELD  = '_geo_tagr_nonce';

	/**
	 * Form field name => post meta key.
	 *
	 * @var array<string, string>
	 */
	private const FIELDS = array(
		'geo_tagr_lat'     => Meta::KEY_LAT,
		'geo_tagr_lng'     => Meta::KEY_LNG,
		'geo_tagr_place'   => Meta::KEY_PLACE,
		'geo_tagr_address' => Meta::KEY_ADDRESS,
	);

	/**
	 * Coordinate fields and their largest absolute value.
	 *
	 * @var array<string, int>
	 */
	private const NUMERIC_LIMITS = array(
		'geo_tagr_lat' => Meta::MAX_LAT,
		'geo_tagr_lng' => Meta::MAX_LNG,
	);

	/**
	 * Register the metabox on all allowed post types.
	 *
	 * Marked __back_compat_meta_box so the block editor, which has its own
	 * sidebar panel, does not also render this box.
	 */
	public function register(): void {
		foreach ( Settings::allowed_post_types() as $post_type ) {
			add_meta_box(
				'geo-tagr',
				__( 'GeoTagr', 'geotagr' ),
				array( $this, 'render' ),
				$post_type,
				'normal',
				'default',
				array( '__back_compat_meta_box' => true )
			);
		}
	}

	/**
	 * Render the metabox HTML.
	 *
	 * @param \WP_Post $post Current post.
	 */
	public function render( \WP_Post $post ): void {
		wp_nonce_field( self::NONCE_ACTION, self::NONCE_FIELD );

		$lat     = (string) get_post_meta( $post->ID, Meta::KEY_LAT, true );
		$lng     = (string) get_post_meta( $post->ID, Meta::KEY_LNG, true );
		$place   = (string) get_post_meta( $post->ID, Meta::KEY_PLACE, true );
		$address = (string) get_post_meta( $post->ID, Meta::KEY_ADDRESS, true );
		?>
		<div class="geo-tagr-metabox">
			<p>
				<label for="geo_tagr_address"><?php esc_html_e( 'Full address', 'geotagr' ); ?></label><br>
				<input
					type="text"
					id="geo_tagr_address"
					name="geo_tagr_address"
					value="<?php echo esc_attr( $address ); ?>"
					style="width:100%"
				>
			</p>
			<p>
				<button type="button" id="geo-tagr-use-location" class="button">
					<?php esc_html_e( 'Use my location', 'geotagr' ); ?>
				</button>
				<button type="button" id="geo-tagr-search-address" class="button" style="margin-left:4px">
					<?php esc_html_e( 'Search on Address', 'geotagr' ); ?>
				</button>
				<span id="geo-tagr-location-error" role="alert" style="color:#d63638;margin-left:8px;"></span>
			</p>
			<p>
				<label for="geo_tagr_lat"><?php esc_html_e( 'Latitude', 'geotagr' ); ?></label><br>
				<input
					type="number"
					id="geo_tagr_lat"
					name="geo_tagr_lat"
					value="<?php echo esc_attr( $lat ); ?>"
					step="any"
					style="width:100%"
				>
			</p>
			<p>
				<label for="geo_tagr_lng"><?php esc_html_e( 'Longitude', 'geotagr' ); ?></label><br>
				<input
					type="number"
					id="geo_tagr_lng"
					name="geo_tagr_lng"
					value="<?php echo esc_attr( $lng ); ?>"
					step="any"
					style="width:100%"
				>
			</p>
			<p>
				<label for="geo_tagr_place"><?php esc_html_e( 'Place name', 'geotagr' ); ?></label><br>
				<input
					type="text"
					id="geo_tagr_place"
					name="geo_tagr_place"
					value="<?php echo esc_attr( $place ); ?>"
					style="width:100%"
				>
			</p>
		</div>
		<?php
	}

	/**
	 * Save meta when the post is saved.
	 *
	 * An empty field deletes its key; an out-of-range or non-numeric
	 * coordinate leaves the stored value alone.
	 *
	 * @param int $post_id Post ID.
	 */
	public function save( int $post_id ): void {
		if ( ! $this->should_save( $post_id ) ) {
			return;
		}

		foreach ( self::FIELDS as $input => $meta_key ) {
			// phpcs:ignore WordPress.Security.NonceVerification.Missing -- verified in should_save().
			if ( ! isset( $_POST[ $input ] ) || ! is_scalar( $_POST[ $input ] ) ) {
				continue;
			}

			// phpcs:ignore WordPress.Security.NonceVerification.Missing -- verified in should_save().
			$value = $this->sanitize_field( $input, sanitize_text_field( wp_unslash( (string) $_POST[ $input ] ) ) );

			if ( null === $value ) {
				continue;
			}

			if ( '' === $value ) {
				delete_post_meta( $post_id, $meta_key );
			} else {
				update_post_meta( $post_id, $meta_key, $value );
			}
		}

		Meta::fire_saved_action( $post_id );
	}

	/**
	 * Whether this save_post request is a metabox submission to act on.
	 *
	 * @param int $post_id Post ID.
	 * @return bool False for a missing or bad nonce, an autosave, a revision,
	 *              a user who cannot edit the post, or a post type GeoTagr is not on.
	 */
	private function should_save( int $post_id ): bool {
		// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized
		$nonce = isset( $_POST[ self::NONCE_FIELD ] ) ? wp_unslash( $_POST[ self::NONCE_FIELD ] ) : '';

		if ( ! wp_verify_nonce( $nonce, self::NONCE_ACTION ) ) {
			return false;
		}

		if ( defined( 'DOING_AUTOSAVE' ) && DOING_AUTOSAVE ) {
			return false;
		}

		// save_post also fires for the revision WordPress creates on save.
		if ( wp_is_post_revision( $post_id ) ) {
			return false;
		}

		if ( ! current_user_can( 'edit_post', $post_id ) ) {
			return false;
		}

		return in_array( get_post_type( $post_id ), Settings::allowed_post_types(), true );
	}

	/**
	 * Turn a submitted field into the value to store.
	 *
	 * @param string $input Form field name, a key of self::FIELDS.
	 * @param string $raw   Submitted value, already unslashed and sanitized as text.
	 * @return string|float|null The value to store, '' to delete the key, or
	 *                           null to leave the stored value alone (a
	 *                           coordinate that is out of range or not a number).
	 */
	private function sanitize_field( string $input, string $raw ): string|float|null {
		if ( ! isset( self::NUMERIC_LIMITS[ $input ] ) || '' === $raw ) {
			return $raw;
		}

		if ( ! is_numeric( $raw ) || abs( (float) $raw ) > self::NUMERIC_LIMITS[ $input ] ) {
			return null;
		}

		return (float) $raw;
	}
}
