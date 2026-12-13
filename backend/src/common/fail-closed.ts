import { HttpException, Logger, ServiceUnavailableException } from '@nestjs/common';



export async function failClosed<T>(
  logger: Logger,
  message: string,
  action: () => Promise<T>,
): Promise<T> {
  try {
    return await action();
  } catch (err) {
    if (err instanceof HttpException) throw err;
    logger.error(`Redis problem: ${(err as Error).message}`);
    throw new ServiceUnavailableException(message);
  }
}