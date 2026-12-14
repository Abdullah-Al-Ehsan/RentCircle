
import { Controller, Get } from '@nestjs/common';
import { CategoriesService } from './categories.service.js';



// Public: no login needed to browse categories.
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  list() {
    return this.categories.list();
  }
}