import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { S3_INTERNAL_CLIENT } from './storage.providers';

@Injectable()
export class StorageBootstrapService implements OnApplicationBootstrap {
  private readonly logger = new Logger(StorageBootstrapService.name);

  constructor(
    @Inject(S3_INTERNAL_CLIENT) private readonly client: S3Client,
    @Inject(storageConfig.KEY)
    private readonly storage: ConfigType<typeof storageConfig>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.ensureBucket();
    await this.applyCors();
  }

  /** Creates the bucket when missing; safe to call repeatedly. */
  async ensureBucket(): Promise<void> {
    try {
      await this.client.send(
        new HeadBucketCommand({ Bucket: this.storage.bucket }),
      );
    } catch {
      await this.createBucket();
    }
  }

  /**
   * The API and the worker boot together on a fresh volume and both try to
   * create the bucket; losing that race is not a failure.
   */
  private async createBucket(): Promise<void> {
    try {
      await this.client.send(
        new CreateBucketCommand({ Bucket: this.storage.bucket }),
      );
      this.logger.log(`Created bucket ${this.storage.bucket}`);
    } catch (error) {
      const name = (error as { name?: string }).name;
      const lostRace =
        name === 'BucketAlreadyOwnedByYou' || name === 'BucketAlreadyExists';
      if (!lostRace) {
        throw error;
      }
    }
  }

  /** Replaces the bucket CORS rules; safe to call repeatedly. */
  async applyCors(): Promise<void> {
    await this.client.send(
      new PutBucketCorsCommand({
        Bucket: this.storage.bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedOrigins: this.storage.corsAllowedOrigins,
              AllowedMethods: ['GET', 'PUT', 'HEAD'],
              AllowedHeaders: ['*'],
              ExposeHeaders: [
                'ETag',
                'Accept-Ranges',
                'Content-Range',
                'Content-Length',
              ],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      }),
    );
  }
}
