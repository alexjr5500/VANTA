import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { stat, unlink } from "node:fs/promises";

const exec = promisify(execFile);
let activeConversions = 0;
export const PROFILE_CLIP_MAX_SECONDS = 3;

export function assertProfileClipMetadata(metadata: any): void {
  const streams = Array.isArray(metadata?.streams) ? metadata.streams : [];
  const videos = streams.filter((stream: any) => stream.codec_type === "video");
  const video = videos[0];
  if (videos.length !== 1 || video?.disposition?.attached_pic) throw new Error("Choose a supported video clip.");
  const durations = [metadata?.format?.duration, ...streams.map((stream: any) => stream.duration)]
    .map(Number).filter((duration: number) => Number.isFinite(duration) && duration > 0);
  if (!durations.length) throw new Error("Unable to verify profile clip duration.");
  if (Math.max(...durations) > PROFILE_CLIP_MAX_SECONDS) throw new Error("Profile and cover clips must be 3 seconds or shorter.");
  const width = Number(video.width), height = Number(video.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 4096 || height > 4096 || width * height > 8_847_360 ||
      Math.max(width / height, height / width) > 8) {
    throw new Error("Choose a video with supported dimensions.");
  }
}

/** Convert a bounded clip to an ordinary image URL understood by existing
 * avatar/cover renderers. No audio, video URLs, or database schema changes. */
export async function convertProfileClip(
  input: string, output: string, mime: string, kind: "avatar" | "banner", maxBytes: number,
): Promise<number> {
  if (activeConversions >= 2) throw new Error("Profile animation processing is busy. Please try again.");
  activeConversions += 1;
  const format = mime === "video/webm" ? "matroska" : "mov";
  const inputArgs = ["-protocol_whitelist", "file,pipe", "-f", format];
  try {
    const { stdout } = await exec(process.env.FFPROBE_PATH || "ffprobe", [
      "-v", "error", ...inputArgs, "-show_entries",
      "format=duration:stream=codec_type,duration,width,height:stream_disposition=attached_pic", "-of", "json", input,
    ], { timeout: 10000, maxBuffer: 128 * 1024 });
    assertProfileClipMetadata(JSON.parse(stdout));
    const dimensions = kind === "avatar" ? "384:384" : "768:256";
    await exec(process.env.FFMPEG_PATH || "ffmpeg", [
      "-nostdin", "-v", "error", "-xerror", ...inputArgs, "-threads", "2", "-i", input,
      "-an", "-sn", "-dn", "-t", "3", "-filter_complex_threads", "1",
      "-filter_complex", `[0:v:0]fps=12,scale=${dimensions}:force_original_aspect_ratio=increase,crop=${dimensions},setsar=1,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer`,
      "-frames:v", "36", "-loop", "0", "-f", "gif", output,
    ], { timeout: 20000, maxBuffer: 256 * 1024 });
    const { size } = await stat(output);
    if (size <= 0 || size > maxBytes) throw new Error("Animated photo exceeds the upload size limit.");
    return size;
  } catch (error) {
    await unlink(output).catch(() => undefined);
    if (error instanceof Error && /^(Choose a|Unable to verify|Profile and cover|Animated photo)/.test(error.message)) throw error;
    throw new Error("Unable to process this clip. Choose a supported video of 3 seconds or less.");
  } finally {
    activeConversions -= 1;
  }
}
