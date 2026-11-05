import { setupCapture } from '@/background/capture';
import { setupOffscreen } from '@/background/offscreen';
import { setupLifecycle } from '@/background/lifecycle';
import { setupX } from '@/background/x';

export default defineBackground(() => {
  setupCapture();
  setupOffscreen();
  setupLifecycle();
  setupX();
});
