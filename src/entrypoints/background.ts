import { setupCapture } from '@/background/capture';
import { setupOffscreen } from '@/background/offscreen';
import { setupLifecycle } from '@/background/lifecycle';

export default defineBackground(() => {
  setupCapture();
  setupOffscreen();
  setupLifecycle();
});
