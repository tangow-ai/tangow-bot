const MAX_TRANSACTION_ATTEMPTS = 3;
const RETRYABLE_DATABASE_CODES = new Set(["40001", "40P01"]);

type DatabaseError = {
  code?: unknown;
  cause?: { originalCode?: unknown };
  meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
};

/**
 * A conflict reaches here as Prisma's P2034, as Prisma's error wrapping the driver's, or as the
 * driver's own error when Postgres refuses the statement that ends the transaction.
 */
export function databaseErrorCodes(error: unknown) {
  if (!error || typeof error !== "object") return {};
  const { code, cause, meta } = error as DatabaseError;
  const databaseCode = meta?.driverAdapterError?.cause?.originalCode ?? cause?.originalCode;
  return { code, databaseCode };
}

function isRetryableTransactionConflict(error: unknown): boolean {
  const { code, databaseCode } = databaseErrorCodes(error);
  return (
    code === "P2034" ||
    (typeof databaseCode === "string" && RETRYABLE_DATABASE_CODES.has(databaseCode))
  );
}

export async function withTransactionRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!isRetryableTransactionConflict(error) || attempt >= MAX_TRANSACTION_ATTEMPTS) {
        throw error;
      }
    }
  }
}
