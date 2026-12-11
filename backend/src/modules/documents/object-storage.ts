import {
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env';

const INLINE_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};

/** Tipe MIME untuk tampil di browser; hanya PDF dan gambar. `null` berarti harus diunduh. */
export function inlineMime(filename: string): string | null {
  return INLINE_TYPES[filename.split('.').pop()?.toLowerCase() ?? ''] ?? null;
}

/** Port penyimpanan berkas; implementasi S3/MinIO di bawah, fake di test. */
export abstract class ObjectStorage {
  abstract presignPut(
    key: string,
    opts: { contentType: string; size: number; expiresInSeconds: number },
  ): Promise<string>;
  abstract presignGet(
    key: string,
    opts: { filename: string; expiresInSeconds: number; inline?: boolean },
  ): Promise<string>;
  abstract exists(key: string): Promise<boolean>;
  /** Baca isi berkas di sisi server (tanda tangan elektronik: hash dan pencapan PDF). */
  get(key: string): Promise<Buffer> {
    void key;
    throw new ServiceUnavailableException(
      'Penyimpanan ini tidak mendukung pembacaan berkas.',
    );
  }
  /** Tulis berkas dari sisi server (versi dokumen hasil pencapan). */
  put(key: string, body: Buffer, contentType: string): Promise<void> {
    void [key, body, contentType];
    throw new ServiceUnavailableException(
      'Penyimpanan ini tidak mendukung penulisan berkas.',
    );
  }
}

@Injectable()
export class S3ObjectStorage extends ObjectStorage {
  private s3?: { client: S3Client; bucket: string };

  constructor(private readonly config: ConfigService<Env, true>) {
    super();
  }

  private conn(): { client: S3Client; bucket: string } {
    if (this.s3) return this.s3;
    const c = (
      k:
        | 'S3_ENDPOINT'
        | 'S3_BUCKET'
        | 'S3_ACCESS_KEY'
        | 'S3_SECRET_KEY'
        | 'S3_REGION',
    ) => this.config.get(k, { infer: true });
    const [endpoint, bucket, accessKeyId, secretAccessKey] = [
      c('S3_ENDPOINT'),
      c('S3_BUCKET'),
      c('S3_ACCESS_KEY'),
      c('S3_SECRET_KEY'),
    ];
    if (!bucket || !accessKeyId || !secretAccessKey) {
      throw new ServiceUnavailableException(
        'Penyimpanan berkas belum dikonfigurasi.',
      );
    }
    this.s3 = {
      bucket,
      client: new S3Client({
        region: c('S3_REGION') ?? 'ap-southeast-3',
        endpoint,
        forcePathStyle: !!endpoint,
        credentials: { accessKeyId, secretAccessKey },
      }),
    };
    return this.s3;
  }

