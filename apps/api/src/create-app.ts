import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import type { Request, Response } from 'express';
import { ProblemFilter } from './common/problem.filter';
import { systemClock } from './common/clock';
import type { Clock } from './common/clock';
import { AppModule } from './app.module';
import { observability } from './observability/observability';
import type { HorizonGateway } from './commerce/horizon';
import type { Metrics } from './observability/observability';
import { METRICS } from './common/tokens';
import { timingSafeEqual } from 'node:crypto';
import type { AppConfig } from './config/config';

export async function createApp(
  config: AppConfig,
  clock: Clock = systemClock,
  logLine: (line: string) => void = config.NODE_ENV === 'test'
    ? () => undefined
    : (l) => process.stdout.write(`${l}\n`),
  horizon?: HorizonGateway,
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(
    AppModule.register(config, clock, horizon),
    {
      logger: config.NODE_ENV === 'test' ? false : ['log', 'warn', 'error'],
      bodyParser: true,
    },
  );
  app.useBodyParser('json', { limit: '256kb' });
  const metrics = app.get<Metrics>(METRICS);
  app.use(observability(logLine, metrics));
  app.use(helmet());
  // Operational metrics for a scraper. Off unless a token is configured, and never open to the public.
  const metricsHandler = (req: Request, res: Response): void => {
    const given = /^Bearer (\S+)$/.exec(String(req.headers['authorization'] ?? ''))?.[1] ?? '';
    const want = config.METRICS_TOKEN;
    const ok =
      want &&
      given.length === want.length &&
      timingSafeEqual(Buffer.from(given), Buffer.from(want));
    if (!want) {
      res.status(404).json({ type: 'about:blank', title: 'Not Found', status: 404 });
    } else if (!ok) {
      res.status(401).json({ type: 'about:blank', title: 'Unauthorized', status: 401 });
    } else {
      res.type('text/plain; version=0.0.4').send(metrics.render());
    }
  };
  // The adapter and the app resolve different copies of Express's types; the handler is a plain (req, res) function.
  app.getHttpAdapter().get('/metrics', metricsHandler as never);
  app.enableCors({
    origin: config.CORS_ORIGINS,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['content-type', 'authorization'],
    // The refresh cookie travels only to the listed origins; with an empty list no cross-origin caller gets credentials.
    credentials: true,
    maxAge: 600,
  });
  app.useGlobalFilters(new ProblemFilter());
  app.disable('x-powered-by');
  app.enableShutdownHooks();
  return app;
}
