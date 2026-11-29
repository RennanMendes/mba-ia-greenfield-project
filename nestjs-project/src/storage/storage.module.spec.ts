import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import videoConfig from '../config/video.config';
import { StorageBootstrapService } from './storage-bootstrap.service';
import { StorageModule } from './storage.module';
import { S3_INTERNAL_CLIENT, S3_PUBLIC_CLIENT } from './storage.providers';
import { StorageService } from './storage.service';

describe('StorageModule', () => {
  it('should compile and wire both S3 clients', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          ignoreEnvFile: true,
          load: [storageConfig, videoConfig],
        }),
        StorageModule,
      ],
    }).compile();

    expect(moduleRef.get(StorageService)).toBeInstanceOf(StorageService);
    expect(moduleRef.get(StorageBootstrapService)).toBeDefined();
    expect(moduleRef.get(S3_INTERNAL_CLIENT)).not.toBe(
      moduleRef.get(S3_PUBLIC_CLIENT),
    );
  });
});
