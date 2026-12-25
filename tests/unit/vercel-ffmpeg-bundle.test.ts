import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { staticBinaryRelPath } from "@/lib/server/config";

/**
 * Vercel 배포에서 녹음 분석·오디오 추출이 'FFmpeg 연결 필요'로 실패하지 않도록,
 * API 함수에 FFmpeg·FFprobe 정적 바이너리가 실리는지 설정으로 확인한다.
 * (config.ts 는 패키지를 변수로 require 해서 빌드의 파일 추적이 스스로 찾지 못한다.)
 */
describe("Vercel 함수의 FFmpeg 정적 바이너리", () => {
  const includes = nextConfig.outputFileTracingIncludes ?? {};
  const apiGlobs = includes["/api/**/*"] ?? [];

  it("모든 API 라우트에 ffmpeg 와 리눅스 x64 ffprobe 를 넣는다", () => {
    expect(apiGlobs).toContain(`./node_modules/ffmpeg-static/${staticBinaryRelPath("ffmpeg-static", "linux", "x64")}`);
    expect(apiGlobs).toContain(`./node_modules/ffprobe-static/${staticBinaryRelPath("ffprobe-static", "linux", "x64")}`);
    // 패키지 해석(require)이 되도록 진입 파일도 함께
    expect(apiGlobs).toEqual(expect.arrayContaining(["./node_modules/ffmpeg-static/index.js", "./node_modules/ffprobe-static/index.js"]));
  });

  it("다른 플랫폼 바이너리는 넣지 않는다 (함수 크기 250MB 한도)", () => {
    expect(apiGlobs.some((g) => /darwin|win32|ia32|\*\*/.test(g))).toBe(false);
  });

  it("넣기로 한 파일이 설치된 패키지에 실제로 있다", () => {
    for (const glob of apiGlobs) {
      expect(fs.existsSync(path.resolve(process.cwd(), glob)), glob).toBe(true);
    }
  });

  it("npm 이 ffmpeg-static 의 설치 스크립트(리눅스 바이너리 내려받기)를 막지 않는다", () => {
    // npm 12 부터 의존성 설치 스크립트는 package.json allowScripts 에 버전과 함께 승인해야 실행된다.
    // 승인이 빠지면 Vercel 빌드에 ffmpeg 바이너리가 없어 배포에서 녹음 분석이 실패한다.
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "package.json"), "utf8")) as { allowScripts?: Record<string, boolean> };
    for (const name of ["ffmpeg-static", "better-sqlite3"]) {
      const installed = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "node_modules", name, "package.json"), "utf8")) as { version: string };
      expect(pkg.allowScripts?.[`${name}@${installed.version}`], `${name}@${installed.version}`).toBe(true);
    }
  });

  it("런타임이 찾는 자리와 넣는 자리가 같다", () => {
    expect(staticBinaryRelPath("ffmpeg-static", "linux", "x64")).toBe("ffmpeg");
    expect(staticBinaryRelPath("ffprobe-static", "linux", "x64")).toBe(path.join("bin", "linux", "x64", "ffprobe"));
    expect(staticBinaryRelPath("ffmpeg-static", "win32", "x64")).toBe("ffmpeg.exe");
  });
});
