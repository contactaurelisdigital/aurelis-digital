import express from 'express';
import cookieParser from 'cookie-parser';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './env';
import { attachUser, csrfGuard } from './auth/middleware';
import { errorMiddleware, handler } from './lib/http';
import { authRouter } from './routes/auth';
import { publicRouter } from './routes/public';
import { companiesRouter } from './routes/companies';
import { leadsRouter } from './routes/leads';
import { followUpsRouter, meetingsRouter, pipelineRouter, proposalsRouter, strategiesRouter } from './routes/sales';
import { clientsRouter, handoffsRouter, projectsRouter, tasksRouter } from './routes/delivery';
import {
  auditRouter,
  documentsRouter,
  notificationsRouter,
  referenceRouter,
  searchRouter,
  settingsRouter,
  usersRouter,
} from './routes/system';
import { dashboardRouter, analyticsRouter } from './routes/dashboards';

const here = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  if (env.trustProxy) app.set('trust proxy', 1);

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(attachUser);

  // Public, unauthenticated surface: contact form + health check.
  app.use('/api', publicRouter);

  // Everything below mutates state on behalf of a signed-in user.
  app.use('/api/auth', authRouter);
  app.use('/api', csrfGuard);

  app.use('/api/companies', companiesRouter);
  app.use('/api/leads', leadsRouter);
  app.use('/api/follow-ups', followUpsRouter);
  app.use('/api/pipeline', pipelineRouter);
  app.use('/api/meetings', meetingsRouter);
  app.use('/api/proposals', proposalsRouter);
  app.use('/api/call-strategies', strategiesRouter);
  app.use('/api/clients', clientsRouter);
  app.use('/api/handoffs', handoffsRouter);
  app.use('/api/projects', projectsRouter);
  app.use('/api/tasks', tasksRouter);
  app.use('/api/documents', documentsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/audit-logs', auditRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/search', searchRouter);
  app.use('/api/reference', referenceRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/analytics', analyticsRouter);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  if (env.serveStatic) {
    const distDir = path.join(here, '..', 'dist');
    app.use(express.static(distDir, { index: false }));
    // SPA fallback for both the public site and /admin/* client routes.
    app.get(
      '*',
      handler(async (req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      }),
    );
  }

  app.use(errorMiddleware);
  return app;
}
