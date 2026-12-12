<?php
/**
 * Admin settings page — post type selection and taxonomy visibility.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Registers the Settings › GeoTagr admin page and the geotagr_settings option.
 */
class Settings {

	private const OPTION  = 'geotagr_settings';
	private const PAGE    = 'geotagr-settings';
	private const SECTION = 'geotagr_main';

	/**
	 * Option flag set when rewrite rules need flushing on the next admin load.
	 */
	public const FLUSH_FLAG = 'geotagr_flush_rewrite';

	/**
	 * Geocoding providers that accept an API key.
	 *
	 * @var string[]
	 */
	private const KEYED_PROVIDERS = array( 'google', 'mapbox' );

	/**
	 * Valid rest_location_visibility values (see Meta::gate_rest_response()).
	 *
	 * @var string[]
	 */
	public const VISIBILITY_MODES = Meta::VISIBILITY_MODES;

	/**
	 * Defaults used when the option has never been saved.
	 *
	 * @var array{allowed_post_types: string[], taxonomy_public: bool, rest_location_visibility: string, geocoding_provider: string, geocoding_api_key: string}
	 */
	private const DEFAULTS = array(
		'allowed_post_types'       => array( 'post' ),
		'taxonomy_public'          => false,
		'rest_location_visibility' => 'private',
		'geocoding_provider'       => 'nominatim',
		'geocoding_api_key'        => '',
	);

	/**
	 * Hook suffix of the settings page, used to scope asset loading.
	 *
	 * @var string
	 */
	private string $hook_suffix = '';

	/**
	 * Markup allowed in the key instructions: external_link() anchors.
	 *
	 * @var array<string, array<string, array<never, never>>>
	 */
	private const EXTERNAL_LINK_KSES = array(
		'a'    => array(
			'href'   => array(),
			'target' => array(),
			'rel'    => array(),
		),
		'span' => array( 'class' => array() ),
	);

	/**
	 * Register the admin page and settings fields.
	 */
	public function register(): void {
		$this->hook_suffix = (string) add_options_page(
			__( 'GeoTagr Settings', 'geotagr' ),
			__( 'GeoTagr', 'geotagr' ),
			'manage_options',
			self::PAGE,
			array( $this, 'render_page' )
		);

		register_setting(
			self::PAGE,
			self::OPTION,
			array(
				'sanitize_callback' => array( $this, 'sanitize' ),
				'default'           => self::DEFAULTS,
			)
		);

		add_settings_section(
			self::SECTION,
			'',
			'__return_false',
			self::PAGE
		);

		add_settings_field(
			'allowed_post_types',
			__( 'Enable GeoTagr on', 'geotagr' ),
			array( $this, 'render_post_types_field' ),
			self::PAGE,
			self::SECTION
		);

		add_settings_field(
			'taxonomy_public',
			__( 'Location taxonomy', 'geotagr' ),
			array( $this, 'render_taxonomy_public_field' ),
			self::PAGE,
			self::SECTION
		);

		add_settings_field(
			'rest_location_visibility',
			__( 'Public API visibility', 'geotagr' ),
			array( $this, 'render_rest_visibility_field' ),
			self::PAGE,
			self::SECTION,
			array( 'label_for' => 'geotagr-rest-visibility' )
		);

		add_settings_field(
			'geocoding_provider',
			__( 'Geocoding provider', 'geotagr' ),
			array( $this, 'render_provider_field' ),
			self::PAGE,
			self::SECTION,
			array( 'label_for' => 'geotagr-provider' )
		);

		add_settings_field(
			'geocoding_api_key',
			__( 'API key', 'geotagr' ),
			array( $this, 'render_api_key_field' ),
			self::PAGE,
			self::SECTION,
			array( 'label_for' => 'geotagr-api-key' )
		);
	}

	/**
	 * Prepend a Settings link to the plugin's row on the Plugins screen.
	 *
	 * Hooked to plugin_action_links_{basename}. The link appears before the
	 * Deactivate link, matching core's convention for plugin settings links.
	 *
	 * @param string[] $links Existing action links.
	 * @return string[]
	 */
	public static function add_action_links( array $links ): array {
		if ( ! current_user_can( 'manage_options' ) ) {
			return $links;
		}

		$settings_link = sprintf(
			'<a href="%s">%s</a>',
			esc_url( admin_url( 'options-general.php?page=' . self::PAGE ) ),
			esc_html__( 'Settings', 'geotagr' )
		);

		array_unshift( $links, $settings_link );

		return $links;
	}

