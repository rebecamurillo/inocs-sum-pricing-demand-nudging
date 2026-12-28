import { createContext, useContext, type ReactNode } from 'react';
import { ROOT_SITE, type Site } from '../../domain/site';

// Without a provider the site is the default build's: a domain root with the API beside it.
const SiteContext = createContext<Site>(ROOT_SITE);

interface SiteProviderProps {
  site: Site;
  children: ReactNode;
}

/**
 * Hands the build's site (base path, static or not) to the components below. The composition
 * root reads it from the build's settings; `presentation` may not import `composition`.
 */
export function SiteProvider({ site, children }: SiteProviderProps) {
  return <SiteContext.Provider value={site}>{children}</SiteContext.Provider>;
}

export function useSite(): Site {
  return useContext(SiteContext);
}
