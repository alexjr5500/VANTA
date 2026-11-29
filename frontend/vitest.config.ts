import { defineConfig } from "vitest/config";
import path from "path";
import ts from "typescript";

export default defineConfig({
  // Next preserves JSX for its own compiler. Vitest needs runnable JSX for
  // server-rendered component tests; transform only TSX in the test pipeline.
  plugins: [{
    name: "vanta-test-tsx",
    enforce: "pre",
    transform(code, id) {
      if (!id.split("?")[0].endsWith(".tsx") || id.includes("/node_modules/")) return;
      const result = ts.transpileModule(code, {
        fileName: id.split("?")[0],
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, sourceMap: true },
      });
      return { code: result.outputText, map: result.sourceMapText ?? null };
    },
  }],
  test: {
    // Default to the `node` environment: the curated unit tests here (media URL
    // resolution, upload helpers) are pure logic. If a DOM is ever needed,
    // install jsdom and switch this to "jsdom" (or annotate the file with
    // `// @vitest-environment jsdom`).
    environment: "node",
    // The default thread pool hangs under Node ≥20 on Windows, so fork each
    // test file in a subprocess (also isolates files from each other).
    pool: "forks",
    globals: true,
    setupFiles: ["./src/__tests__/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.d.ts",
        "src/**/*.test.{ts,tsx}",
        "src/**/*.spec.{ts,tsx}",
        "src/__tests__/**",
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 70,
        statements: 80,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});