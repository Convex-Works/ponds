// Injected on demand to read the page with Defuddle. TODO(capture)
import type { PageExtract } from '@/shared/types';

export default defineContentScript({
  registration: 'runtime',
  main(): PageExtract | null {
    return null;
  },
});