  /** ContentType dan ContentLength ikut ditandatangani: unggahan dengan tipe/ukuran lain ditolak storage. */
  async presignPut(
    key: string,
    o: { contentType: string; size: number; expiresInSeconds: number },
  ) {
    const { client, bucket } = this.conn();
    return getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        ContentType: o.contentType,
        ContentLength: o.size,
      }),
      {
        expiresIn: o.expiresInSeconds,
        // secara default presigner membuang content-type dari header bertanda tangan; paksa agar tipe MIME yang divalidasi benar-benar ditegakkan storage
        signableHeaders: new Set(['content-type']),
      },
    );
  }

  async presignGet(
    key: string,
    o: { filename: string; expiresInSeconds: number; inline?: boolean },
  ) {
    const { client, bucket } = this.conn();
    const mime = o.inline ? inlineMime(o.filename) : null;
    const disposition = `${mime ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(o.filename)}`;
    return getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: disposition,
        ...(mime ? { ResponseContentType: mime } : {}),
      }),
      { expiresIn: o.expiresInSeconds },
    );
  }

  async get(key: string) {
    const { client, bucket } = this.conn();
    const res = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: key }),
    );
    return Buffer.from(await res.Body!.transformToByteArray());
  }

  async put(key: string, body: Buffer, contentType: string) {
    const { client, bucket } = this.conn();
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async exists(key: string) {
    const { client, bucket } = this.conn();
    try {
      await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
      return true;
    } catch (e) {
      if (
        (e as { name?: string }).name === 'NotFound' ||
        (e as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode === 404
      )
        return false;
      throw e;
    }
  }
}

/** Muatan token URL lokal: operasi, kunci berkas, dan batasan yang dijaga saat unggah/unduh. */
export interface LocalToken {
  op: 'put' | 'get';
  key: string;
  contentType?: string;
  size?: number;
  filename?: string;
  inline?: boolean;
  exp: number;
}

/**
 * Penyimpanan di disk lokal untuk pengembangan atau instalasi tanpa MinIO/S3. Tidak ada layanan terpisah:
 * "presigned URL" menunjuk ke endpoint API sendiri (`/api/v1/files/local/:token`), token ditandatangani HMAC
 * sehingga tipe, ukuran, dan masa berlaku tetap ditegakkan seperti pada S3.
 * Berkas ada di `STORAGE_LOCAL_DIR` (default `./storage`); jangan dipakai bila API berjalan di beberapa server.
 */
@Injectable()
export class LocalObjectStorage extends ObjectStorage {
  private readonly dir: string;
  private readonly secret: Buffer;

  constructor(config: ConfigService<Env, true>) {
    super();
    this.dir = path.resolve(
      config.get('STORAGE_LOCAL_DIR', { infer: true }) ?? './storage',
    );
    const configured = config.get('SESSION_SECRET', { infer: true });
    // tanpa SESSION_SECRET token hanya berlaku selama proses hidup (URL unggah berumur pendek)
    this.secret = Buffer.from(configured ?? randomBytes(32).toString('hex'));
  }

  private sign(body: string) {
    return createHmac('sha256', this.secret).update(body).digest('base64url');
  }

  private token(t: LocalToken) {
    const body = Buffer.from(JSON.stringify(t)).toString('base64url');
    return `${body}.${this.sign(body)}`;
  }

  /** Verifikasi tanda tangan dan masa berlaku; `null` bila tidak sah. */
  verify(token: string, now: number): LocalToken | null {
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;
    const expected = Buffer.from(this.sign(body));
    const given = Buffer.from(sig);
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      return null;
    try {
      const t = JSON.parse(
        Buffer.from(body, 'base64url').toString(),
      ) as LocalToken;
      return t.exp * 1000 >= now ? t : null;
    } catch {
      return null;
    }
  }

  /** Jalur absolut di disk; menolak kunci yang keluar dari folder penyimpanan. */
  resolve(key: string) {
    const full = path.resolve(this.dir, key);
    if (full !== this.dir && !full.startsWith(this.dir + path.sep))
      throw new ServiceUnavailableException('Kunci berkas tidak valid.');
    return full;
  }

  presignPut(
    key: string,
    o: { contentType: string; size: number; expiresInSeconds: number },
  ) {
    return Promise.resolve(
      `/api/v1/files/local/${this.token({
        op: 'put',
        key,
        contentType: o.contentType,
        size: o.size,
        exp: Math.floor(Date.now() / 1000) + o.expiresInSeconds,
      })}`,
    );
  }

  presignGet(
    key: string,
    o: { filename: string; expiresInSeconds: number; inline?: boolean },
  ) {
    return Promise.resolve(
      `/api/v1/files/local/${this.token({
        op: 'get',
        key,
        filename: o.filename,
        inline: o.inline,
        exp: Math.floor(Date.now() / 1000) + o.expiresInSeconds,
      })}`,
    );
  }

  get(key: string) {
    return fs.readFile(this.resolve(key));
  }

  async put(key: string, body: Buffer) {
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, body);
  }

  async exists(key: string) {
    try {
      await fs.access(this.resolve(key));
      return true;
    } catch {
      return false;
    }
  }
}
