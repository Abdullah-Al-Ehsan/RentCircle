import { Injectable, Logger } from '@nestjs/common';
import { SmsAdapter } from './sms.adapter.js';

@Injectable()
export class ConsoleSmsAdapter extends SmsAdapter {
  private readonly logger = new Logger('Sms');

  send(to: string, body: string): Promise<void> {
    this.logger.log(`To: ${to}\n${body}`);
    return Promise.resolve();
  }
}