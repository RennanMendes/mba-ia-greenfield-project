import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // On SIGTERM/SIGINT Nest closes the BullMQ worker, waiting for the running job.
  app.enableShutdownHooks();
  new Logger('Worker').log('Video worker started');
}

void bootstrap();
