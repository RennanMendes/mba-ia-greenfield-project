import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../app.module';
import { Channel } from '../channels/entities/channel.entity';
import { DomainExceptionFilter } from '../common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../common/filters/validation-exception.filter';
import { User } from '../users/entities/user.entity';

export interface E2eContext {
  app: INestApplication<App>;
  dataSource: DataSource;
}

export interface TestUser {
  userId: string;
  channelId: string;
  token: string;
}

/** Boots the full AppModule with the same global config as `main.ts`. */
export async function createE2eApp(): Promise<E2eContext> {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();

  return { app, dataSource: moduleFixture.get(DataSource) };
}

/** Inserts a confirmed user with a channel and signs a valid access token. */
export async function createTestUser(
  { app, dataSource }: E2eContext,
  email: string,
): Promise<TestUser> {
  const user = await dataSource.getRepository(User).save({
    email,
    password: 'not-used-in-these-tests',
    is_confirmed: true,
  });
  const nickname = email.split('@')[0].replace(/[^a-z0-9_]/g, '_');
  const channel = await dataSource.getRepository(Channel).save({
    name: nickname,
    nickname,
    user_id: user.id,
  });
  const token = app.get(JwtService).sign({ sub: user.id, email: user.email });
  return { userId: user.id, channelId: channel.id, token };
}
