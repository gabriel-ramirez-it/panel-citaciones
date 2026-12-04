// Revisión de código: npm run lint
import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";

export default [
  { ignores: ["public/app.js", "public/vendor/**", "node_modules/**", "original/**", "datos/**", ".verificacion/**", "canal/versiones/**", "fuente/build-css.mjs", "fuente/react-entry.js", "**/*.d.ts"] }, // los .d.ts los revisa TypeScript (npm run tipos)
  js.configs.recommended,
  {
    rules: {
      "no-unused-vars": ["warn", { args: "none", caughtErrors: "none", varsIgnorePattern: "^_" }],
      "no-empty": ["warn", { allowEmptyCatch: true }],
      "no-useless-escape": "warn",
      "no-control-regex": "off",
      "no-misleading-character-class": "off",
    },
  },
  // panel (navegador, React global)
  {
    files: ["fuente/**/*.{js,jsx,ts,tsx}"],
    ignores: ["fuente/build.mjs"],
    plugins: { react },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, React: "readonly", ReactDOM: "readonly" },
    },
    settings: { react: { version: "18.3" } },
    rules: {
      "react/jsx-uses-vars": "error",
      "react/jsx-no-undef": ["error", { allowGlobals: true }],
      "react/jsx-key": "warn",
      "react/no-unknown-property": "warn",
    },
  },
  // el motor de citación no puede usar el navegador: tiene que poder correr en Node (pruebas) y en el servidor
  {
    files: ["fuente/dominio/**"],
    languageOptions: { globals: { console: "readonly" } },
    rules: {
      "no-restricted-globals": ["error", "window", "document", "localStorage", "React", "fetch"],
      "no-restricted-imports": ["error", { patterns: ["../pantallas/*", "../marco/*"] }],
    },
  },
  // página de ingreso (navegador, sin módulos)
  {
    files: ["public/login.js"],
    languageOptions: { sourceType: "script", globals: { ...globals.browser } },
  },
  // servidor, herramientas y pruebas (Node)
  {
    files: ["server.js", "servidor/**/*.js", "canal/**/*.mjs", "herramientas/**/*.mjs", "tests/**/*.js", "fuente/build.mjs", "eslint.config.js"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.node } },
  },
];
