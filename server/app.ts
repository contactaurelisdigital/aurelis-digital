import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './env';
import { CSRF_HEADER } from './auth/session';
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

  /*
    Only mounted when CORS_ORIGINS names an origin — a same-origin deployment
    needs no CORS at all, and an unconditional wildcard would be a downgrade.
    `credentials` is required for the session cookie to travel, and browsers
    forbid pairing it with `*`, so the allowlist is explicit.
  */
  if (env.corsOrigins.length > 0) {
    app.use(
      cors({
        origin(requestOrigin, callback) {
          // Same-origin and server-to-server calls arrive without an Origin
          // header; those are not CORS requests and must not be rejected here.
          if (!requestOrigin) return callback(null, true);
          const normalized = requestOrigin.replace(/\/$/, '');
          // An unknown origin simply gets no CORS headers, which is what makes
          // the browser block the response. Throwing here instead would turn a
          // routine rejection into a 500 and bury real faults in the logs.
          return callback(null, env.corsOrigins.includes(normalized));
        },
        credentials: true,
        // The CSRF double-submit token rides on a custom header, which is not
        // CORS-safelisted and so has to be named explicitly.
        allowedHeaders: ['Content-Type', CSRF_HEADER],
        methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      }),
    );
  }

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

  /*
    Serving the built SPA is optional. When the frontend is hosted separately
    (Cloudflare Pages) this process is API-only and there is no dist/ to serve;
    mounting the fallback anyway would answer every non-API path with a 500
    from sendFile. Checking for the build keeps one image valid for both
    single-origin and split deployments.
  */
  const distDir = path.join(here, '..', 'dist');
  if (env.serveStatic && fs.existsSync(path.join(distDir, 'index.html'))) {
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
