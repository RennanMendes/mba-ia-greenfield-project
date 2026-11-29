import { GetBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageBootstrapService } from './storage-bootstrap.service';
import { StorageModule } from './storage.module';
import { S3_INTERNAL_CLIENT } from './storage.providers';

describe('StorageBootstrapService (integration)', () => {
  let bootstrap: StorageBootstrapService;
  let client: S3Client;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [storageConfig, videoConfig],
        }),
        StorageModule,
      ],
    }).compile();
    bootstrap = moduleRef.get(StorageBootstrapService);
    client = moduleRef.get(S3_INTERNAL_CLIENT);
  });

  it('should be idempotent when run repeatedly', async () => {
    await bootstrap.onApplicationBootstrap();

    await expect(bootstrap.onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('should expose the ETag header through CORS', async () => {
    await bootstrap.onApplicationBootstrap();

    const cors = await client.send(
      new GetBucketCorsCommand({
        Bucket: process.env.S3_BUCKET ?? 'streamtube',
      }),
    );

    expect(cors.CORSRules).toHaveLength(1);
    expect(cors.CORSRules?.[0].ExposeHeaders).toContain('ETag');
    expect(cors.CORSRules?.[0].AllowedMethods).toEqual(
      expect.arrayContaining(['GET', 'PUT', 'HEAD']),
    );
  });
});
