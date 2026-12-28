import { describe, expect, it } from 'vitest';
import { ApiProblemError, PlayLoadFailed } from './errors';

describe('ApiProblemError', () => {
  it('carries the code, title and detail of the problem', () => {
    const error = new ApiProblemError({
      code: 'component_unavailable',
      title: 'The trip planner is not reachable',
      detail: 'No answer within 2 s.',
    });

    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('ApiProblemError');
    expect(error.code).toBe('component_unavailable');
    expect(error.title).toBe('The trip planner is not reachable');
    expect(error.detail).toBe('No answer within 2 s.');
    expect(error.message).toBe('The trip planner is not reachable: No answer within 2 s.');
  });
});

describe('PlayLoadFailed', () => {
  it('names the file that did not load, with its reason when known', () => {
    const plain = new PlayLoadFailed('city.json');
    expect(plain).toBeInstanceOf(Error);
    expect(plain.name).toBe('PlayLoadFailed');
    expect(plain.file).toBe('city.json');
    expect(plain.message).toBe('city.json could not be loaded');
    expect(new PlayLoadFailed('days.json', 'HTTP 404').message).toBe('days.json: HTTP 404');
  });
});
