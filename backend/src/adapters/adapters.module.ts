import { Global, Module } from '@nestjs/common';
import { ConsoleEmailAdapter } from './console-email.adapter.js';
import { ConsoleSmsAdapter } from './console-sms.adapter.js';
import { EmailAdapter } from './email.adapter.js';
import { SmsAdapter } from './sms.adapter.js';


@Global()
@Module({
  providers: [
    { provide: EmailAdapter, useClass: ConsoleEmailAdapter },
    { provide: SmsAdapter, useClass: ConsoleSmsAdapter },
  ],
  exports: [EmailAdapter, SmsAdapter],
})
export class AdaptersModule {}