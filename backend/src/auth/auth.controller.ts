import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendEmailOtpDto } from './dto/resend-email-otp.dto/resend-email-otp.dto.js';
import { VerifyEmailDto } from './dto/verify-email.dto/verify-email.dto.js';
import { ForgotPasswordDto } from './dto/forgot-password.dto.js';
import { ResetPasswordDto } from './dto/reset-password.dto.js';
import { PasswordResetService } from './password-reset.service.js';




const COOKIE_NAME = 'refresh_token';



@Controller('auth')
export class AuthController {

  constructor(
    private readonly auth: AuthService,
    private readonly passwordReset: PasswordResetService,
  ) { }


  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }


  @Post('verify-email')
  @HttpCode(200)
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.auth.verifyEmail(dto);
  }

  @Post('resend-email-otp')
  @HttpCode(200)
  resendEmailOtp(@Body() dto: ResendEmailOtpDto) {
    return this.auth.resendEmailOtp(dto);
  }



  @Post('forgot-password')
  @HttpCode(200)
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.passwordReset.requestReset(dto.email);
  }



  @Post('reset-password')
  @HttpCode(200)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.passwordReset.reset(dto.token, dto.newPassword);
  }




  @Post('login')
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.auth.login(dto, this.device(req), req.ip ?? 'unknown');
    this.setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
    return { accessToken: result.accessToken, user: result.user };
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[COOKIE_NAME] as string | undefined;
    try {
      const result = await this.auth.refresh(token, this.device(req));
      this.setRefreshCookie(res, result.refreshToken, result.refreshExpiresAt);
      return { accessToken: result.accessToken, user: result.user };
    } catch (err) {
      this.clearRefreshCookie(res);
      throw err;
    }
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.cookies?.[COOKIE_NAME] as string | undefined);
    this.clearRefreshCookie(res);
  }

  private device(req: Request): string | null {
    return req.headers['user-agent']?.slice(0, 200) ?? null;
  }

  private setRefreshCookie(res: Response, token: string, expires: Date) {
    res.cookie(COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/api/v1/auth',
      expires,
    });
  }

  private clearRefreshCookie(res: Response) {
    res.clearCookie(COOKIE_NAME, { path: '/api/v1/auth' });
  }
}