import { S3Client } from '@aws-sdk/client-s3';
import type { ConfigType } from '@nestjs/config';
import type { Provider } from '@nestjs/common';
import storageConfig from '../config/storage.config';

export const S3_INTERNAL_CLIENT = Symbol('S3_INTERNAL_CLIENT');
export const S3_PUBLIC_CLIENT = Symbol('S3_PUBLIC_CLIENT');

function buildClient(
  config: ConfigType<typeof storageConfig>,
  endpoint: string,
): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.accessKey,
      secretAccessKey: config.secretKey,
    },
    // Without these the SDK bakes a CRC32 of an empty body into presigned
    // UploadPart URLs and S3-compatible stores reject the real part (BadDigest).
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}

/** Client for server-side operations, using the internal Compose endpoint. */
export const s3InternalClientProvider: Provider = {
  provide: S3_INTERNAL_CLIENT,
  inject: [storageConfig.KEY],
  useFactory: (config: ConfigType<typeof storageConfig>) =>
    buildClient(config, config.endpoint),
};

/**
 * Client used ONLY to sign browser-facing URLs: the signature binds the host,
 * so it must use the endpoint the browser will actually call.
 */
export const s3PublicClientProvider: Provider = {
  provide: S3_PUBLIC_CLIENT,
  inject: [storageConfig.KEY],
  useFactory: (config: ConfigType<typeof storageConfig>) =>
    buildClient(config, config.publicEndpoint),
};
