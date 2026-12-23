// Inlined at build time; `node build` has no package.json next to it.
import { version } from '../../../../package.json';

/** The app's version, as `GET /.well-known/kemiri-assistant` reports it (AUTH.md). */
export const SERVER_VERSION = version;
