import { PlayShell } from '../play/PlayShell';
import { useHashRoute } from '../hooks/useHashRoute';
import { useSite } from '../hooks/site';
import { Home } from './Home';
import { LabShell } from './LabShell';
import { LabStaticNotice } from './LabStaticNotice';

/** Play at `#/play` and `#/play/1` … `#/play/5`; the Lab at `#/lab…`; Home at every other hash. */
export function App() {
  const { route } = useHashRoute();
  const { staticSite } = useSite();
  if (route.kind === 'play') return <PlayShell />;
  if (route.kind === 'home') return <Home />;
  // A static site serves no API: the Lab, which polls it, is not mounted there.
  return staticSite ? <LabStaticNotice /> : <LabShell />;
}
