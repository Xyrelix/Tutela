import express, { NextFunction, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import dotenv from 'dotenv';

import authRoutes from './auth/routes';
import walletRoutes from './wallets/routes';
import webhookRoutes from './monitoring/webhook';
import actionRoutes from './actions/routes';
import dashboardRoutes from './dashboard/routes';
import guardianRoutes from './t3/routes';
import { startTelegramBot, telegramBot } from './actions/telegramBot';
import { registerGuardianCommands } from './t3/guardianBot';
import { syncWatchedOwnersInBackground } from './monitoring/watchedOwners';

dotenv.config();

const app = express();
// Render sits behind one proxy; without this the rate limiter sees every user as the proxy's IP.
app.set('trust proxy', 1);

const defaultOrigins = ['http://localhost:3000', 'https://tutela-guard.vercel.app'];
const allowedOrigins =
  process.env.CORS_ORIGIN?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean) ?? defaultOrigins;

app.use(helmet());
app.use(
  cors({
    credentials: true,
    origin(origin, callback) {
      // Requests with no Origin header (server-to-server calls like the
      // Alchemy webhook, curl, mobile apps) aren't subject to CORS at all —
      // this only gates browser-based cross-origin requests.
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error('Not allowed by CORS'));
    },
  })
);
app.use(
  express.json({
    // Alchemy batches of logs routinely exceed Express's 100kb default; a rejected
    // body is a failed delivery and eventually pauses the webhook.
    limit: '1mb',
    verify: (req, _res, buf) => {
      (req as Request).rawBody = buf.toString('utf8');
    },
  })
);

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

app.use('/api/auth', authRoutes);
app.use('/api/wallets', walletRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use('/api/actions', actionRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/guardian', guardianRoutes);

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => {
  console.log(`Tutela API listening on port ${port}`);
});

// Guardian commands must be registered before the bot starts polling.
if (telegramBot) registerGuardianCommands(telegramBot);
startTelegramBot();
syncWatchedOwnersInBackground();
