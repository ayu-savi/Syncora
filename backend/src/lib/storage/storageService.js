import { LocalStorageProvider } from './localStorage.js';

let activeProvider = null;

export function getStorageProvider() {
  if (!activeProvider) {
    activeProvider = new LocalStorageProvider();
  }
  return activeProvider;
}

export function setStorageProvider(provider) {
  activeProvider = provider;
}

export function resetStorageProvider() {
  activeProvider = null;
}

