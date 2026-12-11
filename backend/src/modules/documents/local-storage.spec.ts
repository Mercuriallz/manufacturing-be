import { ConfigService } from '@nestjs/config';
import * as os from 'node:os';
import * as path from 'node:path';
import { LocalObjectStorage, LocalToken } from './object-storage';

const make = (secret?: string) =>
  new LocalObjectStorage({
    get: (k: string) =>
      ({
        STORAGE_LOCAL_DIR: path.join(os.tmpdir(), 'maklon-spec'),
        SESSION_SECRET: secret,
      })[k],
  } as unknown as ConfigService<never, true>);

const tokenOf = (url: string) => url.split('/').pop()!;

describe('LocalObjectStorage', () => {
  it('URL unggah memuat tipe, ukuran, dan masa berlaku yang dapat diverifikasi', async () => {
    const s = make('rahasia');
    const url = await s.presignPut('documents/pending/1/a.pdf', {
      contentType: 'application/pdf',
      size: 99,
      expiresInSeconds: 600,
    });
    expect(url.startsWith('/api/v1/files/local/')).toBe(true);
    const t = s.verify(tokenOf(url), Date.now()) as LocalToken;
    expect(t).toMatchObject({
      op: 'put',
      key: 'documents/pending/1/a.pdf',
      contentType: 'application/pdf',
      size: 99,
    });
  });

  it('NEGATIF: token kedaluwarsa, diubah, atau ditandatangani rahasia lain ditolak', async () => {
    const s = make('rahasia');
    const url = await s.presignGet('k/x.pdf', {
      filename: 'x.pdf',
      expiresInSeconds: 60,
    });
    const token = tokenOf(url);
    expect(s.verify(token, Date.now() + 120_000)).toBeNull(); // kedaluwarsa
    const [body, sig] = token.split('.');
    const tampered = Buffer.from(
      JSON.stringify({
        ...(JSON.parse(Buffer.from(body, 'base64url').toString()) as object),
        key: 'rahasia/lain.pdf',
      }),
    ).toString('base64url');
    expect(s.verify(`${tampered}.${sig}`, Date.now())).toBeNull(); // isi diubah
    expect(make('rahasia-lain').verify(token, Date.now())).toBeNull(); // rahasia beda
    expect(s.verify('bukan-token', Date.now())).toBeNull();
  });

  it('NEGATIF: kunci yang keluar dari folder penyimpanan ditolak', () => {
    const s = make('rahasia');
    expect(() => s.resolve('../../etc/passwd')).toThrow();
    expect(() => s.resolve('documents/../../x')).toThrow();
    expect(s.resolve('documents/a.pdf')).toContain('maklon-spec');
  });
});
