import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export enum RentalStatus {
  REQUESTED = 'REQUESTED',
  ACCEPTED = 'ACCEPTED',
  ACTIVE = 'ACTIVE',
  RETURNED = 'RETURNED',
  COMPLETED = 'COMPLETED',
  REJECTED = 'REJECTED',
  EXPIRED = 'EXPIRED',
  CANCELLED = 'CANCELLED',
  DISPUTED = 'DISPUTED',
}

export enum DepositStatus {
  HELD = 'HELD',
  RETURNED = 'RETURNED',
  PARTIALLY_KEPT = 'PARTIALLY_KEPT',
  KEPT = 'KEPT',
}

@Entity('rentals')
export class Rental {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'item_id', type: 'uuid' })
  itemId!: string;

  @Column({ name: 'renter_id', type: 'uuid' })
  renterId!: string;

  @Column({ name: 'owner_id', type: 'uuid' })
  ownerId!: string;

  @Column({ name: 'start_at', type: 'timestamptz' })
  startAt!: Date;

  @Column({ name: 'end_at', type: 'timestamptz' })
  endAt!: Date;

  @Column({
    type: 'enum',
    enum: RentalStatus,
    enumName: 'rental_status',
    default: RentalStatus.REQUESTED,
  })
  status!: RentalStatus;

  @Column({ name: 'daily_rate', type: 'numeric', precision: 12, scale: 2 })
  dailyRate!: string;

  @Column({ name: 'rent_total', type: 'numeric', precision: 12, scale: 2 })
  rentTotal!: string;

  @Column({ type: 'numeric', precision: 12, scale: 2, default: 0 })
  deposit!: string;

  @Column({
    name: 'deposit_status',
    type: 'enum',
    enum: DepositStatus,
    enumName: 'deposit_status',
    nullable: true,
  })
  depositStatus!: DepositStatus | null;

  @Column({ type: 'jsonb', default: () => `'{}'` })
  rules!: Record<string, unknown>;

  @Column({ name: 'respond_by', type: 'timestamptz' })
  respondBy!: Date;

  @Column({ name: 'picked_up_at', type: 'timestamptz', nullable: true })
  pickedUpAt!: Date | null;

  @Column({ name: 'returned_at', type: 'timestamptz', nullable: true })
  returnedAt!: Date | null;

  @Column({ name: 'closed_by', type: 'uuid', nullable: true })
  closedBy!: string | null;

  @Column({ name: 'close_reason', type: 'text', nullable: true })
  closeReason!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}