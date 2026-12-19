import { loginSchema, registerSchema, type SessionResponse } from '@book-library/shared';
import { Router, type Response } from 'express';
import { parseWith } from '../../lib/validate.js';
import { authRateLimit } from '../../middleware/security.js';
import { registerUser, verifyCredentials } from './auth.service.js';
import { clearSessionCookie, setSessionCookie } from './session.cookie.js';
import { createSession, destroySession } from './session.service.js';

export const authRouter = Router();

async function startSession(res: Response, userId: string): Promise<void> {
  // A fresh session on every sign-in, so a token planted in the browser before
  // login (session fixation) never becomes an authenticated one.
  const { token, expiresAt } = await createSession(userId);
  setSessionCookie(res, token, expiresAt);
}

authRouter.post('/register', authRateLimit, async (req, res) => {
  const input = parseWith(registerSchema, req.body);
  const user = await registerUser(input);
  await startSession(res, user.id);

  const body: SessionResponse = { user };
  res.status(201).json(body);
});

authRouter.post('/login', authRateLimit, async (req, res) => {
  const input = parseWith(loginSchema, req.body);
  const user = await verifyCredentials(input);
  if (req.sessionTokenHash) await destroySession(req.sessionTokenHash);
  await startSession(res, user.id);

  const body: SessionResponse = { user };
  res.json(body);
});

authRouter.post('/logout', async (req, res) => {
  if (req.sessionTokenHash) await destroySession(req.sessionTokenHash);
  clearSessionCookie(res);
  res.status(204).end();
});

/** Returns 200 with `user: null` for guests, so the app can call it on load. */
authRouter.get('/me', (req, res) => {
  const body: SessionResponse = { user: req.user ?? null };
  res.json(body);
});
