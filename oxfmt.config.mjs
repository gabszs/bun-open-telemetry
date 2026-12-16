import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
	extends: [ultracite],
	ignorePatterns: [
		...ultracite.ignorePatterns,
		"**/dist/**",
		"**/src/routeTree.gen.ts",
		"**/src/db/migrations/meta/**",
	],
	sortImports: {
		groups: [
			"type-import",
			["value-builtin", "value-external"],
			"type-internal",
			"value-internal",
			["type-parent", "type-sibling", "type-index"],
			["value-parent", "value-sibling", "value-index"],
			"unknown",
		],
	},
	tabWidth: 4,
	useTabs: true,
});
