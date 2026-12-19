import { preferencesInputSchema } from '@book-library/shared';
import { Router, type Request } from 'express';
import { unauthenticated } from '../../lib/errors.js';
import { parseWith } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { getPreferences, setPreferences } from './preferences.service.js';

/** Mounted at `/api/preferences`: the viewer's own answers. */
export const preferencesRouter = Router();
preferencesRouter.use(requireAuth);

/** `requireAuth` has already run; this narrows the type for the compiler. */
function viewer(req: Request) {
  if (!req.user) throw unauthenticated();
  return req.user;
}

preferencesRouter.get('/', async (req, res) => {
  res.json(await getPreferences(viewer(req)));
});

preferencesRouter.put('/', async (req, res) => {
  const { genreIds } = parseWith(preferencesInputSchema, req.body);
  res.json(await setPreferences(genreIds, viewer(req)));
});
