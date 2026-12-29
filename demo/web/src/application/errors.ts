/**
 * The API could not be reached, or it answered with a problem document.
 * `code` is the stable machine-readable name the screen decides from.
 */
export class ApiProblemError extends Error {
  readonly code: string;
  readonly title: string;
  readonly detail: string;

  constructor(problem: { code: string; title: string; detail: string }) {
    super(`${problem.title}: ${problem.detail}`);
    this.name = 'ApiProblemError';
    this.code = problem.code;
    this.title = problem.title;
    this.detail = problem.detail;
  }
}

/** A file of the Play bundle did not load: HTTP error, network error or a refused document. */
export class PlayLoadFailed extends Error {
  readonly file: string;

  constructor(file: string, reason?: string) {
    super(reason === undefined ? `${file} could not be loaded` : `${file}: ${reason}`);
    this.name = 'PlayLoadFailed';
    this.file = file;
  }
}
