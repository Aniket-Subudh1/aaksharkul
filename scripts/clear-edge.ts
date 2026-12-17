import { clearEdge } from '@/lib/integrations/cdn';
import { log } from '@/lib/log';
import { DEPLOY_TAG } from '@/lib/schemas/common';

// M19b (EDG-03): run by the deploy once the new build answers. The CDN keeps what has the same name in every build
// until this clears it; the build's own files are named by their content and never need it.
log.info('edge', { result: await clearEdge([DEPLOY_TAG]) });
