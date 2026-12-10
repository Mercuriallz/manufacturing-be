import { ConfigService } from '@nestjs/config';
import { S3ObjectStorage } from './object-storage';

const cfg = (v: Record<string, string | undefined>) =>
  ({ get: (k: string) => v[k] }) as unknown as ConfigService<never, true>;

describe('S3ObjectStorage (presign tanpa jaringan)', () => {
  const storage = new S3ObjectStorage(
    cfg({
      S3_ENDPOINT: 'http://localhost:9000',
      S3_BUCKET: 'dok',
      S3_ACCESS_KEY: 'ak',
      S3_SECRET_KEY: 'sk',
      S3_REGION: 'ap-southeast-3',
    }),
  );

  it('PUT: path-style ke bucket, kedaluwarsa sesuai permintaan, tipe & ukuran ikut ditandatangani', async () => {
    const url = new URL(
      await storage.presignPut('documents/pending/1/x.pdf', {
        contentType: 'application/pdf',
        size: 99,
        expiresInSeconds: 600,
      }),
    );
    expect(url.origin).toBe('http://localhost:9000');
    expect(url.pathname).toBe('/dok/documents/pending/1/x.pdf');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toMatch(
      /content-length/,
    );
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toMatch(/content-type/);
  });

  it('GET: kedaluwarsa ≤ 15 menit dan memaksa unduh dengan nama berkas', async () => {
    const url = new URL(
      await storage.presignGet('documents/a.pdf', {
        filename: 'Surat Kuasa.pdf',
        expiresInSeconds: 900,
      }),
    );
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
    expect(url.searchParams.get('response-content-disposition')).toContain(
      "filename*=UTF-8''Surat%20Kuasa.pdf",
    );
  });

  it('tanpa konfigurasi S3 → 503, bukan crash', async () => {
    const bare = new S3ObjectStorage(cfg({}));
    await expect(
      bare.presignGet('k', { filename: 'f', expiresInSeconds: 1 }),
    ).rejects.toThrow(/belum dikonfigurasi/);
  });
});
