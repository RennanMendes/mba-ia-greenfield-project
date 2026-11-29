import { thumbnailObjectKey, videoObjectKey } from './storage-keys';

describe('storage-keys', () => {
  const id = '7f0c1d54-8f6e-4f5e-9d44-0d3f4f3a9a11';

  it('should build the original object key', () => {
    expect(videoObjectKey(id, 'mp4')).toBe(`videos/${id}/original.mp4`);
  });

  it('should ignore a leading dot in the extension', () => {
    expect(videoObjectKey(id, '.webm')).toBe(`videos/${id}/original.webm`);
  });

  it('should build the thumbnail key', () => {
    expect(thumbnailObjectKey(id)).toBe(`videos/${id}/thumbnail.jpg`);
  });
});
