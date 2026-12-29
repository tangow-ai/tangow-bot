import { describe, expect, it, vi } from "vitest";
import { withTransactionRetry } from "./transaction-retry.js";

describe("withTransactionRetry", () => {
  it("replays a transaction Postgres refused at commit", async () => {
    // The pg adapter's own error when COMMIT fails: no Prisma code, the Postgres code on its cause.
    const refused = Object.assign(new Error("TransactionWriteConflict"), {
      cause: { originalCode: "40001", kind: "TransactionWriteConflict" },
    });
    const operation = vi.fn().mockRejectedValueOnce(refused).mockResolvedValueOnce("done");
    await expect(withTransactionRetry(operation)).resolves.toBe("done");
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("does not replay an error that is not a conflict", async () => {
    const duplicate = Object.assign(new Error("UniqueConstraintViolation"), {
      cause: { originalCode: "23505" },
    });
    const operation = vi.fn().mockRejectedValue(duplicate);
    await expect(withTransactionRetry(operation)).rejects.toBe(duplicate);
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
