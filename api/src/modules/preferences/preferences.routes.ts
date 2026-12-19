import { preferencesInputSchema } from '@book-library/shared';
import { Router } from 'express';
import { signedInUser } from '../../lib/request.js';
import { parseWith } from '../../lib/validate.js';
import { requireAuth } from '../../middleware/auth.js';
import { getPreferences, setPreferences } from './preferences.service.js';

/** Mounted at `/api/preferences`: the viewer's own answers. */
export const preferencesRouter = Router();
preferencesRouter.use(requireAuth);

preferencesRouter.get('/', async (req, res) => {
  res.json(await getPreferences(signedInUser(req)));
});

preferencesRouter.put('/', async (req, res) => {
  const { genreIds } = parseWith(preferencesInputSchema, req.body);
  res.json(await setPreferences(genreIds, signedInUser(req)));
});
