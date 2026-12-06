export function videoObjectKey(videoId: string, extension: string): string {
  return `videos/${videoId}/original.${extension.replace(/^\./, '')}`;
}

export function thumbnailObjectKey(videoId: string): string {
  return `videos/${videoId}/thumbnail.jpg`;
}
