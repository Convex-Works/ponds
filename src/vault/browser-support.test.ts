import { describe, expect, it } from 'vitest';
import { detectBrowser, folderAccessHelp, folderEnvironment, type BrowserName } from './browser-support';

const chromeUA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/142.0.0.0 Safari/537.36';
const brand = (...names: string[]) => ({ brands: names.map((name) => ({ brand: name })) });

describe('browser identification for folder help', () => {
  it('identifies Brave even when its UA and hints look like Chrome', async () => {
    expect(await detectBrowser({
      userAgent: chromeUA,
      userAgentData: brand('Chromium', 'Google Chrome'),
      brave: { isBrave: async () => true },
    })).toBe('Brave');
  });

  it.each([
    ['Brave', 'Brave'], ['Microsoft Edge', 'Edge'], ['Google Chrome', 'Chrome'],
    ['Opera', 'Opera'], ['Vivaldi', 'Vivaldi'], ['Firefox', 'Firefox'], ['Safari', 'Safari'],
  ] as const)('recognizes the %s brand among Chromium and placeholder brands', async (hint, expected) => {
    expect(await detectBrowser({ userAgent: chromeUA, userAgentData: brand('Not/A)Brand', 'Chromium', hint) })).toBe(expected);
  });

  it('falls back to hints if Brave identification rejects', async () => {
    expect(await detectBrowser({
      userAgentData: brand('Brave', 'Chromium'),
      brave: { isBrave: async () => { throw new Error('Unavailable'); } },
    })).toBe('Brave');
  });

  it.each([
    [`${chromeUA} Edg/142.0.0.0`, 'Edge'],
    [`${chromeUA} OPR/124.0.0.0`, 'Opera'],
    [`${chromeUA} Vivaldi/7.0.0.0`, 'Vivaldi'],
    ['Mozilla/5.0 Gecko/20100101 Firefox/144.0', 'Firefox'],
    ['Mozilla/5.0 AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15', 'Safari'],
    [chromeUA, 'Chrome'],
  ] as const)('uses vendor UA tokens without mistaking compatibility tokens: %s', async (userAgent, expected) => {
    expect(await detectBrowser({ userAgent })).toBe(expected);
  });

  it('does not equate a generic Chromium brand with Google Chrome', async () => {
    expect(await detectBrowser({ userAgent: chromeUA, userAgentData: brand('Not A Brand', 'Chromium') })).toBe('unknown');
  });

  it('keeps unidentified browsers generic', async () => {
    expect(await detectBrowser({})).toBe('unknown');
    expect(await detectBrowser({ userAgent: 'A private browser' })).toBe('unknown');
    expect(await detectBrowser({ userAgent: chromeUA, userAgentData: brand('Helium', 'Chromium') })).toBe('unknown');
  });
});

describe('folder setup availability and help', () => {
  const browsers: BrowserName[] = ['Brave', 'Chrome', 'Edge', 'Opera', 'Vivaldi', 'Firefox', 'Safari', 'unknown'];

  it.each(browsers)('shows setup whenever the API exists, including in %s', (browser) => {
    expect(folderAccessHelp(browser, { showDirectoryPicker: () => {} })).toBeNull();
  });

  it.each(browsers)('shows actionable help instead of setup when the API is missing in %s', (browser) => {
    const help = folderAccessHelp(browser, {});
    expect(help?.message).toBeTruthy();
    expect(help?.detail ?? help?.steps).toBeTruthy();
    if (browser !== 'Brave') expect(JSON.stringify(help)).not.toContain('brave://');
  });

  it('shows the flag and relaunch steps only for detected desktop Brave', () => {
    const help = folderAccessHelp('Brave', { secure: true, mobile: false });
    expect(help?.settingsUrl).toBe('brave://flags/#file-system-access-api');
    expect(help?.steps?.join(' ')).toContain('Enabled and relaunch Brave');
    expect(help?.steps?.join(' ')).toContain('choose your library folder');
  });

  it.each(['Chrome', 'Edge'] as const)('suggests updates and administrator help for %s without guessing a flag', (browser) => {
    const help = folderAccessHelp(browser, {});
    expect(help?.detail).toContain(`Update ${browser}`);
    expect(help?.detail).toContain('administrator');
    expect(help?.settingsUrl).toBeUndefined();
  });

  it.each(['Firefox', 'Safari'] as const)('explains the unavailable feature in %s without suggesting an invented setting', (browser) => {
    expect(folderAccessHelp(browser, {})?.message).toContain(`${browser} doesn’t let extensions open folders`);
    expect(folderAccessHelp(browser, {})?.detail).toContain('Chrome or Edge');
    expect(folderAccessHelp(browser, {})?.settingsUrl).toBeUndefined();
  });

  it('gives mobile guidance rather than a desktop Brave flag', () => {
    const environment = folderEnvironment({ userAgentData: { mobile: true } }, {});
    const help = folderAccessHelp('Brave', environment);
    expect(help?.message).toContain('Mobile browsers');
    expect(help?.settingsUrl).toBeUndefined();
  });

  it('recognizes mobile UAs if hints are absent', () => {
    expect(folderEnvironment({ userAgent: 'Mozilla/5.0 (Linux; Android 16)' }, {}).mobile).toBe(true);
  });

  it('directs insecure contexts back to the extension rather than blaming browser configuration', () => {
    const help = folderAccessHelp('Brave', { secure: false });
    expect(help?.detail).toContain('Ponds extension');
    expect(help?.settingsUrl).toBeUndefined();
  });

  it('does not accept a non-callable picker as API support', () => {
    expect(folderAccessHelp('unknown', { showDirectoryPicker: true })).not.toBeNull();
  });
});
