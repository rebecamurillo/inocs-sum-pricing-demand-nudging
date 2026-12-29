import { createContext, useContext, type ReactNode } from 'react';
import type { PlayBundleSource } from '../../application/ports/play-bundle-source';
import type { PlayProgressStore } from '../../application/ports/play-progress-store';

/** What Play reads from outside: its bundle and the device's storage. Never the API (PI-1). */
export interface PlayGateways {
  readonly bundle: PlayBundleSource;
  readonly progress: PlayProgressStore;
}

const PlayGatewaysContext = createContext<PlayGateways | null>(null);

/**
 * Hands Play's gateways to the components below: the composition root builds the real ones,
 * tests pass fakes (as `hooks/gateways.tsx` does for the Lab).
 */
export function PlayGatewaysProvider({
  gateways,
  children,
}: {
  gateways: PlayGateways;
  children: ReactNode;
}) {
  return <PlayGatewaysContext.Provider value={gateways}>{children}</PlayGatewaysContext.Provider>;
}

export function usePlayGateways(): PlayGateways {
  const gateways = useContext(PlayGatewaysContext);
  if (gateways === null) {
    throw new Error('usePlayGateways must be called below a PlayGatewaysProvider.');
  }
  return gateways;
}
