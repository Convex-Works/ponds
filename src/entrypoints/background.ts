import { setupCapture } from '@/background/capture';
import { setupOffscreen } from '@/background/offscreen';
import { setupLifecycle } from '@/background/lifecycle';
import { setupBackup } from '@/background/backup';

export default defineBackground(() => {
  setupCapture();
  setupOffscreen();
  setupLifecycle();
  setupBackup();
});
