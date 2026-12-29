import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { defaultBundleData } from '../../application/use-cases/load-play-bundle';
import type { PlayLang, PlayPrefs } from '../../domain/play-progress';
import { en, type PlayText } from '../play/i18n/en';
import { fr } from '../play/i18n/fr';
import { usePlayGateways } from '../play/PlayGateways';

const DICTIONARIES: Readonly<Record<PlayLang, PlayText>> = { en, fr };

export interface HomePlay {
  readonly t: PlayText;
  readonly lang: PlayLang;
  /** Saves the language in Play's preference, so Play opens in it too (BR-13). */
  readonly setLang: (lang: PlayLang) => void;
  /** The default bundle holds sample data; `false` while the index loads and when it fails. */
  readonly sample: boolean;
  /** How the read of the index stands, so that "no chip" can be told from "not read yet". */
  readonly index: 'loading' | 'loaded' | 'failed';
}

/** Home's view of Play: the shared language preference and the default bundle's data kind. */
export function useHomePlay(): HomePlay {
  const { bundle, progress } = usePlayGateways();
  const [prefs, setPrefs] = useState<PlayPrefs>(() => progress.loadPrefs());

  useEffect(() => {
    const root = document.documentElement;
    root.lang = prefs.lang;
    return () => {
      // The Lab is in English.
      root.lang = 'en';
    };
  }, [prefs.lang]);

  const data = useQuery({
    queryKey: ['play', 'index-data'],
    queryFn: () => defaultBundleData(bundle),
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return {
    t: DICTIONARIES[prefs.lang],
    lang: prefs.lang,
    setLang: (lang) => {
      // Aa is Play's: it is kept as stored.
      const next = { ...prefs, lang };
      setPrefs(next);
      progress.savePrefs(next);
    },
    sample: data.data === 'sample',
    index: data.isPending ? 'loading' : data.isError ? 'failed' : 'loaded',
  };
}
