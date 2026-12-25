import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // 계약 스텁·콜백에서 의도적으로 쓰지 않는 인자는 _ 로 시작
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" }],
    },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "stt-server/**", "data/**", "playwright-report/**", "test-results/**", ".brand-cache/**", ".claude/**", "tests/.tmp/**"]),
]);

export default eslintConfig;
