import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BlockedDate } from './entities/blocked-date.entity.js';
import { ItemPhoto } from './entities/item-photo.entity.js';
import { Item } from './entities/item.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([Item, ItemPhoto, BlockedDate])],
})
export class ItemsModule {}