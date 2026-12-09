import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { ProblemDetails } from '@chordially/contracts';
import { ZodError } from 'zod';

export class ValidationFailed extends HttpException {
  constructor(public readonly errors: { path: string; message: string }[]) {
    super('Validation failed', 400);
  }
}

export function fromZod(error: ZodError): ValidationFailed {
  return new ValidationFailed(
    error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
  );
}

/** Errors raised by Express middleware (body-parser) carry a 4xx status but are not HttpExceptions. */
function isClientHttpError(e: unknown): e is { status?: number; statusCode?: number } {
  const o = e as { status?: unknown; statusCode?: unknown } | null;
  const code =
    typeof o?.status === 'number' ? o.status : typeof o?.statusCode === 'number' ? o.statusCode : 0;
  return code >= 400 && code < 500;
}

/** Every error leaves the API as RFC 9457 problem details. Internals are logged, never returned. */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  private readonly log = new Logger('Problem');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    let body: ProblemDetails;
    if (exception instanceof ValidationFailed) {
      body = {
        type: 'about:blank#validation',
        title: 'Request validation failed',
        status: 400,
        errors: exception.errors,
      };
    } else if (exception instanceof HttpException) {
      const status = exception.getStatus();
      body = {
        type: 'about:blank',
        title: status === 429 ? 'Too many requests' : exception.message,
        status,
      };
    } else if (isClientHttpError(exception)) {
      const status = exception.status ?? exception.statusCode ?? 400;
      body = {
        type: 'about:blank',
        title: status === 413 ? 'Request body too large' : 'Bad request',
        status,
      };
    } else {
      this.log.error(
        exception instanceof Error ? (exception.stack ?? exception.message) : String(exception),
      );
      body = { type: 'about:blank', title: 'Internal server error', status: 500 };
    }
    res.status(body.status).type('application/problem+json').json(body);
  }
}
