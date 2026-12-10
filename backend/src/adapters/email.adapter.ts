
export abstract class EmailAdapter {
  abstract send(to: string, subject: string, body: string): Promise<void>;
}