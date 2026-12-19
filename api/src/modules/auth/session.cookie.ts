import { parse } from 'cookie';
import type { CookieOptions, Request, Response } from 'express';
import { config } from '../../config.js';

const baseOptions: CookieOptions = {
  httpOnly: true, // not readable from JavaScript, so XSS cannot steal it
  sameSite: 'strict', // never sent on requests started by another site
  secure: config.session.cookieSecure,
  path: '/',
};

export function readSessionCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  return parse(header)[config.session.cookieName] || undefined;
}

export function setSessionCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(config.session.cookieName, token, { ...baseOptions, expires: expiresAt });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(config.session.cookieName, baseOptions);
}
