/// <reference types="astro/client" />

// The build's own settings (see `composition/site.ts`); both are unset in the default build.
interface ImportMetaEnv {
  readonly PUBLIC_STATIC_SITE?: string;
  readonly PUBLIC_REPOSITORY_URL?: string;
}
