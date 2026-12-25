import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Blob 모드에서 폴더 경로를 지우면 그 아래 Blob 파일까지 지워야 한다.
 * Blob 에는 폴더가 없어서 'media/<projectId>' 키 하나만 지우면 원본·음성·내보낸 파일이 그대로 남는다(운영에서 실제로 남았던 결함).
 */
const { list, del } = vi.hoisted(() => ({ list: vi.fn(), del: vi.fn() }));
vi.mock("@vercel/blob", () => ({ list, del }));

describe("Blob 접두사 삭제", () => {
  const saved = process.env.BLOB_READ_WRITE_TOKEN;
  beforeEach(() => {
    list.mockReset();
    del.mockReset();
    process.env.BLOB_READ_WRITE_TOKEN = "test-token";
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = saved;
  });

  it("인터뷰 폴더를 지우면 그 아래 Blob 을 여러 쪽에 걸쳐 모두 지운다", async () => {
    list
      .mockResolvedValueOnce({ blobs: [{ url: "https://b/studio/media/pj_a/m1/original.webm" }, { url: "https://b/studio/media/pj_a/m1/audio.mp3" }], hasMore: true, cursor: "c2" })
      .mockResolvedValueOnce({ blobs: [{ url: "https://b/studio/media/pj_a/m2/original.mp4" }], hasMore: false });
    const { removeDataPath } = await import("@/lib/server/storage");
    await removeDataPath("media/pj_a");

    expect(del).toHaveBeenCalledWith("studio/media/pj_a", { token: "test-token" });
    expect(list).toHaveBeenNthCalledWith(1, { prefix: "studio/media/pj_a/", cursor: undefined, token: "test-token" });
    expect(list).toHaveBeenNthCalledWith(2, { prefix: "studio/media/pj_a/", cursor: "c2", token: "test-token" });
    expect(del).toHaveBeenCalledWith(["https://b/studio/media/pj_a/m1/original.webm", "https://b/studio/media/pj_a/m1/audio.mp3"], { token: "test-token" });
    expect(del).toHaveBeenCalledWith(["https://b/studio/media/pj_a/m2/original.mp4"], { token: "test-token" });
  });

  it("접두사는 '/' 로 끝나 이름이 겹치는 다른 인터뷰(pj_ab)는 건드리지 않는다", async () => {
    list.mockResolvedValue({ blobs: [], hasMore: false });
    const { removeDataPath } = await import("@/lib/server/storage");
    await removeDataPath("media/pj_a/");
    expect(list).toHaveBeenCalledWith({ prefix: "studio/media/pj_a/", cursor: undefined, token: "test-token" });
  });

  it("목록 조회가 실패해도 삭제 요청 자체는 실패로 끝나지 않는다", async () => {
    list.mockRejectedValue(new Error("network"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { removeDataPath } = await import("@/lib/server/storage");
    await expect(removeDataPath("exports/pj_a")).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("빈 경로·'/'·데이터 폴더 밖 경로는 지우지 않는다(저장소 전체가 접두사가 되지 않게)", async () => {
    list.mockResolvedValue({ blobs: [], hasMore: false });
    const { removeDataPath, removeTree } = await import("@/lib/server/storage");
    await removeDataPath("/");
    await removeDataPath("//");
    await removeDataPath("../outside");
    await removeTree("/");
    expect(list).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });

  it("removeTree 도 '<경로>/' 접두사로 지운다", async () => {
    list.mockResolvedValue({ blobs: [{ url: "https://b/studio/cache/stt/job_1/seg-0.wav" }], hasMore: false });
    const { removeTree } = await import("@/lib/server/storage");
    await removeTree("cache/stt/job_1");
    expect(list).toHaveBeenCalledWith({ prefix: "studio/cache/stt/job_1/", cursor: undefined, token: "test-token" });
    expect(del).toHaveBeenCalledWith(["https://b/studio/cache/stt/job_1/seg-0.wav"], { token: "test-token" });
  });

  it("Blob 토큰이 없으면(로컬 디스크 모드) Blob 을 부르지 않는다", async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;
    const { removeDataPath } = await import("@/lib/server/storage");
    await removeDataPath("media/pj_a");
    expect(list).not.toHaveBeenCalled();
    expect(del).not.toHaveBeenCalled();
  });
});
