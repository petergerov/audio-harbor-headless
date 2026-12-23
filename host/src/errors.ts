/**
 * Something the person at a remote can read and act on ("Folder not readable"). The API answers
 * with `status` and the message; any other error is a fault of the host and answers 500.
 */
export class HarborError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}
