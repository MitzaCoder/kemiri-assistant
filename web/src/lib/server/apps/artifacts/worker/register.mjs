// Registers the extension-adding resolver for the artifact build worker.
import { register } from 'node:module';

register('./loader.mjs', import.meta.url);
