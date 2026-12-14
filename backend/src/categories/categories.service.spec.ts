
import { describe, expect, it, vi } from 'vitest';
import { CategoriesService } from './categories.service.js';
import type { Category } from './entities/category.entity.js';

const row = (over: Partial<Category>): Category => ({
  id: 'c1',
  parentId: null,
  name: 'Cameras',
  slug: 'cameras',
  checklist: [],
  minTrust: 0,
  needsApproval: false,
  enabled: true,
  position: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

function makeService(rows: Category[]) {
  const repo = { find: vi.fn(() => Promise.resolve(rows)) };
  return { service: new CategoriesService(repo as never), repo };
}

describe('CategoriesService.list', () => {
  it('asks only for enabled categories, ordered by position and then name', async () => {
    const { service, repo } = makeService([]);

    await service.list();

    expect(repo.find).toHaveBeenCalledWith({
      where: { enabled: true },
      order: { position: 'ASC', name: 'ASC' },
    });
  });

  it('returns the categories as a tree', async () => {
    const { service } = makeService([
      row({ id: 'c1', slug: 'cameras' }),
      row({ id: 'c2', slug: 'lenses', parentId: 'c1' }),
    ]);

    const tree = await service.list();

    expect(tree.map((node) => node.slug)).toEqual(['cameras']);
    expect(tree[0].children.map((node) => node.slug)).toEqual(['lenses']);
  });
});