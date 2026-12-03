/* Точка входа: Vue 3 + Pinia 3 + Vue Router 4, всё из CDN, без сборки. */
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { router } from './router.js';
import App from './App.js';

const app = createApp(App);

app.use(createPinia());   // сторы — до роутера: экраны читают их сразу
app.use(router);
app.mount('#app');
