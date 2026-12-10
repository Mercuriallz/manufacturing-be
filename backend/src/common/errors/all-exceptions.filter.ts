import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ForbiddenError } from '@casl/ability';
import type { Request, Response } from 'express';
import { ZodValidationException } from 'nestjs-zod';
import { Prisma } from '../../generated/prisma/client';
import { BusinessRuleError } from './business-rule.error';

const CODE_BY_STATUS: Record<number, string> = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'BUSINESS_RULE_VIOLATION',
  429: 'TOO_MANY_REQUESTS',
};

/** Semua error keluar dalam format standar BE spec §6.3. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: string | number }>();
    const res = http.getResponse<Response>();
    const requestId = req.id !== undefined ? String(req.id) : undefined;

    let status: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: Record<string, unknown> = {
      error: 'INTERNAL_ERROR',
      message: 'Terjadi kesalahan pada server.',
    };

    if (exception instanceof BusinessRuleError) {
      status = 422;
      body = {
        error: 'BUSINESS_RULE_VIOLATION',
        code: exception.code,
        message: exception.message,
        reasons: exception.reasons,
      };
    } else if (exception instanceof ZodValidationException) {
      status = 400;
      const issues = (
        exception.getZodError() as {
          issues: { path: PropertyKey[]; message: string }[];
        }
      ).issues;
      body = {
        error: 'VALIDATION_ERROR',
        message: 'Data yang dikirim tidak valid.',
        details: issues.map((i) => ({
          path: i.path.map(String).join('.'),
          message: i.message,
        })),
      };
    } else if (exception instanceof ForbiddenError) {
      status = 403;
      body = {
        error: 'FORBIDDEN',
        message: 'Anda tidak berhak mengakses data ini.',
      };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      const message =
        typeof r === 'string'
          ? r
          : ((r as { message?: string | string[] }).message ??
            exception.message);
      body = {
        error: CODE_BY_STATUS[status] ?? 'HTTP_ERROR',
        message: Array.isArray(message) ? message.join('; ') : message,
      };
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      if (exception.code === 'P2002') {
        status = 409;
        body = {
          error: 'CONFLICT',
          code: 'DUPLICATE',
          message: 'Data dengan nilai tersebut sudah ada.',
        };
      } else if (exception.code === 'P2025') {
        status = 404;
        body = { error: 'NOT_FOUND', message: 'Data tidak ditemukan.' };
      } else if (exception.code === 'P2003' || exception.code === 'P2004') {
        status = 409;
        body = {
          error: 'CONFLICT',
          code: 'CONSTRAINT_VIOLATION',
          message: 'Data melanggar relasi atau batasan yang berlaku.',
        };
      } else {
        this.logger.error({ err: exception, requestId }, 'Prisma error');
      }
    } else {
      this.logger.error({ err: exception, requestId }, 'Unhandled error');
    }

    res.status(status).json({ ...body, requestId });
  }
}
