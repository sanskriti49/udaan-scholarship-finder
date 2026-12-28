/** The one link checker this server process runs. */
import { refreshCatalogue } from '../catalogue/index.js';
import { createLinkChecker } from './linkChecker.js';

export const linkChecker = createLinkChecker({ onChange: refreshCatalogue });
