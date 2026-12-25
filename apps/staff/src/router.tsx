import { createBrowserRouter, createMemoryRouter } from 'react-router-dom';
import type { RouteObject } from 'react-router-dom';
import { RequireAuth, RequireMfa, RequirePermission } from './auth/guards';
import { AuthoringHome } from './routes/authoring/AuthoringHome';
import { VersionWorkspace } from './routes/authoring/VersionWorkspace';
import { ReviewQueue } from './routes/review/ReviewQueue';
import { ReviewWorkspace } from './routes/review/ReviewWorkspace';
import { Releases } from './routes/releases/Releases';
import { subjectName } from './lib/unit';
import { AuditLog } from './routes/console/AuditLog';
import { ConsoleOverview } from './routes/console/ConsoleOverview';
import { ContentReleases } from './routes/console/ContentReleases';
import { Flags } from './routes/console/Flags';
import { StaffAdmin } from './routes/console/StaffAdmin';
import { NotFound } from './routes/Forbidden';
import { HomeRedirect } from './routes/HomeRedirect';
import { Mfa } from './routes/Mfa';
import { SignIn } from './routes/SignIn';
import { Pricing } from './routes/Pricing';
import { StudioIndex } from './routes/StudioIndex';
import { AppShell } from './shell/AppShell';
import { CONSOLE_PERMISSIONS } from './shell/nav';

export const routes: RouteObject[] = [
  { path: '/sign-in', element: <SignIn /> },
  {
    element: <RequireAuth />,
    children: [
      { path: '/mfa', element: <Mfa /> },
      {
        element: <RequireMfa />,
        children: [
          {
            element: <AppShell />,
            children: [
              { index: true, element: <HomeRedirect /> },
              {
                path: 'studio',
                handle: { crumb: 'Studio' },
                element: <RequirePermission anyOf={['content.read', 'billing.read']} />,
                children: [
                  { index: true, handle: { crumb: 'Overview' }, element: <StudioIndex /> },
                  {
                    path: 'pricing',
                    handle: { crumb: 'Subject access & pricing' },
                    element: <RequirePermission anyOf={['billing.read']} />,
                    children: [{ index: true, element: <Pricing /> }],
                  },
                  {
                    path: 'authoring',
                    handle: { crumb: 'Authoring' },
                    element: <RequirePermission anyOf={['content.edit']} />,
                    children: [
                      { index: true, element: <AuthoringHome /> },
                      {
                        path: ':subjectId/:versionId',
                        handle: {
                          crumb: (p: Record<string, string | undefined>) =>
                            `${subjectName(p['subjectId'] ?? '')} · version`,
                        },
                        element: <VersionWorkspace />,
                      },
                    ],
                  },
                  {
                    path: 'review',
                    handle: { crumb: 'Review' },
                    element: <RequirePermission anyOf={['content.review']} />,
                    children: [
                      { index: true, element: <ReviewQueue /> },
                      {
                        path: ':subjectId/:versionId',
                        handle: {
                          crumb: (p: Record<string, string | undefined>) =>
                            `${subjectName(p['subjectId'] ?? '')} · blind review`,
                        },
                        element: <ReviewWorkspace />,
                      },
                    ],
                  },
                  {
                    path: 'releases',
                    handle: { crumb: 'Releases' },
                    element: <RequirePermission anyOf={['content.read']} />,
                    children: [{ index: true, element: <Releases /> }],
                  },
                ],
              },
              {
                path: 'console',
                handle: { crumb: 'Console' },
                element: <RequirePermission anyOf={CONSOLE_PERMISSIONS} />,
                children: [
                  { index: true, handle: { crumb: 'Overview' }, element: <ConsoleOverview /> },
                  ...(
                    [
                      ['staff', 'Staff and roles', 'staff.manage', <StaffAdmin />],
                      ['audit', 'Audit log', 'audit.read', <AuditLog />],
                      ['flags', 'Feature flags', 'flags.manage', <Flags />],
                      ['content', 'Content releases', 'content.read', <ContentReleases />],
                    ] as const
                  ).map(([path, title, permission, page]) => ({
                    path,
                    handle: { crumb: title },
                    element: <RequirePermission anyOf={[permission]} />,
                    children: [{ index: true, element: page }],
                  })),
                ],
              },
              { path: '*', element: <NotFound /> },
            ],
          },
        ],
      },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
export const createTestRouter = (initial: string) =>
  createMemoryRouter(routes, { initialEntries: [initial] });
