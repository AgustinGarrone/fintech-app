import {
  Prisma,
  TransactionStatus as TransactionStatusEnum,
} from '@prisma/client';
import { ProblemError } from '../../../errors/ProblemError';
import { LogManager } from '../../../utils/logManager';

type TxClient = {
  user: {
    updateMany: (args: {
      where: { id: string; version: number };
      data: {
        balance: Prisma.Decimal;
        version: { increment: number };
      };
    }) => Promise<{ count: number }>;
  };
};

export async function executeTransferInTransaction(
  tx: TxClient,
  fromUser: { id: string; balance: Prisma.Decimal; version: number },
  toUser: { id: string; balance: Prisma.Decimal; version: number },
  amount: number,
  transactionId: string,
): Promise<void> {
  const logManager = LogManager.getInstance();
  const fromBalance = Number(fromUser.balance);
  const toBalance = Number(toUser.balance);

  const fromUserUpdated = await tx.user.updateMany({
    where: {
      id: fromUser.id,
      version: fromUser.version,
    },
    data: {
      balance: new Prisma.Decimal(fromBalance - amount),
      version: { increment: 1 },
    },
  });

  if (fromUserUpdated.count === 0) {
    const error = ProblemError.conflict(
      'El saldo del usuario emisor fue modificado. Por favor, reintenta la transacción.',
      {
        userId: fromUser.id,
        expectedVersion: fromUser.version,
      },
    );

    logManager.logError({
      level: 'warn',
      message:
        'Error al procesar transferencia: conflicto de versión en usuario emisor',
      error: error,
      userId: fromUser.id,
      transactionId: transactionId,
      metadata: {
        fromUserId: fromUser.id,
        toUserId: toUser.id,
        amount,
        expectedVersion: fromUser.version,
      },
    });

    throw error;
  }

  const toUserUpdated = await tx.user.updateMany({
    where: {
      id: toUser.id,
      version: toUser.version,
    },
    data: {
      balance: new Prisma.Decimal(toBalance + amount),
      version: { increment: 1 },
    },
  });

  if (toUserUpdated.count === 0) {
    const error = ProblemError.conflict(
      'El saldo del usuario receptor fue modificado. Por favor, reintenta la transacción.',
      {
        userId: toUser.id,
        expectedVersion: toUser.version,
      },
    );

    logManager.logError({
      level: 'warn',
      message:
        'Error al procesar transferencia: conflicto de versión en usuario receptor',
      error: error,
      userId: fromUser.id,
      transactionId: transactionId,
      metadata: {
        fromUserId: fromUser.id,
        toUserId: toUser.id,
        amount,
        expectedVersion: toUser.version,
      },
    });

    throw error;
  }

  logManager.logTransaction({
    event: 'transfer',
    transactionId: transactionId,
    userId: fromUser.id,
    amount,
    currency: 'ARS',
    previousBalance: fromBalance,
    newBalance: fromBalance - amount,
    status: TransactionStatusEnum.APPROVED,
    metadata: {
      success: true,
      toUserId: toUser.id,
    },
  });
}
