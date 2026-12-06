// Control characters, quotes, backslashes and path separators are unsafe in a
// header parameter; anything outside printable ASCII has no safe plain form.
// eslint-disable-next-line no-control-regex -- stripping control characters is the point
const UNSAFE_ASCII = /[\u0000-\u001f\u007f"\\/]/g;
const NON_ASCII = /[^ -~]/g;

/** RFC 5987 `attr-char` encoding (encodeURIComponent plus `'()*`). */
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * Builds a `Content-Disposition: attachment` value for a user-supplied file
 * name: an ASCII fallback in `filename` plus the exact name in `filename*`.
 */
export function buildContentDisposition(originalFilename: string): string {
  const cleaned = originalFilename.replace(UNSAFE_ASCII, '_').trim();
  const ascii = cleaned.replace(NON_ASCII, '_') || 'video';
  const encoded = encodeRfc5987(cleaned || 'video');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
