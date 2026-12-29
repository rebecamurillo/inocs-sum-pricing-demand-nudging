import { useCallback, useEffect, useState } from 'react';
import type { PlayRoute } from '../../domain/play-route';
import { parseRoute, serialiseAppRoute, type AppRoute, type LabRoute } from '../../domain/route';

const LAB = '#/lab';

/**
 * The route of the current hash. Home is every hash that is not a Lab link and is kept as typed;
 * a malformed Lab link is replaced by `#/lab` in place.
 */
function readRoute(): AppRoute {
  const parsed = parseRoute(window.location.hash);
  if (parsed.kind !== 'unparsable') return parsed;
  // replaceState, not an assignment: the bad link leaves no history entry to go back to.
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${window.location.search}${LAB}`,
  );
  return { kind: 'lab', period: null };
}

export function useHashRoute(): {
  route: AppRoute;
  navigate: (route: AppRoute) => void;
  /** Rewrites the hash in place: no history entry, no reload. */
  replace: (route: AppRoute) => void;
} {
  const [route, setRoute] = useState<AppRoute>(readRoute);

  useEffect(() => {
    const onChange = () => {
      setRoute(readRoute());
    };
    window.addEventListener('hashchange', onChange);
    return () => {
      window.removeEventListener('hashchange', onChange);
    };
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    window.location.hash = serialiseAppRoute(next);
  }, []);

  const replace = useCallback((next: AppRoute) => {
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}${serialiseAppRoute(next)}`,
    );
    setRoute(readRoute());
  }, []);

  return { route, navigate, replace };
}

// What the Lab and Play read while the hash is not theirs. One object each, not a new one per
// render: `hashchange` is rendered at once, listener by listener, so a shell whose listener is
// called before the app's (a page opened on its link) renders once more before the app unmounts
// it, and a shell that compares its route with the one it saw would then render without end
// ("Too many re-renders": a blank page after "← Home").
const LAB_PAGE: LabRoute = { kind: 'lab', period: null };
const PLAY_START: PlayRoute = { kind: 'play', step: 0 };

/**
 * The same hook for the Lab, which renders only on Lab routes: Home and Play read as the Lab's own
 * page.
 */
export function useLabRoute(): {
  route: LabRoute;
  navigate: (route: LabRoute) => void;
  replace: (route: LabRoute) => void;
} {
  const { route, navigate, replace } = useHashRoute();
  return {
    route: route.kind === 'home' || route.kind === 'play' ? LAB_PAGE : route,
    navigate,
    replace,
  };
}

/** The same hook for Play, which renders only on Play routes: any other route reads as S-2. */
export function usePlayRoute(): {
  route: PlayRoute;
  navigate: (route: PlayRoute) => void;
  replace: (route: PlayRoute) => void;
} {
  const { route, navigate, replace } = useHashRoute();
  return {
    route: route.kind === 'play' ? route : PLAY_START,
    navigate,
    replace,
  };
}
