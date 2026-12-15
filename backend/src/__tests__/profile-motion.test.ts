import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { assertProfileClipMetadata, convertProfileClip } from "../services/profile-motion.service";

const metadata = (duration: unknown, width = 640, height = 360) => ({
  format: { duration },
  streams: [{ codec_type: "video", width, height, disposition: { attached_pic: 0 } }],
});

describe("animated personal profile media", () => {
  test("accepts three seconds and rejects longer, unverifiable or oversized clips", () => {
    expect(() => assertProfileClipMetadata(metadata("3.000000"))).not.toThrow();
    expect(() => assertProfileClipMetadata(metadata("3.01"))).toThrow("3-second segment");
    expect(() => assertProfileClipMetadata(metadata(undefined))).toThrow("duration");
    expect(() => assertProfileClipMetadata(metadata("2", 8000, 8000))).toThrow("dimensions");
    expect(() => assertProfileClipMetadata({ format: { duration: 2 }, streams: [{ codec_type: "audio" }] })).toThrow("supported video");
  });

  test("does not trust a shorter container duration over a longer track", () => {
    const fixture = metadata("2");
    expect(() => assertProfileClipMetadata({ ...fixture, streams: [{ ...fixture.streams[0], duration: "4" }] })).toThrow("3-second segment");
  });

  test("accepts only a finite selected segment within a bounded source", () => {
    expect(assertProfileClipMetadata(metadata("20"), { start: "8.25", end: "11.25" })).toEqual({ start: 8.25, end: 11.25 });
    for (const range of [
      { start: "-1", end: "2" }, { start: "5", end: "8.01" }, { start: "19", end: "22" },
      { start: "Infinity", end: "3" }, { start: "2", end: undefined }, { start: ["1"], end: "4" },
    ]) expect(() => assertProfileClipMetadata(metadata("20"), range)).toThrow("valid video segment");
    expect(() => assertProfileClipMetadata(metadata("601"), { start: "0", end: "3" })).toThrow("10 minutes");
  });

  const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
  const ffprobe = process.env.FFPROBE_PATH || "ffprobe";
  const installed = [ffmpeg, ffprobe].every(bin => spawnSync(bin, ["-version"], { timeout: 3000 }).status === 0);
  const run = installed ? test : test.skip;
  run("encodes real silent looping GIFs in avatar and cover dimensions and rejects a longer clip", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vanta-profile-motion-"));
    try {
      const source = join(dir, "short.mp4");
      const long = join(dir, "long.mp4");
      for (const [file, duration] of [[source, "3"], [long, "4"]]) {
        expect(spawnSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=12", "-t", duration, "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", file], { timeout: 20000 }).status).toBe(0);
      }
      for (const [kind, width, height] of [["avatar", 384, 384], ["banner", 768, 256]] as const) {
        const output = join(dir, kind + ".gif");
        expect(await convertProfileClip(source, output, "video/mp4", kind, 5 * 1024 * 1024)).toBeGreaterThan(0);
        const data = readFileSync(output);
        expect(data.subarray(0, 6).toString()).toBe("GIF89a");
        expect(data.readUInt16LE(6)).toBe(width);
        expect(data.readUInt16LE(8)).toBe(height);
        expect(data.includes(Buffer.from("NETSCAPE2.0"))).toBe(true);
      }
      const rejected = join(dir, "rejected.gif");
      await expect(convertProfileClip(long, rejected, "video/mp4", "avatar", 5 * 1024 * 1024)).rejects.toThrow("3-second segment");
      expect(existsSync(rejected)).toBe(false);
      const selected = join(dir, "selected.gif");
      await expect(convertProfileClip(long, selected, "video/mp4", "avatar", 5 * 1024 * 1024, { start: 1, end: 4 })).resolves.toBeGreaterThan(0);
      const result = spawnSync(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "json", selected], { encoding: "utf8" });
      expect(result.status).toBe(0);
      expect(Number(JSON.parse(result.stdout).format.duration)).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 90000);

  run("uses the chosen time rather than always converting the beginning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vanta-profile-offset-"));
    try {
      const source = join(dir, "colors.mp4");
      const fixture = spawnSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=red:s=160x160:r=10:d=3", "-f", "lavfi", "-i", "color=blue:s=160x160:r=10:d=3", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-c:v", "libx264", "-threads", "2", "-pix_fmt", "yuv420p", source], { timeout: 20000 });
      expect(fixture.status).toBe(0);
      const output = join(dir, "selected.gif");
      await convertProfileClip(source, output, "video/mp4", "banner", 10 * 1024 * 1024, { start: 3, end: 6 });
      const pixel = spawnSync(ffmpeg, ["-v", "error", "-i", output, "-vf", "scale=1:1", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "pipe:1"], { timeout: 10000 });
      expect(pixel.status).toBe(0);
      expect(pixel.stdout[2]).toBeGreaterThan(180);
      expect(pixel.stdout[0]).toBeLessThan(50);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 90000);
});
