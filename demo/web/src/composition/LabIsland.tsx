import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { App } from '../presentation/components/App';
import { GatewaysProvider } from '../presentation/hooks/gateways';
import { MapFactoryProvider } from '../presentation/map/MapContext';
import { PlayGatewaysProvider } from '../presentation/play/PlayGateways';
import { createGateways, createPlayGateways } from './gateways';
import { createMapLibreMap } from './map-factory';

// One island holds the providers and the app (Home, Play or the Lab): React context does not
// cross the boundary between two Astro islands, so a provider cannot wrap the shell from the page.
export default function LabIsland() {
  const [gateways] = useState(createGateways);
  const [playGateways] = useState(createPlayGateways);
  const [queryClient] = useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <GatewaysProvider gateways={gateways}>
        <PlayGatewaysProvider gateways={playGateways}>
          <MapFactoryProvider factory={createMapLibreMap}>
            <App />
          </MapFactoryProvider>
        </PlayGatewaysProvider>
      </GatewaysProvider>
    </QueryClientProvider>
  );
}
