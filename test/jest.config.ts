import type { Config } from '@jest/types'

const config: Config.InitialOptions = {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '..',
  roots: ['src'],
  testRegex: '.*\\.spec\\.ts$',
  transformIgnorePatterns: [
    'node_modules/(?!(@nestjs)|(@fastify)|uuid|babel-jest|@faker-js/faker|@mikemajesty/zod-mock-schema/|path-to-regexp|canonicalize/)'
  ],
  transform: {
    '^.+\\.(t|j)s$': [
      '@swc/jest',
      {
        jsc: {
          target: 'es2024',
          parser: {
            syntax: 'typescript',
            decorators: true,
            dynamicImport: true
          },
          transform: {
            legacyDecorator: true,
            decoratorMetadata: true
          }
        },
        sourceMaps: 'inline'
      }
    ]
  },
  clearMocks: true,
  restoreMocks: true,
  setupFilesAfterEnv: ['<rootDir>/test/initialization.ts'],
  detectOpenHandles: true,
  forceExit: true,
  testEnvironment: 'node',
  collectCoverageFrom: ['**/*.ts'],
  coverageDirectory: './coverage',
  coverageReporters: ['json-summary', 'lcov'],
  moduleNameMapper: {
    '^@/test/(.*)$': '<rootDir>/test/$1',
    '^@/(.*)$': '<rootDir>/src/$1'
  }
}

export default config
