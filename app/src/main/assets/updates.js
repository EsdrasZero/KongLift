import { APP_VERSION } from './backup.js';

export const RELEASES_URL = 'https://github.com/EsdrasZero/KongLift/releases/latest';

export function createBridgeUpdateIO(bridge) {
  return {
    installedVersion() {
      try {
        const version = bridge.installedVersion();
        return typeof version === 'string' && version.length > 0 ? version : APP_VERSION;
      } catch {
        return APP_VERSION;
      }
    },
    openReleases() {
      try {
        return bridge.openReleasesPage() === true;
      } catch {
        return false;
      }
    },
  };
}

export function createBrowserUpdateIO(win) {
  return {
    installedVersion: () => APP_VERSION,
    openReleases() {
      try {
        win.open(RELEASES_URL, '_blank', 'noopener,noreferrer');
        return true;
      } catch {
        return false;
      }
    },
  };
}

export const selectUpdateIO = (scope) =>
  scope.AndroidUpdates ? createBridgeUpdateIO(scope.AndroidUpdates) : createBrowserUpdateIO(scope);
