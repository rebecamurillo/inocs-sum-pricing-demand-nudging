import { PlayShell } from '../play/PlayShell';
import { useHashRoute } from '../hooks/useHashRoute';
import { Home } from './Home';
import { LabShell } from './LabShell';

/** Play at `#/play` and `#/play/1` … `#/play/5`; the Lab at `#/lab…`; Home at every other hash. */
export function App() {
  const { route } = useHashRoute();
  if (route.kind === 'play') return <PlayShell />;
  return route.kind === 'home' ? <Home /> : <LabShell />;
}
