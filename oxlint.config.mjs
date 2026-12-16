import { defineConfig } from "oxlint";
export default defineConfig({
	categories: { correctness: "error", suspicious: "warn" },
	ignorePatterns: ["node_modules/**", "artifacts/**"],
	rules: {
		"eslint/no-underscore-dangle": "off",
		"eslint/no-unmodified-loop-condition": "off",
		"typescript/no-explicit-any": "error",
		"no-restricted-properties": [
			"error",
			{
				object: "z",
				property: "any",
				message: "Validate typed boundaries with a concrete schema.",
			},
		],
	},
});
