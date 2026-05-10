import {
  SQSClient,
  ReceiveMessageCommand,
  DeleteMessageCommand,
} from '@aws-sdk/client-sqs';
import { Prisma, PrismaClient } from '@prisma/client';
import env from '../config/env';
import logger from '../config/logger';
import { executeTransferInTransaction } from '../modules/transaction/service/settleTransfer';

const log = logger.child({ component: 'worker' });

const sqs = new SQSClient({
  region: env.AWS_REGION,
});

const prisma = new PrismaClient();

let shuttingDown = false;

function installShutdownHandlers(): void {
  const onStop = (signal: string) => {
    log.info({ signal }, 'Señal de apagado recibida');
    shuttingDown = true;
  };

  process.on('SIGTERM', () => onStop('SIGTERM'));
  process.on('SIGINT', () => onStop('SIGINT'));
}

async function alreadyProcessed(eventId: string): Promise<boolean> {
  const existing = await prisma.processedEvent.findUnique({
    where: { eventId },
  });

  return !!existing;
}

async function markProcessed(eventId: string): Promise<void> {
  await prisma.processedEvent.create({
    data: { eventId },
  });
}

async function handleMessage(msg: any): Promise<void> {
  const body = JSON.parse(msg.Body);
  const { type, eventId } = body;

  if (!eventId) {
    throw new Error('eventId requerido para idempotencia');
  }

  if (await alreadyProcessed(eventId)) {
    log.warn({ eventId }, 'Evento duplicado, ignorando');
    return;
  }

  switch (type) {
    case 'process_transfer':
      await prisma.$transaction(async (tx) => {
        // 👉 llamás tu lógica existente
        await processTransferFromMessage(body, tx);
      });
      break;

    case 'fraud_check':
      await handleFraudCheck(body);
      break;

    default:
      log.warn({ type }, 'Tipo de evento desconocido');
      return;
  }

  await markProcessed(eventId);
}

async function processTransferFromMessage(body: any, tx: any) {
  const { fromUser, toUser, amount, transactionId } = body;

  await executeTransferInTransaction(
    tx,
    fromUser as { id: string; balance: Prisma.Decimal; version: number },
    toUser as { id: string; balance: Prisma.Decimal; version: number },
    Number(amount),
    String(transactionId),
  );
}

async function handleFraudCheck(body: any) {
  log.info({ body }, 'Procesando antifraude (placeholder)');
  // lógica fake por ahora
}

async function poll(queueUrl: string): Promise<void> {
  while (!shuttingDown) {
    try {
      const res = await sqs.send(
        new ReceiveMessageCommand({
          QueueUrl: queueUrl,
          MaxNumberOfMessages: 10,
          WaitTimeSeconds: 20,
          VisibilityTimeout: 30,
        }),
      );

      const messages = res.Messages ?? [];

      if (messages.length === 0) {
        continue;
      }

      await Promise.all(
        messages.map(async (msg) => {
          try {
            await handleMessage(msg);

            await sqs.send(
              new DeleteMessageCommand({
                QueueUrl: queueUrl,
                ReceiptHandle: msg.ReceiptHandle!,
              }),
            );

            log.info('Mensaje procesado y eliminado');
          } catch (err) {
            log.error({ err, msg }, 'Error procesando mensaje');
            // 👇 no borramos → SQS reintenta
          }
        }),
      );
    } catch (err) {
      log.error({ err }, 'Error en polling SQS');
      await new Promise((r) => setTimeout(r, 2000)); // pequeño backoff
    }
  }
}

async function idleUntilShutdown(): Promise<void> {
  log.warn(
    'SQS_QUEUE_URL no configurado: worker en espera (útil para probar el contenedor sin AWS)',
  );
  while (!shuttingDown) {
    await new Promise((r) => setTimeout(r, 5_000));
  }
}

async function main(): Promise<void> {
  installShutdownHandlers();

  log.info(
    {
      nodeEnv: env.NODE_ENV,
      awsRegion: env.AWS_REGION,
      sqsConfigured: Boolean(env.SQS_QUEUE_URL),
    },
    'Worker iniciado',
  );

  if (!env.SQS_QUEUE_URL) {
    await idleUntilShutdown();
  } else {
    await poll(env.SQS_QUEUE_URL);
  }

  log.info('Worker finalizado correctamente');
}

main().catch((err) => {
  log.error({ err }, 'Worker crasheó');
  process.exit(1);
});