	/**
	 * Enqueue the settings page script and styles on that page only.
	 *
	 * @param string $hook Current admin page hook suffix.
	 */
	public function enqueue_assets( string $hook ): void {
		if ( '' === $this->hook_suffix || $hook !== $this->hook_suffix ) {
			return;
		}

		$asset = Assets::register_script( 'geo-tagr-settings', 'settings' );
		if ( null === $asset ) {
			return;
		}

		wp_enqueue_script( 'geo-tagr-settings' );
		wp_enqueue_style(
			'geo-tagr-settings',
			GEOTAGR_PLUGIN_URL . 'build/settings.css',
			array(),
			$asset['version']
		);
	}

	/**
	 * Build an external link that announces it opens in a new tab.
	 *
	 * @param string $url  Destination URL.
	 * @param string $text Link text.
	 * @return string Escaped anchor markup.
	 */
	private static function external_link( string $url, string $text ): string {
		return sprintf(
			'<a href="%1$s" target="_blank" rel="noopener">%2$s<span class="screen-reader-text"> %3$s</span></a>',
			esc_url( $url ),
			esc_html( $text ),
			esc_html__( '(opens in a new tab)', 'geotagr' )
		);
	}

	/**
	 * Register suggested privacy policy text (Settings › Privacy › Policy Guide).
	 */
	public static function add_privacy_policy_content(): void {
		if ( ! function_exists( 'wp_add_privacy_policy_content' ) ) {
			return;
		}

		$content  = '<p class="privacy-policy-tutorial">' . esc_html__( 'GeoTagr attaches a location to posts. Review this text and adjust it for the geocoding provider you use.', 'geotagr' ) . '</p>';
		$content .= '<p>' . esc_html__( 'For posts that have been tagged with a location, this site stores latitude and longitude coordinates, a place name, and a formatted address with the post. These values may be visible to anyone who can read the post and are available through the site\'s REST API. A location term containing the same coordinates is also created for grouping posts by place.', 'geotagr' ) . '</p>';
		$content .= '<p>' . esc_html__( 'When an editor looks up a location, the address or coordinates they enter are sent to a third-party geocoding service, which also receives the editor\'s IP address when called from the browser. Depending on configuration this is OpenStreetMap Nominatim (openstreetmap.org), Mapbox (mapbox.com), or Google Maps Platform (google.com); the Google service is called from this server rather than the browser. The editor\'s map preview loads map tiles from OpenStreetMap, which receives the editor\'s IP address. No visitor data is sent to these services.', 'geotagr' ) . '</p>';

		wp_add_privacy_policy_content( __( 'GeoTagr', 'geotagr' ), wp_kses_post( $content ) );
	}

	/**
	 * Flag a rewrite flush when the taxonomy visibility changes.
	 *
	 * Hooked to add_option_/update_option_geotagr_settings. The flush itself
	 * runs on the next admin request after the taxonomy has been re-registered.
	 *
	 * @param mixed $old_value Previous option value (or the option name on add).
	 * @param mixed $new_value New option value.
	 */
	public static function schedule_flush_on_change( mixed $old_value, mixed $new_value ): void {
		$was = is_array( $old_value ) && ! empty( $old_value['taxonomy_public'] );
		$now = is_array( $new_value ) && ! empty( $new_value['taxonomy_public'] );

		if ( $was !== $now ) {
			update_option( self::FLUSH_FLAG, 1 );
		}
	}

	/**
	 * Flush rewrite rules once if a change has been flagged.
	 *
	 * Runs on init after the taxonomy is registered, admin requests only.
	 */
	public static function maybe_flush_rewrite_rules(): void {
		if ( ! is_admin() || ! get_option( self::FLUSH_FLAG ) ) {
			return;
		}

		delete_option( self::FLUSH_FLAG );
		flush_rewrite_rules();
	}

	/**
	 * Read a single value from the saved option, falling back to the default.
	 *
	 * @param string $key      Option key (`allowed_post_types` or `taxonomy_public`).
	 * @param mixed  $fallback Value to return when the key is absent.
	 * @return mixed
	 */
	public static function get( string $key, mixed $fallback = null ): mixed {
		$option = get_option( self::OPTION, array() );

		if ( isset( $option[ $key ] ) ) {
			return $option[ $key ];
		}

		return array_key_exists( $key, self::DEFAULTS ) ? self::DEFAULTS[ $key ] : $fallback;
	}

