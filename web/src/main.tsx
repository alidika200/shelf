import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { routes } from './App';
import { createQueryClient } from './api';
import '@fontsource-variable/dm-sans/wght.css';
import '@fontsource-variable/lora/wght.css';
import '@fontsource-variable/lora/wght-italic.css';
import './styles/base.css';
import './styles/home.css';
import './styles/catalog.css';
import './styles/books.css';
import './styles/reviews.css';
import './styles/moderation.css';
import './styles/shelves.css';

const client = createQueryClient();
const router = createBrowserRouter(routes);

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root is missing from index.html');
}

createRoot(container).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
