import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { requestContext } from './request-context';

@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  use(
    req: Request & { id?: string | number },
    _res: Response,
    next: NextFunction,
  ) {
    requestContext.run(
      {
        requestId: req.id !== undefined ? String(req.id) : undefined,
        ip: req.ip,
      },
      next,
    );
  }
}
