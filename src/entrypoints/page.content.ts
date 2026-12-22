// The popup can close as soon as this script starts. Confirmation and
// comments belong to the page even when the popup is gone.

import { confirmSave, showNotePanel } from '@/selector/note-panel';
import { request } from '@/shared/messages';

export default defineContentScript({
  registration: 'runtime',
  noScriptStartedPostMessage: true,
  main() {
    if (window.__pondsSelector?.recording) return 'recording';
    if (window.__pondsNotePanel || window.__pondsSelector) {
      window.__pondsNotePanel?.destroy();
      window.__pondsSelector?.destroy();
      requestAnimationFrame(() => requestAnimationFrame(capture));
    } else capture();
  },
});

function capture() {
  void request('capture/page', { to: 'background' }).then(
    (result) => confirmSave(result ?? { ok: false, error: 'Couldn’t save this page.' }),
    () => void showNotePanel({ ok: false, error: 'Couldn’t reach Ponds. Try again.' }),
  );
}
