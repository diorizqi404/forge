export const BRAILLE_SPINNER_FRAMES = [
  '⠋',
  '⠙',
  '⠹',
  '⠸',
  '⠼',
  '⠴',
  '⠦',
  '⠧',
  '⠇',
  '⠏',
] as const;

export function getSpinnerFrame(tick: number): string {
  const safeIndex = Math.abs(Math.floor(tick)) % BRAILLE_SPINNER_FRAMES.length;
  return BRAILLE_SPINNER_FRAMES[safeIndex];
}

export function formatElapsedSeconds(elapsedMs: number): string {
  const clamped = Math.max(0, elapsedMs);
  return `${(clamped / 1000).toFixed(1)}s`;
}

export function summarizeThinkingTail(reasoningText: string, maxChars = 96): string {
  if (!reasoningText) return '';
  const lines = reasoningText
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  if (lines.length === 0) return '';
  const latest = lines[lines.length - 1];
  if (latest.length <= maxChars) return latest;
  return `...${latest.slice(-(maxChars - 3)).trimStart()}`;
}
