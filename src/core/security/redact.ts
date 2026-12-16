const SECRET_PATTERNS: RegExp[] = [
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bAIza[A-Za-z0-9_-]{20,}\b/g,
  /\bghp_[A-Za-z0-9]{20,}\b/g,
  /("?(?:api_key|apiKey|authorization|token|secret|password)"?\s*[:=]\s*"?)([^"\s,}]{6,})("?)/gi,
];

export function redactSecrets(input: string, extraSecrets: string[] = []): string {
  let output = input;
  for (const secret of extraSecrets) {
    if (secret && secret.trim().length >= 4) {
      output = output.split(secret).join('[REDACTED]');
    }
  }
  const envApiKey = process.env.OMNIROUTE_API_KEY;
  if (envApiKey && envApiKey.trim().length >= 4) {
    output = output.split(envApiKey).join('[REDACTED]');
  }
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey && geminiKey.trim().length >= 4 && geminiKey !== 'MY_GEMINI_API_KEY') {
    output = output.split(geminiKey).join('[REDACTED]');
  }
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.source.includes('api_key|apiKey')) {
      output = output.replace(pattern, '$1[REDACTED]$3');
    } else if (pattern.source.startsWith('Bearer')) {
      output = output.replace(pattern, 'Bearer [REDACTED]');
    } else {
      output = output.replace(pattern, '[REDACTED]');
    }
  }
  return output;
}

export function sanitizeErrorMessage(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return redactSecrets(msg);
}
