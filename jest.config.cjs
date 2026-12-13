/**
 * Jest configuration.
 *
 * `@wordpress/scripts` 36 moved test-unit-js to Vitest and stopped shipping
 * Jest defaults, and `@wordpress/jest-preset-default` is retired and marked
 * deprecated on npm. The settings this suite needs from that preset are
 * inlined here instead: a jsdom environment, the *.test.js match, stylesheet imports mapped to an
 * empty module, and the WordPress Babel preset through babel-jest.
 */
module.exports = {
	testEnvironment: 'jsdom',
	// Unit tests only: Playwright owns tests/e2e/*.spec.js.
	testMatch: [ '**/?(*.)test.[jt]s?(x)' ],
	// .claude/ holds the desktop app's git worktrees: other checkouts' tests.
	testPathIgnorePatterns: [ '/node_modules/', '<rootDir>/vendor/', '<rootDir>/.claude/' ],
	moduleNameMapper: {
		'\\.(scss|css)$': '<rootDir>/tests/js/style-mock.js',
	},
	transform: {
		'\\.[jt]sx?$': [
			'babel-jest',
			{
				presets: [ '@wordpress/babel-preset-default' ],
				plugins: [ require.resolve( './tests/js/babel-import-meta.cjs' ) ],
			},
		],
	},
};
