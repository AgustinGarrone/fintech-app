import { SendMessageCommand } from '@aws-sdk/client-sqs';
import env from '../../config/env';
import logger from '../../config/logger';
import { SQS_CLIENT } from './sqsClient';

export type TransactionMessage = {
  transactionId: string;
  userId: string;
  amount: number;
  eventId: string;
  type: string;
};

/**
 * Encola un mensaje en SQS. Si `SQS_QUEUE_URL` no está definido, no hace nada (dev sin cola).
 * Credenciales: en local vía `.env` o perfil AWS; en ECS vía task role (sin keys en env).
 */
export async function sendTransactionMessage(
  data: TransactionMessage,
): Promise<void> {
  const queueUrl = env.SQS_QUEUE_URL;
  if (!queueUrl) {
    logger.debug(
      { transactionId: data.transactionId },
      'SQS_QUEUE_URL no configurado; se omite el envío a la cola',
    );
    return;
  }

  const command = new SendMessageCommand({
    QueueUrl: queueUrl,
    MessageBody: JSON.stringify(data),
    MessageGroupId: data.userId,
    MessageDeduplicationId: data.transactionId,
  });

  await SQS_CLIENT.send(command);
}
