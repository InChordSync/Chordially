import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build-content/**',
      '**/coverage/**',
      '**/node_modules/**',
      '**/dev-dist/**',
      '**/test-results/**',
      '**/playwright-report/**',
      'apps/api/src/generated/**',
      '.local/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    files: [
      'apps/web/**/*.{ts,tsx}',
      'apps/staff/src/**/*.{ts,tsx}',
      'apps/staff/test/**/*.{ts,tsx}',
    ],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // NestJS dependency injection uses parameter decorators and empty module classes.
    files: ['apps/api/**/*.ts'],
    rules: {
      '@typescript-eslint/no-extraneous-class': 'off',
      '@typescript-eslint/consistent-type-imports': 'off',
    },
  },
  // Architecture boundaries (R0-B). These are errors, not warnings: a violation fails CI.
  {
    // Subject-blind core: nothing here may know a subject. Subjects plug in through @chordially/extension-sdk.
    files: [
      'packages/contracts/src/**/*.ts',
      'packages/assessment-core/src/**/*.ts',
      'packages/mastery-engine/src/**/*.ts',
      'packages/content-tools/src/**/*.ts',
      'packages/offline-sync/src/**/*.ts',
      'packages/extension-sdk/src/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '@chordially/extension-math',
                '@chordially/extension-fixture',
                '@chordially/extension-math/*',
              ],
              message:
                'The core is subject-blind. Load subjects through the extension SDK, not by importing them.',
            },
            {
              group: ['**/apps/**', '@chordially/api', '@chordially/web'],
              message: 'Packages never import applications.',
            },
          ],
        },
      ],
    },
  },
  {
    // The contracts package is the bottom layer: it imports no other workspace package.
    files: ['packages/contracts/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@chordially/*'], message: 'contracts depends on nothing in the workspace.' },
          ],
        },
      ],
    },
  },
  {
    // Applications do not reach into each other; the browser app never takes server code or the database client.
    files: ['apps/web/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@chordially/api', '**/apps/api/**'],
              message: 'The web app talks to the API over HTTP only.',
            },
            {
              group: [
                '@prisma/client',
                '@chordially/extension-math',
                '@chordially/extension-fixture',
              ],
              message: 'Not available in the browser app.',
            },
          ],
        },
      ],
    },
  },
  {
    // Only the persistence adapters touch the database client.
    files: ['apps/api/src/**/*.ts'],
    ignores: [
      'apps/api/src/store/prisma.store.ts',
      'apps/api/src/platform/prisma.platform.store.ts',
      'apps/api/src/lifecycle/prisma.content.store.ts',
      'apps/api/src/commerce/prisma.commerce.store.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@prisma/client'],
              message: 'Use a store port; only the Prisma adapters import the client.',
            },
            {
              group: ['@chordially/web', '**/apps/web/**'],
              message: 'The API never imports the web app.',
            },
          ],
        },
      ],
    },
  },
);
