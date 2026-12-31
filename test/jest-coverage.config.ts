export default {
  moduleFileExtensions: ['js', 'json', 'ts'],
  rootDir: '../src/core',
  testRegex: '.*\\.spec\\.ts$',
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
  setupFilesAfterEnv: ['<rootDir>/../../test/initialization.ts'],
  testEnvironment: 'node',
  collectCoverage: true,
  clearMocks: true,
  restoreMocks: true,
  coverageThreshold: {
    global: {
      branches: 100,
      functions: 100,
      lines: 100,
      statements: 100
    }
  },
  collectCoverageFrom: ['**/*.ts'],
  coverageDirectory: '../../coverage',
  coverageReporters: ['json-summary', 'lcov'],
  moduleNameMapper: {
    '^@/test/(.*)$': '<rootDir>/../../test/$1',
    '^@/(.*)$': '<rootDir>/../../src/$1'
  }
}
