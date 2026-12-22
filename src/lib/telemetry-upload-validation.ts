const MAX_FILE_BYTES = 25 * 1024 * 1024;
const FILE_TYPES = /\.(json|txt|jsonl|pngt)$/i;

export function telemetryFileError(name: string, size: number) {
  if (!FILE_TYPES.test(name)) return "Choose a .json, .txt, .jsonl, or .pngt telemetry export.";
  if (size === 0) return "This file is empty.";
  if (size > MAX_FILE_BYTES) return "File exceeds the 25 MB limit.";
  return "";
}
