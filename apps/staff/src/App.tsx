import { RouterProvider } from 'react-router-dom';
import { AuthProvider } from './auth/AuthProvider';
import type { AuthProviderProps } from './auth/AuthProvider';
import type { createAppRouter } from './router';

export function App({
  router,
  ...auth
}: { router: ReturnType<typeof createAppRouter> } & Omit<AuthProviderProps, 'children'>) {
  return (
    <AuthProvider {...auth}>
      <RouterProvider router={router} />
    </AuthProvider>
  );
}