	/**
	 * Whether a geocoding API key is saved.
	 *
	 * @return bool
	 */
	public static function has_api_key(): bool {
		return '' !== (string) self::get( 'geocoding_api_key' );
	}

	/**
	 * The geocoding provider a caller should actually use.
	 *
	 * A keyed provider without a saved key falls back to Nominatim, as does
	 * Mapbox for a caller that cannot call it. src/geocoding.js config()
	 * makes the same choice in the browser.
	 *
	 * @param bool $supports_mapbox Whether the caller can call Mapbox directly.
	 * @return string 'nominatim', 'google' or 'mapbox'.
	 */
	public static function effective_provider( bool $supports_mapbox = true ): string {
		$provider = (string) self::get( 'geocoding_provider' );
		$usable   = in_array( $provider, self::KEYED_PROVIDERS, true )
			&& self::has_api_key()
			&& ( $supports_mapbox || 'mapbox' !== $provider );

		return $usable ? $provider : 'nominatim';
	}

	/**
	 * Post types GeoTagr is enabled on.
	 *
	 * @return string[] The saved post types, as filtered by geo_tagr_allowed_post_types.
	 */
	public static function allowed_post_types(): array {
		/**
		 * Filters the post types GeoTagr adds location fields to.
		 *
		 * GeoTagr hooks this itself to return the saved setting.
		 *
		 * @param string[] $post_types Post type names. Default array( 'post' ).
		 */
		return (array) apply_filters( 'geo_tagr_allowed_post_types', array( 'post' ) );
	}

