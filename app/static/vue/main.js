/* Точка входа: Vue 3 + Pinia 3, всё из CDN, без сборки. */
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.js';

createApp(App).use(createPinia()).mount('#app');
