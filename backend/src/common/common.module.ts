import {
  Global,
  MiddlewareConsumer,
  Module,
  NestModule,
  RequestMethod,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ZodValidationPipe } from 'nestjs-zod';
import { ActivityLogInterceptor } from './audit/activity-log.interceptor';
import { AuditModule } from './audit/audit.module';
import { AuthGuard } from './auth/auth.guard';
import { AuthModule } from './auth/auth.module';
import { AbilityGuard } from './authz/ability.guard';
import { AuthzModule } from './authz/authz.module';
import { RequestContextMiddleware } from './context/request-context.middleware';
import { AllExceptionsFilter } from './errors/all-exceptions.filter';
import { PrismaModule } from './prisma/prisma.module';
import { TransitionService } from './state-machine/transition.service';
import { TimeModule } from './time/time.module';

/** Infrastruktur bersama (L4). Urutan guard: sesi (AuthGuard) → izin (AbilityGuard). */
@Global()
@Module({
  imports: [TimeModule, PrismaModule, AuthzModule, AuthModule, AuditModule],
  providers: [
    TransitionService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: AbilityGuard },
    { provide: APP_INTERCEPTOR, useClass: ActivityLogInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
  ],
  exports: [
    TimeModule,
    PrismaModule,
    AuthzModule,
    AuthModule,
    AuditModule,
    TransitionService,
  ],
})
export class CommonModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(RequestContextMiddleware)
      .forRoutes({ path: '{*path}', method: RequestMethod.ALL });
  }
}