	/**
	 * Render the settings page.
	 */
	public function render_page(): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		?>
		<div class="wrap">
			<h1><?php echo esc_html( get_admin_page_title() ); ?></h1>
			<form method="post" action="options.php">
				<?php
				settings_fields( self::PAGE );
				do_settings_sections( self::PAGE );
				submit_button();
				?>
			</form>
		</div>
		<?php
	}

	/**
	 * Render the post types checkboxes field.
	 */
	public function render_post_types_field(): void {
		$saved = self::get( 'allowed_post_types' );
		$types = get_post_types( array( 'public' => true ), 'objects' );
		unset( $types['attachment'] );

		echo '<fieldset><legend class="screen-reader-text">' . esc_html__( 'Enable GeoTagr on', 'geotagr' ) . '</legend>';

		foreach ( $types as $type ) {
			$checked = in_array( $type->name, (array) $saved, true );
			printf(
				'<label class="geotagr-post-type-option"><input type="checkbox" name="%s[allowed_post_types][]" value="%s"%s> %s</label>',
				esc_attr( self::OPTION ),
				esc_attr( $type->name ),
				checked( $checked, true, false ),
				esc_html( $type->label )
			);
		}

		echo '</fieldset>';
		echo '<p class="description">' . esc_html__( 'GeoTagr metabox and block editor panel will appear on the selected post types.', 'geotagr' ) . '</p>';
	}

	/**
	 * Render the taxonomy visibility checkbox field.
	 */
	public function render_taxonomy_public_field(): void {
		$checked = self::get( 'taxonomy_public' );
		printf(
			'<label><input type="checkbox" name="%s[taxonomy_public]" value="1"%s> %s</label>',
			esc_attr( self::OPTION ),
			checked( $checked, true, false ),
			esc_html__( 'Make the location taxonomy public', 'geotagr' )
		);
		echo '<p class="description">' . esc_html__( 'Exposes geo_tagr_location in the admin UI, nav menus, front-end queries, and the REST API. Useful if you want to build location archives or use the taxonomy in your theme.', 'geotagr' ) . '</p>';
		echo '<p class="description">' . esc_html__( 'Note: public terms expose the coordinates of published posts to about 11 m through the term slug. Terms are only created for published posts and are named after the place, or the slug when there is no place name; a term named after a street address by an earlier version keeps that name until one of its posts is saved again. The visibility setting below does not cover terms.', 'geotagr' ) . '</p>';
	}

	/**
	 * Render the REST visibility select field.
	 */
	public function render_rest_visibility_field(): void {
		$saved   = self::get( 'rest_location_visibility' );
		$options = array(
			'private' => __( 'Private — editors only (default)', 'geotagr' ),
			'rounded' => __( 'Rounded — coordinates to 3 decimals (about 110 m), no address', 'geotagr' ),
			'exact'   => __( 'Exact — coordinates and address as stored', 'geotagr' ),
		);

		printf( '<select id="geotagr-rest-visibility" name="%s[rest_location_visibility]" aria-describedby="geotagr-rest-visibility-description">', esc_attr( self::OPTION ) );
		self::render_options( $options, (string) $saved );
		echo '</select>';
		echo '<p class="description" id="geotagr-rest-visibility-description">' . esc_html__( 'What visitors and other sites without an editor login receive for latitude, longitude, and address through the REST API. Logged-in users who can edit posts always receive stored values. The place name is always public and can be a precise business or building name.', 'geotagr' ) . '</p>';
	}

	/**
	 * Render the geocoding provider select field.
	 */
	public function render_provider_field(): void {
		$saved   = self::get( 'geocoding_provider' );
		$options = array(
			'nominatim' => __( 'Nominatim (OpenStreetMap, no key required)', 'geotagr' ),
			'google'    => __( 'Google Maps Geocoding API', 'geotagr' ),
			'mapbox'    => __( 'Mapbox Geocoding API', 'geotagr' ),
		);

		printf( '<select id="geotagr-provider" name="%s[geocoding_provider]">', esc_attr( self::OPTION ) );
		self::render_options( $options, (string) $saved );
		echo '</select>';
		echo '<p class="description">' . esc_html__( 'Google and Mapbox provide better coverage and POI name lookup but require an API key.', 'geotagr' ) . '</p>';
	}

	/**
	 * Render the API key text field with per-provider instructions.
	 */
	public function render_api_key_field(): void {
		$saved = self::get( 'geocoding_api_key' );
		echo '<div class="geotagr-api-key-field">';
		printf(
			'<input type="password" id="geotagr-api-key" name="%s[geocoding_api_key]" value="%s" class="regular-text" autocomplete="off" spellcheck="false" aria-describedby="geotagr-api-key-description">',
			esc_attr( self::OPTION ),
			esc_attr( $saved )
		);
		printf(
			'<button type="button" class="button geotagr-api-key-toggle" aria-controls="geotagr-api-key" aria-label="%s">%s</button>',
			esc_attr__( 'Show API key', 'geotagr' ),
			esc_html__( 'Show', 'geotagr' )
		);
		echo '</div>';
		?>
		<p class="description" id="geotagr-api-key-description">
			<?php esc_html_e( 'Required when using Google or Mapbox. Stored in plain text; a Mapbox token is also sent to the browser for editors. Restrict a Google key to your server\'s IP address; restrict a Mapbox token to your site\'s URL.', 'geotagr' ); ?>
		</p>

		<?php
		self::render_google_key_instructions();
		self::render_mapbox_key_instructions();
	}

	/**
	 * Render the steps for creating a Google Maps API key, hidden until Google is selected.
	 */
	private static function render_google_key_instructions(): void {
		?>
		<div id="geotagr-key-instructions-google" class="geotagr-key-instructions" hidden>
			<strong><?php esc_html_e( 'Getting a Google Maps API key:', 'geotagr' ); ?></strong>
			<ol>
				<li>
				<?php
				echo wp_kses(
					sprintf(
						/* translators: %s: link to the Google Cloud Console. */
						__( 'Go to the %s and create or select a project.', 'geotagr' ),
						self::external_link( 'https://console.cloud.google.com/', __( 'Google Cloud Console', 'geotagr' ) )
					),
					self::EXTERNAL_LINK_KSES
				);
				?>
				</li>
				<li><?php esc_html_e( 'Enable the Places API (New) (for name lookup) and Geocoding API (for address lookup) under APIs & Services › Library.', 'geotagr' ); ?></li>
				<li>
				<?php
				echo wp_kses(
					sprintf(
						/* translators: %s: link to the Google Cloud credentials page. */
						__( 'Create a key under %s.', 'geotagr' ),
						self::external_link( 'https://console.cloud.google.com/apis/credentials', __( 'APIs & Services › Credentials', 'geotagr' ) )
					),
					self::EXTERNAL_LINK_KSES
				);
				?>
				</li>
				<li><?php esc_html_e( 'Under Application restrictions, choose IP addresses and add your web server\'s outbound IP address. GeoTagr calls Google from the server, so an HTTP referrer restriction would block every request.', 'geotagr' ); ?></li>
				<li><?php esc_html_e( 'Under API restrictions, choose Restrict key and select only Places API (New) and Geocoding API.', 'geotagr' ); ?></li>
			</ol>
		</div>

		<?php
	}

	/**
	 * Render the steps for creating a Mapbox access token, hidden until Mapbox is selected.
	 */
	private static function render_mapbox_key_instructions(): void {
		?>
		<div id="geotagr-key-instructions-mapbox" class="geotagr-key-instructions" hidden>
			<strong><?php esc_html_e( 'Getting a Mapbox access token:', 'geotagr' ); ?></strong>
			<ol>
				<li>
				<?php
				echo wp_kses(
					sprintf(
						/* translators: %s: link to mapbox.com. */
						__( 'Sign up or log in at %s.', 'geotagr' ),
						self::external_link( 'https://account.mapbox.com/', 'mapbox.com' )
					),
					self::EXTERNAL_LINK_KSES
				);
				?>
				</li>
				<li>
				<?php
				echo wp_kses(
					sprintf(
						/* translators: %s: link to the Mapbox access tokens page. */
						__( 'Go to %s and click "Create a token".', 'geotagr' ),
						self::external_link( 'https://account.mapbox.com/access-tokens/', __( 'Access Tokens', 'geotagr' ) )
					),
					self::EXTERNAL_LINK_KSES
				);
				?>
				</li>
				<li><?php esc_html_e( 'Under "Token restrictions", add your site\'s URL to the Allowed URLs list.', 'geotagr' ); ?></li>
				<li><?php esc_html_e( 'The default public token works for geocoding. Mapbox no longer returns place names from the Geocoding API, so only the address is filled in.', 'geotagr' ); ?></li>
			</ol>
		</div>
		<?php
	}

	/**
	 * Print <option> elements for a select, marking the saved value selected.
	 *
	 * @param array<string, string> $options Option value => translated label.
	 * @param string                $saved   Saved value.
	 */
	private static function render_options( array $options, string $saved ): void {
		foreach ( $options as $value => $label ) {
			printf(
				'<option value="%s"%s>%s</option>',
				esc_attr( $value ),
				selected( $saved, $value, false ),
				esc_html( $label )
			);
		}
	}

	/**
	 * Sanitize and validate the incoming settings array.
	 *
	 * @param mixed $input Raw POST input.
	 * @return array{allowed_post_types: string[], taxonomy_public: bool, rest_location_visibility: string, geocoding_provider: string, geocoding_api_key: string}
	 */
	public function sanitize( mixed $input ): array {
		$input = is_array( $input ) ? $input : array();

		// Validate post types against those actually registered.
		$valid_types   = array_keys( get_post_types( array( 'public' => true ) ) );
		$submitted     = isset( $input['allowed_post_types'] ) ? (array) $input['allowed_post_types'] : array();
		$allowed_types = array_values( array_intersect( $submitted, $valid_types ) );

		// An unchecked checkbox sends nothing — treat absence as false.
		$taxonomy_public = ! empty( $input['taxonomy_public'] );

		// Validate visibility against the known modes; fall back to private.
		$submitted_vis            = isset( $input['rest_location_visibility'] ) ? (string) $input['rest_location_visibility'] : 'private';
		$rest_location_visibility = in_array( $submitted_vis, self::VISIBILITY_MODES, true ) ? $submitted_vis : 'private';

		// Validate provider against known list; fall back to nominatim.
		$valid_providers    = array_merge( array( 'nominatim' ), self::KEYED_PROVIDERS );
		$submitted_prov     = isset( $input['geocoding_provider'] ) ? (string) $input['geocoding_provider'] : 'nominatim';
		$geocoding_provider = in_array( $submitted_prov, $valid_providers, true ) ? $submitted_prov : 'nominatim';

		$geocoding_api_key = sanitize_text_field( $input['geocoding_api_key'] ?? '' );

		return array(
			'allowed_post_types'       => $allowed_types,
			'taxonomy_public'          => $taxonomy_public,
			'rest_location_visibility' => $rest_location_visibility,
			'geocoding_provider'       => $geocoding_provider,
			'geocoding_api_key'        => $geocoding_api_key,
		);
	}
}
