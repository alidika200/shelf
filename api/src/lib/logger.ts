import { pino } from 'pino';
import { config } from '../config.js';

export const logger = pino({
  level: config.isTest ? 'silent' : 'info',
  // Never write credentials or session cookies to the logs.
  redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
});
