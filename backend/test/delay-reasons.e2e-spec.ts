import { INestApplication } from '@nestjs/common';
import { ObjectStorage } from '../src/modules/documents/object-storage';
import { FakeStorage, flow, V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Reason = {
  id: string;
  name: string;
  party: string;
  requiresNote: boolean;
};
type Reasons = { data: Reason[] };

/** BRD §23, FR-TK-03: task yang menunggu atau perlu revisi wajib punya kategori penyebab; "Lainnya" wajib catatan. */
describe('Penyebab keterlambatan task (e2e)', () => {
  let app: INestApplication;
  const storage = new FakeStorage();
  let f: ReturnType<typeof flow>;

  beforeAll(async () => {
    app = await createApp({ overrides: [[ObjectStorage, storage]] });
    f = flow(app, storage);
  });
  afterAll(() => app.close());

  async function newTask(session: Parameters<typeof as>[1], cs: string) {
    const client = await f.client(session);
    const t = await as(app, session)
      .post(`${V}/tasks`)
      .send({
        entityType: 'clients',
        entityId: client.id,
        title: 'Tunggu dokumen',
        picUserId: cs,
        evidenceRequired: false,
      })
      .expect(201);
    const id = (t.body as { id: string }).id;
    await as(app, session)
      .post(`${V}/tasks/${id}/transitions`)
      .send({ action: 'start' })
      .expect(200);
    return id;
  }

  it('menunggu klien ditolak tanpa penyebab, lolos setelah penyebab dipilih; kembali dikerjakan melepas penyebab', async () => {
    const cs = await loginAs(app, 'CS');
    const reasons = (
      await as(app, cs.session).get(`${V}/delay-reasons`).expect(200)
    ).body as Reasons;
    expect(reasons.data).toHaveLength(11);
    const docs = reasons.data.find((r) => r.name === 'Menunggu dokumen klien')!;
    expect(docs.party).toBe('klien');

    const id = await newTask(cs.session, cs.user.id.toString());
    const blocked = await as(app, cs.session)
      .post(`${V}/tasks/${id}/transitions`)
      .send({ action: 'wait_client' })
      .expect(422);
    expect(
      (blocked.body as { reasons: { code: string }[] }).reasons.map(
        (r) => r.code,
      ),
    ).toContain('DELAY_REASON_REQUIRED');

    await as(app, cs.session)
      .put(`${V}/tasks/${id}/delay-reason`)
      .send({ delayReasonId: docs.id })
      .expect(200);
    await as(app, cs.session)
      .post(`${V}/tasks/${id}/transitions`)
      .send({ action: 'wait_client' })
      .expect(200);
    const waiting = await as(app, cs.session).get(`${V}/tasks/${id}`);
    expect((waiting.body as { delayReasonId: string }).delayReasonId).toBe(
      docs.id,
    );

    await as(app, cs.session)
      .post(`${V}/tasks/${id}/transitions`)
      .send({ action: 'resume' })
      .expect(200);
    const resumed = await as(app, cs.session).get(`${V}/tasks/${id}`);
    expect(
      (resumed.body as { delayReasonId: string | null }).delayReasonId,
    ).toBeNull();
  });

  it('"Lainnya" wajib catatan; penyebab tidak dikenal ditolak; PIC lain tanpa akses ditolak', async () => {
    const cs = await loginAs(app, 'CS');
    const pic = await loginAs(app, 'PIC_TEKNIS');
    const reasons = (
      await as(app, cs.session).get(`${V}/delay-reasons`).expect(200)
    ).body as Reasons;
    const other = reasons.data.find((r) => r.name === 'Lainnya')!;
    expect(other.requiresNote).toBe(true);

    const id = await newTask(cs.session, cs.user.id.toString());
    const noNote = await as(app, cs.session)
      .put(`${V}/tasks/${id}/delay-reason`)
      .send({ delayReasonId: other.id })
      .expect(422);
    expect(
      (noNote.body as { reasons: { code: string }[] }).reasons[0].code,
    ).toBe('DELAY_NOTE_REQUIRED');
    await as(app, cs.session)
      .put(`${V}/tasks/${id}/delay-reason`)
      .send({ delayReasonId: '999999' })
      .expect(422);
    // PIC Teknis tidak ditugaskan pada task ini (scope assigned) → tidak terlihat
    await as(app, pic.session)
      .put(`${V}/tasks/${id}/delay-reason`)
      .send({ delayReasonId: other.id, note: 'x' })
      .expect(404);

    await as(app, cs.session)
      .put(`${V}/tasks/${id}/delay-reason`)
      .send({
        delayReasonId: other.id,
        note: 'Menunggu keputusan pihak ketiga',
      })
      .expect(200);
    await as(app, cs.session)
      .post(`${V}/tasks/${id}/transitions`)
      .send({ action: 'wait_internal' })
      .expect(200);
  });

  it('filter needsDelayReason menampilkan task menunggu tanpa penyebab, task selesai tidak bisa diubah penyebabnya', async () => {
    const cs = await loginAs(app, 'CS');
    const id = await newTask(cs.session, cs.user.id.toString());
    // task berjalan biasa (tidak terlambat, tidak menunggu) tidak termasuk
    const before = await as(app, cs.session)
      .get(`${V}/tasks?needsDelayReason=true&pageSize=100`)
      .expect(200);
    expect(
      (before.body as { data: { id: string }[] }).data.some((t) => t.id === id),
    ).toBe(false);

    await as(app, cs.session)
      .post(`${V}/tasks/${id}/transitions`)
      .send({ action: 'complete' })
      .expect(200);
    const reasons = (
      await as(app, cs.session).get(`${V}/delay-reasons`).expect(200)
    ).body as Reasons;
    await as(app, cs.session)
      .put(`${V}/tasks/${id}/delay-reason`)
      .send({ delayReasonId: reasons.data[0].id })
      .expect(422);
  });
});
