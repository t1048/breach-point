import { ReviewApp } from './ReviewApp';

const root = document.getElementById('app');
if (!root) {
  throw new Error('#app element not found');
}

const app = new ReviewApp(root);

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    app.destroy();
  });
}
