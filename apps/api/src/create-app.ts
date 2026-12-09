import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { ProblemFilter } from './common/problem.filter';
import { systemClock } from './common/clock';
import type { Clock } from './common/clock';
import { AppModule } from './app.module';
import type { AppConfig } from './config/config';

export async function createApp(
  config: AppConfig,
  clock: Clock = systemClock,
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.register(config, clock), {
    logger: config.NODE_ENV === 'test' ? false : ['log', 'warn', 'error'],
    bodyParser: true,
  });
  app.useBodyParser('json', { limit: '256kb' });
  app.use(helmet());
  app.enableCors({
    origin: config.CORS_ORIGINS,
    methods: ['GET', 'POST'],
    allowedHeaders: ['content-type', 'authorization'],
    maxAge: 600,
  });
  app.useGlobalFilters(new ProblemFilter());
  app.disable('x-powered-by');
  app.enableShutdownHooks();
  return app;
}
