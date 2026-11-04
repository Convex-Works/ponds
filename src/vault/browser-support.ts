/** Browser identity only selects help copy. The actual picker API controls availability. */
export type BrowserName = 'Brave' | 'Chrome' | 'Edge' | 'Opera' | 'Vivaldi' | 'Firefox' | 'Safari' | 'unknown';

export interface BrowserNavigator {
  userAgent?: string;
  userAgentData?: { brands?: readonly { brand: string }[]; mobile?: boolean };
  brave?: { isBrave?: () => Promise<boolean> };
}

export async function detectBrowser(source: BrowserNavigator): Promise<BrowserName> {
  // Brave intentionally shares Chrome's UA string; prefer its own identification API.
  try { if (await source.brave?.isBrave?.()) return 'Brave'; }
  catch { /* Privacy settings may hide or reject browser identification. */ }

  const brands = source.userAgentData?.brands?.map(({ brand }) => brand.toLowerCase()) ?? [];
  const knownBrands: [string, BrowserName][] = [
    ['brave', 'Brave'], ['microsoft edge', 'Edge'], ['opera', 'Opera'],
    ['vivaldi', 'Vivaldi'], ['firefox', 'Firefox'], ['google chrome', 'Chrome'], ['safari', 'Safari'],
  ];
  for (const [brand, name] of knownBrands) if (brands.includes(brand)) return name;

  const ua = source.userAgent ?? '';
  // Check vendor-specific tokens before the Chrome/Safari compatibility tokens.
  if (/\bBrave\b/i.test(ua)) return 'Brave';
  if (/\bEdg(?:A|iOS)?\//i.test(ua)) return 'Edge';
  if (/\b(?:OPR|OPiOS|Opera)\//i.test(ua)) return 'Opera';
  if (/\bVivaldi\//i.test(ua)) return 'Vivaldi';
  if (/\b(?:Firefox|FxiOS)\//i.test(ua)) return 'Firefox';
  // A generic Chromium brand doesn't establish that this is Google Chrome.
  if (brands.length) return 'unknown';
  if (/\b(?:Chrome|CriOS)\//i.test(ua) && !/\bChromium\//i.test(ua)) return 'Chrome';
  if (/\bVersion\//i.test(ua) && /\bSafari\//i.test(ua)) return 'Safari';
  return 'unknown';
}

export interface FolderEnvironment {
  showDirectoryPicker?: unknown;
  secure?: boolean;
  mobile?: boolean;
}
export interface FolderHelp {
  message: string;
  detail: string;
  settingsUrl?: string;
  steps?: string[];
}

export function folderEnvironment(source: BrowserNavigator, target: { showDirectoryPicker?: unknown; isSecureContext?: boolean }): FolderEnvironment {
  return {
    showDirectoryPicker: target.showDirectoryPicker,
    secure: target.isSecureContext,
    mobile: source.userAgentData?.mobile === true || /Android|iPhone|iPad|iPod/i.test(source.userAgent ?? ''),
  };
}

/** null means setup is available, regardless of what browser name was detected. */
export function folderAccessHelp(browser: BrowserName, environment: FolderEnvironment): FolderHelp | null {
  if (typeof environment.showDirectoryPicker === 'function') return null;
  if (environment.secure === false) return {
    message: 'Folder access is unavailable on this page.',
    detail: 'Open Settings from the Ponds extension in your browser toolbar to choose your library folder.',
  };
  if (environment.mobile) return {
    message: 'Mobile browsers don’t let extensions open folders.',
    detail: 'Ponds keeps your library in a folder on your computer. Use it in a desktop browser with folder access, such as Chrome or Edge.',
  };
  if (browser === 'Brave') return {
    message: 'Folder access is turned off or unavailable in Brave.',
    settingsUrl: 'brave://flags/#file-system-access-api',
    steps: ['Set File System Access API to Enabled and relaunch Brave.', 'Return to Ponds and choose your library folder.'],
    detail: 'Ponds cannot enable this browser feature itself.',
  };
  if (browser === 'Firefox' || browser === 'Safari') return {
    message: `${browser} doesn’t let extensions open folders.`,
    detail: 'Ponds keeps your library in a folder on your computer, which needs a browser with folder access, such as Chrome or Edge.',
  };
  if (browser === 'Chrome' || browser === 'Edge') return {
    message: `Folder access is turned off or unavailable in ${browser}.`,
    detail: `Update ${browser}, then reopen Ponds Settings. If your browser is managed by an organization, ask your administrator whether file access is restricted.`,
  };
  if (browser === 'Opera' || browser === 'Vivaldi') return {
    message: `Folder access is unavailable in ${browser}.`,
    detail: `Update ${browser} and reopen Ponds Settings. If folder access remains unavailable, use a desktop browser with folder access, such as Chrome or Edge.`,
  };
  return {
    message: 'Folder access is turned off or unavailable in this browser.',
    detail: 'Use a desktop browser with folder access enabled, such as Chrome or Edge. Ponds cannot enable this browser feature itself.',
  };
}
