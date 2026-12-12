<?php
/**
 * Settings › GeoTagr admin screen.
 *
 * @package GeoTagr
 */

declare(strict_types=1);

namespace GeoTagr;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Adds the Settings › GeoTagr page, renders its fields for the
 * geotagr_settings option, loads its assets, and links to it from the
 * Plugins screen. The option itself is Settings.
 */
class SettingsPage {

	/**
	 * Menu slug, and the page the settings section is added to.
	 */
	private const PAGE = Settings::OPTION_GROUP;

	/**
	 * Settings section the fields are added to.
	 */
	private const SECTION = 'geotagr_main';

	/**
	 * Markup allowed in the key instructions: external_link() anchors.
	 *
	 * @var array<string, array<string, array{}>>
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
	 * Hook suffix of the settings page, used to scope asset loading.
	 *
	 * @var string
	 */
	private string $hook_suffix = '';

	/**
	 * Add the Settings › GeoTagr page and its fields.
	 */
	public function register(): void {
		$this->hook_suffix = (string) add_options_page(
			__( 'GeoTagr Settings', 'geotagr' ),
			__( 'GeoTagr', 'geotagr' ),
			'manage_options',
			self::PAGE,
			array( $this, 'render_page' )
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
				settings_fields( Settings::OPTION_GROUP );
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
		$saved = Settings::get( 'allowed_post_types' );
		$types = get_post_types( array( 'public' => true ), 'objects' );
		unset( $types['attachment'] );

		echo '<fieldset><legend class="screen-reader-text">' . esc_html__( 'Enable GeoTagr on', 'geotagr' ) . '</legend>';

		foreach ( $types as $type ) {
			$checked = in_array( $type->name, (array) $saved, true );
			printf(
				'<label class="geotagr-post-type-option"><input type="checkbox" name="%s[allowed_post_types][]" value="%s"%s> %s</label>',
				esc_attr( Settings::OPTION ),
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
		$checked = Settings::get( 'taxonomy_public' );
		printf(
			'<label><input type="checkbox" name="%s[taxonomy_public]" value="1"%s> %s</label>',
			esc_attr( Settings::OPTION ),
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
		$saved   = Settings::get( 'rest_location_visibility' );
		$options = array(
			'private' => __( 'Private — editors only (default)', 'geotagr' ),
			'rounded' => __( 'Rounded — coordinates to 3 decimals (about 110 m), no address', 'geotagr' ),
			'exact'   => __( 'Exact — coordinates and address as stored', 'geotagr' ),
		);

		printf( '<select id="geotagr-rest-visibility" name="%s[rest_location_visibility]" aria-describedby="geotagr-rest-visibility-description">', esc_attr( Settings::OPTION ) );
		self::render_options( $options, (string) $saved );
		echo '</select>';
		echo '<p class="description" id="geotagr-rest-visibility-description">' . esc_html__( 'What visitors and other sites without an editor login receive for latitude, longitude, and address through the REST API. Logged-in users who can edit posts always receive stored values. The place name is always public and can be a precise business or building name.', 'geotagr' ) . '</p>';
	}

	/**
	 * Render the geocoding provider select field.
	 */
	public function render_provider_field(): void {
		$saved   = Settings::get( 'geocoding_provider' );
		$options = array(
			'nominatim' => __( 'Nominatim (OpenStreetMap, no key required)', 'geotagr' ),
			'google'    => __( 'Google Maps Geocoding API', 'geotagr' ),
			'mapbox'    => __( 'Mapbox Geocoding API', 'geotagr' ),
		);

		printf( '<select id="geotagr-provider" name="%s[geocoding_provider]">', esc_attr( Settings::OPTION ) );
		self::render_options( $options, (string) $saved );
		echo '</select>';
		echo '<p class="description">' . esc_html__( 'Google and Mapbox provide better coverage and POI name lookup but require an API key.', 'geotagr' ) . '</p>';
	}

	/**
	 * Render the API key text field with per-provider instructions.
	 */
	public function render_api_key_field(): void {
		$saved = Settings::get( 'geocoding_api_key' );
		echo '<div class="geotagr-api-key-field">';
		printf(
			'<input type="password" id="geotagr-api-key" name="%s[geocoding_api_key]" value="%s" class="regular-text" autocomplete="off" spellcheck="false" aria-describedby="geotagr-api-key-description">',
			esc_attr( Settings::OPTION ),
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
}
