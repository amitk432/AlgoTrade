import tseslint from "typescript-eslint";

export default tseslint.config(
  ...tseslint.configs.recommended,
  {
    ignores: [
      "node_modules/**",
      "reports/**",
      "artifacts/**",
      ".tmp-runs/**",
      "test-results/**",
      "playwright-report/**",
      "allure-results/**",
      "allure-report/**",
      "ui/node_modules/**",
    ],
  },
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
);
