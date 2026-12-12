/**
 * Babel plugin for the Jest run only: replaces `import.meta.url` with a
 * file URL for the module being compiled.
 *
 * The panel resolves Leaflet's marker images with
 * `new URL( path, import.meta.url )`, which webpack rewrites at build time.
 * Jest compiles to CommonJS, where `import.meta` is a syntax error, so the
 * panel could not be loaded under test without this.
 */
module.exports = ( { types: t } ) => ( {
	visitor: {
		MetaProperty( path, state ) {
			if ( path.node.meta.name !== 'import' ) {
				return;
			}
			const url = new URL( `file://${ state.filename }` ).href;
			path.replaceWith( t.objectExpression( [
				t.objectProperty( t.identifier( 'url' ), t.stringLiteral( url ) ),
			] ) );
		},
	},
} );
