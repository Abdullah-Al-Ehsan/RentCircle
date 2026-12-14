
import type { Category, ChecklistItem } from './entities/category.entity.js';




export interface CategoryNode {
  id: string;
  name: string;
  slug: string;
  minTrust: number;
  needsApproval: boolean;
  checklist: ChecklistItem[];
  children: CategoryNode[];
}

function toNode(row: Category): CategoryNode {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    minTrust: row.minTrust,
    needsApproval: row.needsApproval,
    checklist: row.checklist,
    children: [],
  };
}


// Builds the tree from a flat list. The order of the rows is kept at every level.

export function buildCategoryTree(rows: Category[]): CategoryNode[] {
  const pairs = rows.map((row) => ({ row, node: toNode(row) }));
  const byId = new Map(pairs.map(({ row, node }) => [row.id, node]));

  const roots: CategoryNode[] = [];
  for (const { row, node } of pairs) {
    if (row.parentId === null) roots.push(node);
    else byId.get(row.parentId)?.children.push(node);
  }
  return roots;
}