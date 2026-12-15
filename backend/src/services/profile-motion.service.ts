import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { stat, unlink } from "node:fs/promises";

const exec = promisify(execFile);
let activeConversions = 0;
export const PROFILE_CLIP_MAX_SECONDS = 3;
export const PROFILE_CLIP_SOURCE_MAX_SECONDS = 600;

export type ProfileClipRange = { start: unknown; end: unknown };
type VerifiedRange = { start: number; end: number };

function numericTime(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return NaN;
}

/** Check the actual source and selection, not a client-reported duration.
 * Old clients without trim fields may still upload a whole <=3s clip. */
export function assertProfileClipMetadata(metadata: any, selection?: ProfileClipRange): VerifiedRange {
  const streams = Array.isArray(metadata?.streams) ? metadata.streams : [];
  const videos = streams.filter((stream: any) => stream.codec_type === "video");
  const video = videos[0];
  if (videos.length !== 1 || video?.disposition?.attached_pic) throw new Error("Choose a supported video clip.");
  const durations = [metadata?.format?.duration, ...streams.map((stream: any) => stream.duration)]
    .map(Number).filter((duration: number) => Number.isFinite(duration) && duration > 0);
  if (!durations.length) throw new Error("Unable to verify profile clip duration.");
  const duration = Math.max(...durations);
  if (duration > PROFILE_CLIP_SOURCE_MAX_SECONDS) throw new Error("Choose a video no longer than 10 minutes.");
  const width = Number(video.width), height = Number(video.height);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > 4096 || height > 4096 || width * height > 8_847_360 ||
      Math.max(width / height, height / width) > 8) {
    throw new Error("Choose a video with supported dimensions.");
  }
  if (selection?.start === undefined && selection?.end === undefined) {
    if (duration > PROFILE_CLIP_MAX_SECONDS) throw new Error("Select a 3-second segment in the video editor.");
    return { start: 0, end: duration };
  }
  const start = numericTime(selection?.start), requestedEnd = numericTime(selection?.end);
  if (!Number.isFinite(start) || !Number.isFinite(requestedEnd) || start < 0 || start >= duration ||
      requestedEnd <= start || requestedEnd - start > PROFILE_CLIP_MAX_SECONDS + 1e-8 ||
      requestedEnd > duration + 0.05) {
    throw new Error("Select a valid video segment of up to 3 seconds.");
  }
  const end = Math.min(requestedEnd, duration, start + PROFILE_CLIP_MAX_SECONDS);
  return { start, end };
}

/** Stage privately, accurately seek to the selected time, limit decoded frames
 * before palette generation, and persist only a silent looping image. */
export async function convertProfileClip(
  input: string, output: string, mime: string, kind: "avatar" | "banner", maxBytes: number,
  selection?: ProfileClipRange,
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
    const range = assertProfileClipMetadata(JSON.parse(stdout), selection);
    const length = range.end - range.start;
    const seconds = length.toFixed(6);
    const dimensions = kind === "avatar" ? "384:384" : "768:256";
    await exec(process.env.FFMPEG_PATH || "ffmpeg", [
      "-nostdin", "-v", "error", "-xerror", ...inputArgs, "-threads", "2",
      "-ss", range.start.toFixed(6), "-t", seconds, "-i", input,
      "-an", "-sn", "-dn", "-filter_complex_threads", "1",
      "-filter_complex", `[0:v:0]trim=duration=${seconds},setpts=PTS-STARTPTS,fps=10,scale=${dimensions}:force_original_aspect_ratio=increase,crop=${dimensions},setsar=1,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer`,
      "-t", seconds, "-frames:v", "30", "-loop", "0", "-f", "gif", output,
    ], { timeout: 20000, maxBuffer: 256 * 1024 });
    const { size } = await stat(output);
    if (size <= 0 || size > maxBytes) throw new Error("Animated photo exceeds the upload size limit.");
    const result = await exec(process.env.FFPROBE_PATH || "ffprobe", [
      "-v", "error", "-f", "gif", "-show_entries", "format=duration:stream=codec_type", "-of", "json", output,
    ], { timeout: 5000, maxBuffer: 128 * 1024 });
    const rendered = JSON.parse(result.stdout);
    const renderedDuration = Number(rendered.format?.duration);
    if (!Number.isFinite(renderedDuration) || renderedDuration <= 0 || renderedDuration > PROFILE_CLIP_MAX_SECONDS ||
        !rendered.streams?.some((stream: any) => stream.codec_type === "video")) {
      throw new Error("Unable to verify the resulting animation.");
    }
    return size;
  } catch (error) {
    await unlink(output).catch(() => undefined);
    if (error instanceof Error && /^(Choose a|Unable to verify|Select a|Animated photo)/.test(error.message)) throw error;
    throw new Error("Unable to process this clip. Choose a supported video and try another segment.");
  } finally {
    activeConversions -= 1;
  }
}
