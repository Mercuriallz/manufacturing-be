import { createReadStream, promises as fs } from 'node:fs';
import * as path from 'node:path';
import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { Public } from '../../common/auth/public.decorator';
import { SkipAudit } from '../../common/audit/audit.decorators';
import { inlineMime, LocalObjectStorage } from './object-storage';

/**
 * Endpoint unggah/unduh untuk penyimpanan lokal. Otorisasi ada pada token bertanda tangan di URL (dibuat setelah
 * pemeriksaan hak akses di DocumentsService), jadi tidak memakai sesi cookie. Tidak muncul di OpenAPI.
 */
@Public()
@SkipAudit()
@ApiExcludeController()
@Controller('files/local')
export class FilesController {
  constructor(private readonly storage: LocalObjectStorage) {}

  @Put(':token')
  @HttpCode(200)
  async upload(@Param('token') token: string, @Req() req: Request) {
    const t = this.storage.verify(token, Date.now());
    if (!t || t.op !== 'put')
      throw new ForbiddenException(
        'Tautan unggah tidak valid atau kedaluwarsa.',
      );
    if (req.headers['content-type'] !== t.contentType)
      throw new BadRequestException(
        'Tipe berkas tidak sesuai dengan permintaan.',
      );
    const size = Number(req.headers['content-length']);
    if (!Number.isFinite(size) || size !== t.size)
      throw new BadRequestException(
        'Ukuran berkas tidak sesuai dengan permintaan.',
      );

    const target = this.storage.resolve(t.key);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.part`;
    const out = (await fs.open(tmp, 'w')).createWriteStream();
    let received = 0;
    try {
      await new Promise<void>((resolve, reject) => {
        req.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received > size) {
            reject(
              new BadRequestException('Ukuran berkas melebihi permintaan.'),
            );
            req.destroy();
          }
        });
        req.on('error', reject);
        req.on('aborted', () =>
          reject(new BadRequestException('Unggahan terputus.')),
        );
        out.on('error', reject);
        out.on('finish', resolve);
        req.pipe(out);
      });
      if (received !== size)
        throw new BadRequestException(
          'Ukuran berkas tidak sesuai dengan permintaan.',
        );
      await fs.rename(tmp, target);
    } catch (e) {
      out.destroy();
      await fs.rm(tmp, { force: true });
      throw e;
    }
    return { ok: true };
  }

  @Get(':token')
  async download(@Param('token') token: string, @Res() res: Response) {
    const t = this.storage.verify(token, Date.now());
    if (!t || t.op !== 'get')
      throw new ForbiddenException(
        'Tautan unduh tidak valid atau kedaluwarsa.',
      );
    const file = this.storage.resolve(t.key);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat?.isFile()) throw new NotFoundException('Berkas tidak ditemukan.');
    const mime = t.inline ? inlineMime(t.filename ?? '') : null;
    res.setHeader('Content-Type', mime ?? 'application/octet-stream');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${mime ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(t.filename ?? 'berkas')}`,
    );
    createReadStream(file).pipe(res);
  }
}
