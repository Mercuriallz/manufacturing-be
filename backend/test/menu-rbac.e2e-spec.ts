import { INestApplication } from '@nestjs/common';
import { V } from './support/flow';
import { as, createApp, loginAs } from './support/helpers';

type Perm = { module: string; action: string; scope: string };

/** RBAC menu: modul yang tampil di sidebar disimpan sebagai role_permissions aksi `menu`, terpisah dari izin data. */
describe('Menu per peran / RBAC menu (e2e)', () => {
  let app: INestApplication;
  beforeAll(async () => {
    app = await createApp();
  });
  afterAll(() => app.close());

  const me = async (role: string) => {
    const l = await loginAs(app, role);
    return (await as(app, l.session).get(`${V}/me`).expect(200)).body as {
      menuModules: string[];
    };
  };

  it('/me memuat modul menu per peran sesuai bawaan', async () => {
    const legal = (await me('LEGAL')).menuModules;
    expect(legal).toEqual(
      expect.arrayContaining(['termination_letters', 'projects_agreements']),
    );
    for (const m of ['inventory', 'production', 'delivery', 'clients'])
      expect(legal).not.toContain(m);
    const fin = (await me('FINANCE')).menuModules;
    expect(fin).toContain('invoices_payments');
    // Dashboard tersedia di menu semua peran (menu pertama)
    expect(fin).toContain('dashboard');
    expect((await me('PIC_TEKNIS')).menuModules).toContain('dashboard');
    expect(fin).not.toContain('inventory');
    expect((await me('PIC_TEKNIS')).menuModules).not.toContain(
      'invoices_payments',
    );
    expect((await me('DIR')).menuModules).toContain('users_config');
  });

  it('Direktur mengubah menu peran lewat PUT /roles/:id/permissions; izin data tidak ikut berubah', async () => {
    const dir = await loginAs(app, 'DIR');
    const roles = (await as(app, dir.session).get(`${V}/roles`).expect(200))
      .body as { id: string; code: string; rolePermissionsByRole: Perm[] }[];
    const fin = roles.find((r) => r.code === 'FINANCE')!;
    const original = fin.rolePermissionsByRole;
    expect(original.some((p) => p.action === 'menu')).toBe(true);
    try {
      await as(app, dir.session)
        .put(`${V}/roles/${fin.id}/permissions`)
        .send({
          permissions: [
            ...original,
            { module: 'qc', action: 'menu', scope: 'all' },
          ],
        })
        .expect(200);
      expect((await me('FINANCE')).menuModules).toContain('qc');
      // menu bukan izin: Finance tetap ditolak membaca data QC
      const f = await loginAs(app, 'FINANCE');
      await as(app, f.session).get(`${V}/qc-records`).expect(403);
    } finally {
      await as(app, dir.session)
        .put(`${V}/roles/${fin.id}/permissions`)
        .send({ permissions: original })
        .expect(200);
    }
    expect((await me('FINANCE')).menuModules).not.toContain('qc');
  });

  it('menghapus menu tidak menghapus izin data, dan hanya Direktur boleh mengubah', async () => {
    const dir = await loginAs(app, 'DIR');
    const roles = (await as(app, dir.session).get(`${V}/roles`).expect(200))
      .body as { id: string; code: string; rolePermissionsByRole: Perm[] }[];
    const legal = roles.find((r) => r.code === 'LEGAL')!;
    const original = legal.rolePermissionsByRole;
    try {
      await as(app, dir.session)
        .put(`${V}/roles/${legal.id}/permissions`)
        .send({ permissions: original.filter((p) => p.action !== 'menu') })
        .expect(200);
      expect((await me('LEGAL')).menuModules).toEqual([]);
      const l = await loginAs(app, 'LEGAL');
      await as(app, l.session).get(`${V}/agreements`).expect(200); // data tetap bisa dibaca
    } finally {
      await as(app, dir.session)
        .put(`${V}/roles/${legal.id}/permissions`)
        .send({ permissions: original })
        .expect(200);
    }
    const cs = await loginAs(app, 'CS');
    await as(app, cs.session)
      .put(`${V}/roles/${legal.id}/permissions`)
      .send({ permissions: [] })
      .expect(403);
    await as(app, dir.session)
      .put(`${V}/roles/${legal.id}/permissions`)
      .send({ permissions: [{ module: 'x', action: 'menu', scope: 'all' }] })
      .expect(400); // modul tidak dikenal ditolak
  });
});
