
import { IsEmail, MaxLength } from 'class-validator';

export class ResendEmailOtpDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;
}