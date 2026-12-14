
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { buildCategoryTree, type CategoryNode } from './category-tree.js';
import { Category } from './entities/category.entity.js';



@Injectable()
export class CategoriesService {
  constructor(@InjectRepository(Category) private readonly categories: Repository<Category>) {}

  // The public view: only enabled categories, as a tree, in display order.
  async list(): Promise<CategoryNode[]> {
    const rows = await this.categories.find({
      where: { enabled: true },
      order: { position: 'ASC', name: 'ASC' },
    });
    return buildCategoryTree(rows);
  }
}