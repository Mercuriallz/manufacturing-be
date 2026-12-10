import { defineMachine } from '../../common/state-machine';

export type ClientStatus = 'lead' | 'aktif' | 'nonaktif' | 'diakhiri';
const perm = { action: 'update', subject: 'Client' };

/** Status relasi klien (ERD: clients.relationship_status). */
export const clientMachine = defineMachine<ClientStatus, object>('client', {
  lead: {
    activate: { to: 'aktif', permission: perm },
    drop: { to: 'diakhiri', permission: perm },
  },
  aktif: {
    deactivate: { to: 'nonaktif', permission: perm },
    terminate: { to: 'diakhiri', permission: perm },
  },
  nonaktif: {
    activate: { to: 'aktif', permission: perm },
    terminate: { to: 'diakhiri', permission: perm },
  },
});
