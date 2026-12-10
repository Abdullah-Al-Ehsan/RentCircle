
export abstract class SmsAdapter {
  abstract send(to: string, body: string): Promise<void>;
}