
import { Injectable, Logger } from '@nestjs/common';
import { EmailAdapter } from './email.adapter.js';


@Injectable()
export class ConsoleEmailAdapter extends EmailAdapter {
  private readonly logger = new Logger('Email');

  send(to: string, subject: string, body: string): Promise<void> {
    this.logger.log(`To: ${to} | Subject: ${subject}\n${body}`);
    return Promise.resolve();
  }
}