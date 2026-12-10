import {
  HeadObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../../config/env';

/** Port penyimpanan berkas; implementasi S3/MinIO di bawah, fake di test. */
export abstract class ObjectStorage {
  abstract presignPut(
    key: string,
    opts: { contentType: string; size: number; expiresInSeconds: number },
  ): Promise<string>;
  abstract presignGet(
    key: string,
    opts: { filename: string; expiresInSeconds: number },
  ): Promise<string>;
  abstract exists(key: string): Promise<boolean>;
}

@Injectable()
export class S3ObjectStorage extends ObjectStorage {
  private s3?: { client: S3Client; bucket: string };

  constructor(private readonly config: ConfigService<Env, true>) {
    super();
  }

  private get(): { client: S3Client; bucket: string } {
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
    const { client, bucket } = this.get();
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
    o: { filename: string; expiresInSeconds: number },
  ) {
    const { client, bucket } = this.get();
    const disposition = `attachment; filename*=UTF-8''${encodeURIComponent(o.filename)}`;
    return getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: key,
        ResponseContentDisposition: disposition,
      }),
      { expiresIn: o.expiresInSeconds },
    );
  }

  async exists(key: string) {
    const { client, bucket } = this.get();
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
