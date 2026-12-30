import { describe, expect, it } from 'vitest';
import { getEffectivePerms } from './permissions';

const grantAll = JSON.stringify({ canViewLoiNhuan: true, canViewCost: true });

describe('cost price and carrier payables', () => {
  it('are visible to Admin and chief accountant', () => {
    for (const role of ['admin', 'ketoanTruong'] as const) {
      expect(getEffectivePerms(role)).toMatchObject({ canViewCost: true, canViewLoiNhuan: true });
    }
  });

  it('stay hidden from other roles even with a per-user override', () => {
    for (const role of ['ketoanVien', 'nhanvien', 'kho', 'laixe'] as const) {
      expect(getEffectivePerms(role, grantAll)).toMatchObject({ canViewCost: false, canViewLoiNhuan: false });
    }
  });
});
