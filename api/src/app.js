import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { config } from './config.js';
import { db } from './db/index.js';
import { logger } from './lib/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { projectsRouter } from './modules/projects/projects.routes.js';
import { teamsRouter } from './modules/teams/teams.routes.js';
import { messagesRouter } from './modules/messages/messages.routes.js';
import { notificationsRouter } from './modules/notifications/notifications.routes.js';
import { agentRouter } from './modules/agent/agent.routes.js';
import { dashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { workspacesRouter } from './modules/workspaces/workspaces.routes.js';

export function createApp({ devTools } = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Behind a hosting proxy the client IP is in X-Forwarded-For; rate limiting needs the real one.
  app.set('trust proxy', 1);

  app.use(helmet());
  app.use(cors({ origin: config.corsOrigins === '*' ? true : config.corsOrigins }));
  app.use(express.json({ limit: '100kb' }));

  app.use((req, res, next) => {
    const started = performance.now();
    res.on('finish', () => {
      if (req.originalUrl !== '/health') {
        logger.info('request', { method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Math.round(performance.now() - started) });
      }
    });
    next();
  });

  app.get('/health', async (_req, res) => {
    await db.query('SELECT 1');
    res.json({ ok: true });
  });

  if (devTools) app.use('/dev', devTools);
  app.use('/auth', authRouter);
  app.use('/projects', projectsRouter);
  app.use('/teams', teamsRouter);
  app.use('/messages', messagesRouter);
  app.use('/notifications', notificationsRouter);
  app.use('/agent', agentRouter);
  app.use('/dashboard', dashboardRouter);
  app.use('/workspaces', workspacesRouter);
  app.use('/', usersRouter); // /me, /skills, /meta, /users

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
