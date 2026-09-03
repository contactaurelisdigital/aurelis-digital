import { createApp } from './app';
import { migrate } from './db/migrate';
import { env } from './env';
import { purgeExpiredSessions } from './auth/session';
import { sweepFollowUps } from './lib/followups';

await migrate();
await purgeExpiredSessions();
await sweepFollowUps();

// Hourly is frequent enough for day-granularity follow-ups and cheap on Postgres.
setInterval(
  async () => {
    await purgeExpiredSessions();
    await sweepFollowUps();
  },
  60 * 60 * 1000,
).unref();

const app = createApp();
// Binding the host explicitly matters on Render and similar platforms: they
// reach the container over a private network, so a localhost-only bind would
// make the service look permanently unhealthy.
app.listen(env.port, env.host, () => {
  console.info(`[aurelis-os] listening on ${env.host}:${env.port} (${env.NODE_ENV})`);
});
