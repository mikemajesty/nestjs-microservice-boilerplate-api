/**
 * @see https://github.com/mikemajesty/nestjs-microservice-boilerplate-api/blob/master/guides/setup/husky.md
 */

const { existsSync, readdirSync } = require('fs')
const { resolve } = require('path')

const rootPath = process.cwd()
const sourcePath = resolve(rootPath, 'src')

const getDirectories = (source) => {
  if (!existsSync(source)) return []

  return readdirSync(source, { withFileTypes: true })
    .filter((dirent) => dirent.isDirectory())
    .map((dirent) => dirent.name)
}

const scopes = new Set()

// Automatically discovers scopes from src subdirectories.
for (const directory of getDirectories(sourcePath)) {
  const directoryPath = resolve(sourcePath, directory)

  for (const scope of getDirectories(directoryPath)) {
    scopes.add(scope)
  }
}

const customScopes = [
  'remove',
  'revert',
  'conflict',
  'config',
  'entity',
  'utils',
  'deps',
  'modules',
  'migration',
  'core',
  'swagger',
  'usecases',
  'ci',
  'github',
  'workflow',
  'none',
  'coverage',
  'build',
  'changelog',
  'IaC',
  'gitops',
  'observability',
  'global',
  'infra',
  `guides`,
  `agent`,
  `artillery`
]

customScopes.forEach((scope) => scopes.add(scope))

module.exports = {
  extends: ['@commitlint/config-conventional'],

  ignores: [(message) => /^chore\(release\):.*\[skip ci\]$/.test(message)],

  rules: {
    'scope-empty': [2, 'never'],
    'scope-enum': [2, 'always', [...scopes]]
  }
}
