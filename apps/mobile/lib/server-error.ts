const FOR_THE_PERSON = Symbol("forThePerson");

/** A failure whose message was written for the person, by the server or by the app. */
export function explainedError(message: string): Error {
  return Object.assign(new Error(message), { [FOR_THE_PERSON]: true });
}

/**
 * The words written for the person about a failure, or `""` when there are none (the call never
 * got an answer, or the error is technical), so a save shows its reason only when there is one.
 */
export function serverMessage(error: unknown): string {
  return error instanceof Error && FOR_THE_PERSON in error ? error.message : "";
}
