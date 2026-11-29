// ── Message sanitising ────────────────────────────────────────────────────
const HTML_ESCAPE: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#x27;',
  '/': '&#x2F;',
  '`': '&#x60;',
  '=': '&#x3D;',
};

export function sanitize(input: string): string {
  return input.replace(/[&<>"'`=/]/g, (c) => HTML_ESCAPE[c] ?? c).trim();
}

export const MAX_MESSAGE_LENGTH = 1000;

/** Throws a user-friendly error, or returns the escaped text. */
export function validateMessage(raw: unknown): string {
  if (typeof raw !== 'string') throw new Error('Message must be a string');
  const trimmed = raw.trim();
  if (trimmed.length === 0) throw new Error('Message cannot be empty');
  if (trimmed.length > MAX_MESSAGE_LENGTH) throw new Error(`Message exceeds ${MAX_MESSAGE_LENGTH} characters`);
  return sanitize(trimmed);
}

// ── Per-socket rate limiting ──────────────────────────────────────────────
export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
}

/** Fixed window per socket id; stale windows are cleaned every minute. */
export function createSocketRateLimiter(opts: RateLimiterOptions) {
  const windows = new Map<string, { count: number; resetAt: number }>();

  const gc = setInterval(() => {
    const now = Date.now();
    for (const [id, state] of windows) if (state.resetAt < now) windows.delete(id);
  }, 60_000);
  gc.unref();

  return {
    check(socketId: string): boolean {
      const now = Date.now();
      const state = windows.get(socketId);
      if (!state || state.resetAt < now) {
        windows.set(socketId, { count: 1, resetAt: now + opts.windowMs });
        return true;
      }
      if (state.count >= opts.maxRequests) return false;
      state.count++;
      return true;
    },
    remove(socketId: string) {
      windows.delete(socketId);
    },
  };
}
