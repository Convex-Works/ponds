import { browser } from 'wxt/browser';
import { backupStatus } from '../backup/service';
import { ensureOffscreen } from './offscreen';

const ALARM = 'ponds-backup';
async function checkBackup() {
  const { config, revision } = await backupStatus();
  if (!config || (config.savedRevision === revision && !config.error && !config.saving)) return;
  await ensureOffscreen();
  // The offscreen handler acknowledges immediately; it owns the long-running job.
  await browser.runtime.sendMessage({ type: 'backup/kick', to: 'offscreen' });
}

export function setupBackup() {
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void checkBackup().catch((error) => console.warn('[ponds] backup check failed', error));
  });
  void (async () => {
    if (!(await browser.alarms.get(ALARM))) await browser.alarms.create(ALARM, { periodInMinutes: 1 });
    await checkBackup();
  })().catch((error) => console.warn('[ponds] backup startup failed', error));
}
