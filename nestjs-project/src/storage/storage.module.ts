import { Module } from '@nestjs/common';
import { StorageBootstrapService } from './storage-bootstrap.service';
import {
  s3InternalClientProvider,
  s3PublicClientProvider,
} from './storage.providers';
import { StorageService } from './storage.service';

@Module({
  providers: [
    s3InternalClientProvider,
    s3PublicClientProvider,
    StorageService,
    StorageBootstrapService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
