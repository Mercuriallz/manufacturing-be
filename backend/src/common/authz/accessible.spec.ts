import { AbilityBuilder } from '@casl/ability';
import { createPrismaAbility } from '@casl/prisma';
import { ForbiddenException } from '@nestjs/common';
import type { AppAbility } from './ability.factory';
import { accessibleWhere } from './accessible';

function abilityOf(setup: (b: AbilityBuilder<AppAbility>) => void) {
  const b = new AbilityBuilder<AppAbility>(createPrismaAbility);
  setup(b);
  return b.build();
}

describe('accessibleWhere', () => {
  it('gagal tertutup: tanpa aturan untuk subject itu, ditolak (bukan filter kosong yang meloloskan semua baris)', () => {
    const ability = abilityOf((b) => b.can('read', 'Task'));
    expect(() => accessibleWhere(ability, 'read', 'Client')).toThrow(
      ForbiddenException,
    );
  });

  it('aksi yang tidak dimiliki juga ditolak walau subject dimiliki untuk aksi lain', () => {
    const ability = abilityOf((b) => b.can('read', 'Client'));
    expect(() => accessibleWhere(ability, 'update', 'Client')).toThrow(
      ForbiddenException,
    );
  });

  it('scope all menghasilkan filter yang bukan OR kosong, scope bersyarat memuat kondisinya', () => {
    const all = abilityOf((b) => b.can('read', 'Client'));
    expect(accessibleWhere(all, 'read', 'Client')).not.toEqual({ OR: [] });
    const own = abilityOf((b) =>
      b.can('read', 'Client', { createdBy: 5n } as never),
    );
    expect(
      JSON.stringify(accessibleWhere(own, 'read', 'Client'), (_, v) =>
        typeof v === 'bigint' ? v.toString() : v,
      ),
    ).toContain('"createdBy":"5"');
  });
});
