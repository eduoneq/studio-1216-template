import type { NextConfig } from "next";

/** pg 와 런타임 의존성. 워커의 `import "pg"` 가 /var/task/node_modules 에서 찾게 한다. */
function pgTraceGlobs(): string[] {
  const packages = [
    "pg",
    "pg-connection-string",
    "pg-int8",
    "pg-pool",
    "pg-protocol",
    "pg-types",
    "pgpass",
    "postgres-array",
    "postgres-bytea",
    "postgres-date",
    "postgres-interval",
    "split2",
    "xtend",
  ];
  return packages.flatMap((name) => [`./node_modules/${name}/**/*`, `./node_modules/${name}/*`]);
}

/**
 * Vercel 함수에 넣을 FFmpeg·FFprobe 정적 바이너리 (리눅스 x64 함수 기준).
 * config.ts 는 패키지 이름을 변수로 require 해서 빌드의 파일 추적이 바이너리를 찾지 못한다.
 * 여기서 직접 넣지 않으면 배포에서 녹음 분석·오디오 추출이 'FFmpeg 연결 필요'로 실패한다.
 * 다른 플랫폼 바이너리(ffprobe-static 의 darwin·win32 등)는 넣지 않아 함수 크기를 줄인다.
 */
const FFMPEG_TRACE_GLOBS: string[] = [
  "./node_modules/ffmpeg-static/package.json",
  "./node_modules/ffmpeg-static/index.js",
  "./node_modules/ffmpeg-static/ffmpeg",
  "./node_modules/ffprobe-static/package.json",
  "./node_modules/ffprobe-static/index.js",
  "./node_modules/ffprobe-static/bin/linux/x64/ffprobe",
];

const nextConfig: NextConfig = {
  // Next.js 16 defaults: Cache Components + Partial Prefetching.
  // All data in this app is dynamic (SQLite + background jobs); route handlers
  // call `connection()` through `apiRoute()` so nothing is prerendered with build-time data.
  cacheComponents: true,
  partialPrefetching: true,
  // Docker 배포: NEXT_OUTPUT=standalone → `.next/standalone/server.js` (로컬 `npm start` 는 일반 출력)
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  // Native / Node-only packages that must not be bundled.
  serverExternalPackages: ["better-sqlite3", "pg", "ffmpeg-static", "ffprobe-static", "@vercel/blob"],
  poweredByHeader: false,
  // Ship the SQL migrations and the Postgres client the worker imports by path.
  // pg 는 serverExternalPackages 라 번들되지 않고, 워커 파일은 트레이스 그래프 밖에 있다.
  outputFileTracingIncludes: {
    "/**": [
      "./drizzle/**/*",
      "./drizzle-pg/**/*",
      "./src/lib/db/pg-worker.mjs",
      ...pgTraceGlobs(),
    ],
    // 모든 API 요청이 응답 뒤 작업 실행기(after)를 깨우고, 작업이 FFmpeg 를 부른다
    "/api/**/*": FFMPEG_TRACE_GLOBS,
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async redirects() {
    return [{ source: "/pre", destination: "/interview", permanent: false }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};

export default nextConfig;
