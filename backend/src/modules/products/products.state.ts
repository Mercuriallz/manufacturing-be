import { defineMachine } from '../../common/state-machine';

export type SampleStatus =
  | 'belum'
  | 'pengembangan'
  | 'siap'
  | 'menunggu'
  | 'revisi'
  | 'disetujui'
  | 'batal';
const perm = { action: 'update', subject: 'Product' };

/**
 * Status sampel produk (BRD §8). Transisi ke `disetujui` SENGAJA belum ada: FR-PR-02 mewajibkan Berita Acara persetujuan
 * pada iterasi sampel (`sample_iterations`), yang dikerjakan di L7. Sampai itu ada, status tidak bisa dipalsukan lewat
 * transisi generik.
 */
export const productMachine = defineMachine<SampleStatus, object>('product', {
  belum: {
    start_development: { to: 'pengembangan', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
  pengembangan: {
    mark_ready: { to: 'siap', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
  siap: {
    send_to_client: { to: 'menunggu', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
  menunggu: {
    request_revision: { to: 'revisi', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
  revisi: {
    restart_development: { to: 'pengembangan', permission: perm },
    cancel: { to: 'batal', permission: perm },
  },
});
