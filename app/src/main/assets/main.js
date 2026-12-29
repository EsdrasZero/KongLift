import { createApp } from './app.js';
import { createStorage } from './storage.js';

try {
  const app = createApp({ window, storage: createStorage() });
  window.handleAndroidBack = app.handleBack;
  app.start();
} catch (error) {
  console.error(error);
  document.getElementById('app').textContent = 'Não foi possível iniciar o app: os dados salvos não puderam ser lidos.';
}
