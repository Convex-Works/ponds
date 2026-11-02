import { backupStatus, type BackupStatus } from './service';

export function createBackupStatus() {
  let value = $state.raw<BackupStatus | null>(null);
  let error = $state<string | null>(null);
  let alive = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  async function refresh() {
    try { value = await backupStatus(); error = null; }
    catch { error = 'Backup status could not be read.'; }
  }
  function start() {
    alive = true;
    async function poll() {
      await refresh();
      if (alive) timer = setTimeout(() => void poll(), 2000);
    }
    void poll();
    return () => { alive = false; clearTimeout(timer); };
  }
  return { get value() { return value; }, get error() { return error; }, refresh, start };
}
