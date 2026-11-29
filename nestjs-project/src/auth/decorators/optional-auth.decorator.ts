import { SetMetadata } from '@nestjs/common';

export const IS_OPTIONAL_AUTH_KEY = 'isOptionalAuth';

/**
 * The route is open to anonymous callers, but a valid Bearer token still
 * identifies the user (`request.user`). An absent, malformed or expired token
 * is treated as anonymous instead of failing with 401.
 */
export const OptionalAuth = () => SetMetadata(IS_OPTIONAL_AUTH_KEY, true);
