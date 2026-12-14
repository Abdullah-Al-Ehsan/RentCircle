
import { describe, expect, it, vi } from 'vitest';
import { SettingsService } from './settings.service.js';

function makeService(rows: { key: string; value: unknown }[]) {
  const repo = {
    find: vi.fn(() => Promise.resolve(rows)),
    findOneBy: vi.fn(({ key }: { key: string }) =>
      Promise.resolve(rows.find((row) => row.key === key) ?? null),
    ),
  };
  return new SettingsService(repo as never);
}

const rows = [
  { key: 'max_rental_days', value: 7 },
  { key: 'reminder_hours_before_return', value: [24, 2] },
];

describe('SettingsService', () => {
  it('getAll returns every setting as a key to value object', async () => {
    await expect(makeService(rows).getAll()).resolves.toEqual({
      max_rental_days: 7,
      reminder_hours_before_return: [24, 2],
    });
  });

  it('get returns the stored value as it is, without changing it', async () => {
    const service = makeService(rows);

    await expect(service.get<number>('max_rental_days')).resolves.toBe(7);
    await expect(service.get<number[]>('reminder_hours_before_return')).resolves.toEqual([24, 2]);
  });

  it('get throws a clear error for a setting that does not exist', async () => {
    await expect(makeService(rows).get('nope')).rejects.toThrow(
      'Setting "nope" is missing. Has the settings migration run?',
    );
  });
});