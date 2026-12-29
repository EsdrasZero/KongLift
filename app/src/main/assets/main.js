import { createApp } from './app.js';
import { createStorage } from './storage.js';

try {
  createApp({ window, storage: createStorage() }).start();
} catch (error) {
  console.error(error);
  document.getElementById('app').textContent = 'Não foi possível iniciar o app: o armazenamento local está indisponível.';
}
