
import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class ResetPasswordDto {
  // 32 random bytes in base64url are always exactly 43 characters.
  @Matches(/^[A-Za-z0-9_-]{43}$/, { message: 'token is invalid' })
  token!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  newPassword!: string;
}