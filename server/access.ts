import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request } from "express";
import { AttemptLimiter } from "@shared/attempt-limit";

const WINDOW_MS = 15 * 60 * 1000;
export const adminAttempts = new AttemptLimiter({ perCaller: 5, overall: 50, windowMs: WINDOW_MS });
// Higher, because several volunteers may share one hub wifi address.
export const volunteerAttempts = new AttemptLimiter({ perCaller: 20, overall: 200, windowMs: WINDOW_MS });

// Render's public addresses sit behind Cloudflare, which sets this header
// itself. If it is ever missing, the overall limit still applies.
export function callerId(req: Request): string {
  return req.header("cf-connecting-ip") || req.socket.remoteAddress || "unknown";
}

const digest = (s: string) => createHash("sha256").update(s).digest();
export const sameSecret = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

// After sign-in the browser holds a random pass instead of the password.
// Passes are kept in memory only, so restarting the app signs admins out.
const SESSION_IDLE_MS = 8 * 60 * 60 * 1000;
const sessions = new Map<string, number>(); // hashed pass -> last used
const key = (token: string) => digest(token).toString("hex");

export function startAdminSession(now = Date.now()): string {
  sessions.forEach((used, k) => { if (now - used > SESSION_IDLE_MS) sessions.delete(k); });
  const token = randomBytes(32).toString("base64url");
  sessions.set(key(token), now);
  return token;
}

export function useAdminSession(token: string, now = Date.now()): boolean {
  const k = key(token);
  const used = sessions.get(k);
  if (used === undefined) return false;
  if (now - used > SESSION_IDLE_MS) { sessions.delete(k); return false; }
  sessions.set(k, now);
  return true;
}

export function endAdminSession(token: string) {
  sessions.delete(key(token));
}
