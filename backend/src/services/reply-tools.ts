export type ReplyExtras = { place?: string; pollOptions?: string[]; pollHours?: number };

function label(value: unknown, max: number) {
  if (typeof value !== "string") throw new Error("Invalid reply label");
  const clean = value.trim().replace(/\s+/g, " ");
  if (!clean || clean.length > max || /[\u0000-\u001f\u007f]/.test(clean)) throw new Error("Check your place name or poll choices");
  return clean;
}

export function replyExtras(input: Record<string, unknown>): ReplyExtras {
  const place = input.place == null ? undefined : label(input.place, 80);
  if (input.pollOptions == null && input.pollHours == null) return { place };
  const { pollOptions, pollHours } = input;
  if (!Array.isArray(pollOptions) || pollOptions.length < 2 || pollOptions.length > 4 ||
      typeof pollHours !== "number" || ![1, 6, 24, 72, 168].includes(pollHours)) {
    throw new Error("Choose 2 to 4 options and a valid duration");
  }
  const options = pollOptions.map(value => label(value, 50));
  if (new Set(options.map(value => value.normalize("NFKC").toLowerCase())).size !== options.length) {
    throw new Error("Poll choices must be different");
  }
  return { place, pollOptions: options, pollHours };
}

export function scheduleTime(value: unknown, now = Date.now()) {
  const ms = typeof value === "string" && value.endsWith("Z") ? Date.parse(value) : NaN;
  if (!Number.isFinite(ms) || ms <= now || ms > now + 30 * 86400000) throw new Error("Choose a future time within 30 days");
  return new Date(ms);
}
