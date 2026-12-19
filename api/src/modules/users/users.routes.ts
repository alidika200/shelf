import { userListQuerySchema, userRoleInputSchema } from '@book-library/shared';
import { Router } from 'express';
import { z } from 'zod';
import { notFound } from '../../lib/errors.js';
import { parseWith } from '../../lib/validate.js';
import { requireRole } from '../../middleware/auth.js';
import { listUsers, setUserRole } from './users.service.js';

/** Mounted at `/api/users`. Every route exposes email addresses, so admins only. */
export const usersRouter = Router();

usersRouter.use(requireRole('ADMIN'));

usersRouter.get('/', async (req, res) => {
  res.json(await listUsers(parseWith(userListQuerySchema, req.query)));
});

usersRouter.put('/:id/role', async (req, res) => {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw notFound('User');
  const { role } = parseWith(userRoleInputSchema, req.body);
  res.json(await setUserRole(id.data, role));
});
