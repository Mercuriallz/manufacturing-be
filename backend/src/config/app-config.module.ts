import { Global, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { randomUUID } from 'node:crypto';
import { Env, validateEnv } from './env';

/** Konfigurasi + logging yang dipakai bersama oleh proses API dan worker. */
@Global()
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        pinoHttp: {
          level: config.get('LOG_LEVEL', { infer: true }),
          // request id: pakai header dari proxy bila ada
          genReqId: (req, res) => {
            const id =
              (req.headers['x-request-id'] as string | undefined) ??
              randomUUID();
            res.setHeader('x-request-id', id);
            return id;
          },
          redact: [
            'req.headers.authorization',
            'req.headers.cookie',
            'res.headers["set-cookie"]',
          ],
          autoLogging: {
            ignore: (req) => req.url?.endsWith('/health') ?? false,
          },
        },
      }),
    }),
  ],
})
export class AppConfigModule {}
