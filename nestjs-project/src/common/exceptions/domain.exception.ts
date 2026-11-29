export abstract class DomainException extends Error {
  constructor(
    public readonly errorCode: string,
    public readonly httpStatus: number,
    message: string,
  ) {
    super(message);
    this.name = this.constructor.name;
  }
}

export class EmailAlreadyExistsException extends DomainException {
  constructor() {
    super('EMAIL_ALREADY_EXISTS', 409, 'Email is already registered');
  }
}

export class InvalidCredentialsException extends DomainException {
  constructor() {
    super('INVALID_CREDENTIALS', 401, 'Invalid email or password');
  }
}

export class EmailNotConfirmedException extends DomainException {
  constructor() {
    super('EMAIL_NOT_CONFIRMED', 403, 'Email address has not been confirmed');
  }
}

export class InvalidTokenException extends DomainException {
  constructor() {
    super('INVALID_TOKEN', 401, 'Token is invalid');
  }
}

export class TokenExpiredException extends DomainException {
  constructor() {
    super('TOKEN_EXPIRED', 401, 'Token has expired');
  }
}

export class TokenReuseDetectedException extends DomainException {
  constructor() {
    super(
      'TOKEN_REUSE_DETECTED',
      401,
      'Token reuse detected — all sessions revoked',
    );
  }
}

export class VideoNotFoundException extends DomainException {
  constructor() {
    super('VIDEO_NOT_FOUND', 404, 'Video not found');
  }
}

export class FileTooLargeException extends DomainException {
  constructor(maxSizeBytes: number) {
    super(
      'FILE_TOO_LARGE',
      413,
      `Video exceeds the maximum size of ${maxSizeBytes} bytes`,
    );
  }
}

export class UnsupportedVideoTypeException extends DomainException {
  constructor() {
    super(
      'UNSUPPORTED_VIDEO_TYPE',
      415,
      'Unsupported video type; accepted formats are mp4, mov, mkv and webm',
    );
  }
}

export class InvalidVideoStateException extends DomainException {
  constructor(operation: string) {
    super(
      'INVALID_VIDEO_STATE',
      409,
      `Video is not in a state that allows ${operation}`,
    );
  }
}

export class UploadIncompleteException extends DomainException {
  constructor(reason: string) {
    super('UPLOAD_INCOMPLETE', 422, `Upload is incomplete: ${reason}`);
  }
}

export class VideoNotReadyException extends DomainException {
  constructor() {
    super('VIDEO_NOT_READY', 409, 'Video is not ready yet');
  }
}

/** Request-level validation failure raised by services (maps to 400). */
export class InvalidPartNumbersException extends DomainException {
  constructor(totalParts: number) {
    super(
      'VALIDATION_ERROR',
      400,
      `part_numbers must be between 1 and ${totalParts}`,
    );
  }
}
