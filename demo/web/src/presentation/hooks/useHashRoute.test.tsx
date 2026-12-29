import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useHashRoute, useLabRoute, usePlayRoute } from './useHashRoute';

/** Sets the hash without an event, as a page that loads with it. */
function startAt(hash: string) {
  window.history.replaceState(null, '', `${window.location.pathname}${hash}`);
}

function changeHash(hash: string) {
  act(() => {
    startAt(hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
}

afterEach(() => {
  cleanup();
  startAt('');
});

describe('useHashRoute', () => {
  it('reads the route of the hash the page starts with and follows its changes', () => {
    startAt('#/lab');
    const { result } = renderHook(() => useHashRoute());
    expect(result.current.route).toEqual({ kind: 'lab', period: null });

    changeHash('#/play');
    expect(result.current.route).toEqual({ kind: 'play', step: 0 });

    changeHash('#/');
    expect(result.current.route.kind).toBe('home');
  });
});

// The Lab and Play stay mounted for one render after the hash has left them, when theirs is the
// first listener called: the route they read then must be the same object at every render, or
// a component that compares it with the one it saw renders without end.
describe('useLabRoute', () => {
  it.each(['#/', '#/play'])('reads %s as the Lab page, the same object at every render', (hash) => {
    startAt('#/lab');
    const { result, rerender } = renderHook(() => useLabRoute());

    changeHash(hash);
    const first = result.current.route;
    rerender();

    expect(first).toEqual({ kind: 'lab', period: null });
    expect(result.current.route).toBe(first);
  });
});

describe('usePlayRoute', () => {
  it.each(['#/', '#/lab'])('reads %s as S-2, the same object at every render', (hash) => {
    startAt('#/play/2');
    const { result, rerender } = renderHook(() => usePlayRoute());

    changeHash(hash);
    const first = result.current.route;
    rerender();

    expect(first).toEqual({ kind: 'play', step: 0 });
    expect(result.current.route).toBe(first);
  });
});
