import { createApp } from './app';
import { migrate } from './db/migrate';
import { env } from './env';
import { purgeExpiredSessions } from './auth/session';
import { sweepFollowUps } from './lib/followups';

migrate();
purgeExpiredSessions();
sweepFollowUps();

// Hourly is frequent enough for day-granularity follow-ups and cheap on SQLite.
setInterval(
  () => {
    purgeExpiredSessions();
    sweepFollowUps();
  },
  60 * 60 * 1000,
).unref();

const app = createApp();
app.listen(env.port, () => {
  console.info(`[aurelis-os] listening on http://localhost:${env.port} (${env.NODE_ENV})`);
});
