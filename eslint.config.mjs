
import js from '@eslint/js';
import pluginJest from 'eslint-plugin-jest';
import pluginSecurity from 'eslint-plugin-security';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      '**/.eslintrc.js',
      'src/infra/database/postgres/migrations',
      'src/infra/database/mongo/migrations',
      'src/utils/collection.ts',
      'scripts/*',
      '**/commitlint.config.js',
      '**/ecosystem.config.js',
      '**/*.md',
      'src/libs/i18n/languages/i18n.generated.ts'
    ]
  },

  js.configs.recommended,

  {
    files: ['**/*.ts', '**/*.js'],

    plugins: {
      '@typescript-eslint': tseslint.plugin,
      'simple-import-sort': simpleImportSort,
      jest: pluginJest,
      security: pluginSecurity
    },

    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.jest,
        ...(pluginJest.environments?.globals?.globals || {})
      },
      parser: tseslint.parser,
      parserOptions: {
        project: 'tsconfig.json',
        tsconfigRootDir: import.meta.dirname,
        sourceType: 'module',
        ecmaVersion: 2022
      }
    },

    rules: {
      'no-console': ['error', { allow: ['error'] }],

      // TypeScript-specific style
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          prefer: 'type-imports',
          fixStyle: 'separate-type-imports'
        }
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_'
        }
      ],
      'no-unused-vars': 'off',

      // Security
      'security/detect-unsafe-regex': 'error',
      'security/detect-object-injection': 'off',
      'security/detect-non-literal-regexp': 'off',
      'security/detect-possible-timing-attacks': 'off',

      // Imports
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',

      // JavaScript
      'object-shorthand': 'error',

      // Jest
      'jest/no-disabled-tests': 'warn',
      'jest/no-focused-tests': 'error',
      'jest/no-identical-title': 'error',
      'jest/prefer-to-have-length': 'warn',
      'jest/valid-expect': 'error'
    }
  },

  {
    files: ['**/*.ts'],
    rules: {
      'no-undef': 'off'
    }
  }
)
