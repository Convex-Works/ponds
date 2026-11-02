import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  status: vi.fn(), ensure: vi.fn(), getAlarm: vi.fn(), createAlarm: vi.fn(), send: vi.fn(), addListener: vi.fn(),
}));
vi.mock('wxt/browser', () => ({ browser: {
  alarms: { get: mocks.getAlarm, create: mocks.createAlarm, onAlarm: { addListener: mocks.addListener } },
  runtime: { sendMessage: mocks.send },
} }));
vi.mock('../backup/service', () => ({ backupStatus: mocks.status }));
vi.mock('./offscreen', () => ({ ensureOffscreen: mocks.ensure }));
import { setupBackup } from './backup';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getAlarm.mockResolvedValue(undefined);
  mocks.status.mockResolvedValue({ config: null, revision: 0 });
});

describe('background backup scheduling', () => {
  it('recreates a missing alarm after restart without opening a document for an unconfigured library', async () => {
    setupBackup();
    await vi.waitFor(() => expect(mocks.status).toHaveBeenCalled());
    expect(mocks.createAlarm).toHaveBeenCalledWith('ponds-backup', { periodInMinutes: 1 });
    expect(mocks.ensure).not.toHaveBeenCalled();
  });

  it('starts pending backups in the offscreen document without a library tab', async () => {
    mocks.status.mockResolvedValue({ config: { savedRevision: 1 }, revision: 2 });
    setupBackup();
    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalledWith({ type: 'backup/kick', to: 'offscreen' }));
    expect(mocks.ensure).toHaveBeenCalled();
  });

  it('uses each alarm to pick up changes and retries jobs interrupted during a forced backup', async () => {
    mocks.status.mockResolvedValue({ config: { savedRevision: 1 }, revision: 1 });
    setupBackup();
    await vi.waitFor(() => expect(mocks.status).toHaveBeenCalled());
    expect(mocks.send).not.toHaveBeenCalled();
    mocks.status.mockResolvedValue({ config: { savedRevision: 1, saving: true }, revision: 1 });
    mocks.addListener.mock.calls[0]![0]({ name: 'ponds-backup' });
    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
  });
});
