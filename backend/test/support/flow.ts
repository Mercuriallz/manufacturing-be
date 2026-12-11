import { INestApplication } from '@nestjs/common';
import { ObjectStorage } from '../../src/modules/documents/object-storage';
import { as, Session, uniq } from './helpers';

export const V = '/api/v1';
export const PDF = 'application/pdf';

/** Storage palsu: "unggahan" = menambahkan key ke himpunan. */
export class FakeStorage extends ObjectStorage {
  files = new Set<string>();
  /** Isi berkas untuk pengujian yang membaca/menulis dari sisi server (tanda tangan elektronik). */
  blobs = new Map<string, Buffer>();
  get(key: string) {
    const b = this.blobs.get(key);
    return b
      ? Promise.resolve(b)
      : Promise.reject(new Error('berkas tidak ada'));
  }
  put(key: string, body: Buffer) {
    this.files.add(key);
    this.blobs.set(key, body);
    return Promise.resolve();
  }
  presignPut(key: string) {
    return Promise.resolve(`https://storage.test/put/${key}`);
  }
  presignGet(key: string) {
    return Promise.resolve(`https://storage.test/get/${key}`);
  }
  exists(key: string) {
    return Promise.resolve(this.files.has(key));
  }
}

export function flow(app: INestApplication, storage: FakeStorage) {
  const client = async (s: Session, extra: Record<string, unknown> = {}) =>
    (
      await as(app, s)
        .post(`${V}/clients`)
        .send({
          legalName: `PT ${uniq('K')}`,
          entityType: 'badan_usaha',
          ...extra,
        })
        .expect(201)
    ).body as { id: string; clientCode: string; warnings: { code: string }[] };

  const product = async (s: Session, clientId: string, name = 'Serum') =>
    (
      await as(app, s)
        .post(`${V}/products`)
        .send({ clientId, name })
        .expect(201)
    ).body as {
      id: string;
    };

  /** Unggah berkas palsu dan buat dokumen yang tertaut ke entitas; mengembalikan id dokumen. */
  const document = async (
    s: Session,
    links: { entityType: string; entityId: string }[],
    extra: Record<string, unknown> = {},
  ) => {
    const up = await as(app, s)
      .post(`${V}/documents/upload-url`)
      .send({ fileName: 'berkas.pdf', mimeType: PDF, size: 100 })
      .expect(200);
    storage.files.add(up.body.storagePath);
    const res = await as(app, s)
      .post(`${V}/documents`)
      .send({
        name: 'Berkas',
        docType: 'lampiran',
        docCategory: 'kerja_sama',
        storagePath: up.body.storagePath,
        mimeType: PDF,
        links,
        ...extra,
      })
      .expect(201);
    return res.body.id as string;
  };

  const transition = (
    s: Session,
    resource: string,
    id: string,
    action: string,
  ) => as(app, s).post(`${V}/${resource}/${id}/transitions`).send({ action });

  return { client, product, document, transition };
}
