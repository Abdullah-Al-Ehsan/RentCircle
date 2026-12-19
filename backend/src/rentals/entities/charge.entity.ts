import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

export enum ChargeKind {
  RENT = 'RENT',
  LATE_FEE = 'LATE_FEE',
  CANCEL_FEE = 'CANCEL_FEE',
  EXTENSION = 'EXTENSION',
  DAMAGE = 'DAMAGE',
}

export enum ChargeStatus {
  OWED = 'OWED',
  PAID = 'PAID',
  WAIVED = 'WAIVED',
}

// Cash ledger: who owes whom how much. The system never moves money, it only records it.
// Only the status can change, and only from OWED (the database enforces both).
@Entity('charges')
export class Charge {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'rental_id', type: 'uuid' })
  rentalId!: string;

  @Column({ type: 'enum', enum: ChargeKind, enumName: 'charge_kind' })
  kind!: ChargeKind;

  @Column({ type: 'numeric', precision: 12, scale: 2 })
  amount!: string;

  @Column({ name: 'payer_id', type: 'uuid' })
  payerId!: string;

  @Column({ name: 'payee_id', type: 'uuid' })
  payeeId!: string;

  @Column({
    type: 'enum',
    enum: ChargeStatus,
    enumName: 'charge_status',
    default: ChargeStatus.OWED,
  })
  status!: ChargeStatus;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt!: Date;
}