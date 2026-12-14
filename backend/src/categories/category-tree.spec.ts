

import { describe, expect, it } from 'vitest';
import { buildCategoryTree } from './category-tree.js';
import type { Category } from './entities/category.entity.js';

const row = (over: Partial<Category>): Category => ({
  id: 'c1',
  parentId: null,
  name: 'Cameras',
  slug: 'cameras',
  checklist: [{ key: 'body', label: 'Body' }],
  minTrust: 0,
  needsApproval: false,
  enabled: true,
  position: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...over,
});

describe('buildCategoryTree', () => {
  it('returns an empty list when there are no categories', () => {
    expect(buildCategoryTree([])).toEqual([]);
  });

  it('builds the top level in the order the rows are given', () => {
    const tree = buildCategoryTree([
      row({ id: 'c2', slug: 'drones' }),
      row({ id: 'c1', slug: 'cameras' }),
    ]);

    expect(tree.map((node) => node.slug)).toEqual(['drones', 'cameras']);
  });

  it('nests children under their parent, at any depth', () => {
    const tree = buildCategoryTree([
      row({ id: 'c1', slug: 'cameras' }),
      row({ id: 'c2', slug: 'lenses', parentId: 'c1' }),
      row({ id: 'c3', slug: 'wide-lenses', parentId: 'c2' }),
    ]);

    expect(tree).toHaveLength(1);
    expect(tree[0].children.map((node) => node.slug)).toEqual(['lenses']);
    expect(tree[0].children[0].children.map((node) => node.slug)).toEqual(['wide-lenses']);
  });

  it('leaves out a child whose parent is not in the list', () => {
    const tree = buildCategoryTree([row({ id: 'c2', slug: 'lenses', parentId: 'missing' })]);

    expect(tree).toEqual([]);
  });

  it('exposes only the public fields', () => {
    const [node] = buildCategoryTree([row({})]);

    expect(Object.keys(node).sort()).toEqual([
      'checklist',
      'children',
      'id',
      'minTrust',
      'name',
      'needsApproval',
      'slug',
    ]);
  });
});