import { assertAllowedContainer } from './container-validator';

describe('assertAllowedContainer', () => {
  it.each(['mov,mp4,m4a,3gp,3g2,mj2', 'matroska,webm', 'mp4', 'webm'])(
    'should accept %s',
    (formatName) => {
      expect(() => assertAllowedContainer(formatName)).not.toThrow();
    },
  );

  it.each(['avi', 'flv', 'mpegts', 'wav', ''])(
    'should reject %p with UNSUPPORTED_CONTAINER',
    (formatName) => {
      expect(() => assertAllowedContainer(formatName)).toThrow(
        'is not supported',
      );
    },
  );
});
