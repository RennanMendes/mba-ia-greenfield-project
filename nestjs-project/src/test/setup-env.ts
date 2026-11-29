// Tests run inside the Compose network, where the browser-facing endpoint
// (localhost) is unreachable. Presigned URLs are therefore signed against the
// internal storage host while tests run.
process.env.S3_PUBLIC_ENDPOINT =
  process.env.S3_PUBLIC_ENDPOINT_TEST || process.env.S3_ENDPOINT;
