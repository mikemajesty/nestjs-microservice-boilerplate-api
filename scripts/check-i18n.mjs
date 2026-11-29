import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { basename, join, resolve } from 'path';

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const REFERENCE_LOCALE = 'en';
const localesPath = resolve(__dirname, '../src/libs/i18n/languages');

if (!existsSync(localesPath)) {
  console.error(`❌ Path does not exist: ${localesPath}`);
  process.exit(1);
}

const locales = readdirSync(localesPath).filter((f) => {
  const full = join(localesPath, f);
  return statSync(full).isDirectory();
});

console.log(`📁 Locales found: ${locales.join(', ')}`);

if (locales.length < 2) {
  console.error('❌ At least 2 locales are required to compare.');
  process.exit(1);
}

if (!locales.includes(REFERENCE_LOCALE)) {
  console.error(`❌ Reference locale "${REFERENCE_LOCALE}" not found.`);
  process.exit(1);
}

function collectKeys(locale) {
  const dir = join(localesPath, locale);
  const keys = new Set();

  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;

    const content = JSON.parse(readFileSync(join(dir, file), 'utf-8'));
    const namespace = basename(file, '.json');

    for (const k of Object.keys(content)) {
      keys.add(`${namespace}.${k}`);
    }
  }

  return keys;
}

const referenceKeys = collectKeys(REFERENCE_LOCALE);
console.log(`🔑 ${REFERENCE_LOCALE}: ${referenceKeys.size} keys`);

const others = locales.filter((l) => l !== REFERENCE_LOCALE);
let hasError = false;

for (const locale of others) {
  const keys = collectKeys(locale);
  console.log(`🔑 ${locale}: ${keys.size} keys`);

  for (const key of referenceKeys) {
    if (!keys.has(key)) {
      console.error(`❌ [${locale}] missing: ${key}`);
      console.error(
        `   → add "${key.split('.').pop()}" to ${locale}/${key.split('.')[0]}.json`,
      );
      hasError = true;
    }
  }

  for (const key of keys) {
    if (!referenceKeys.has(key)) {
      console.error(
        `❌ [${locale}] extra (not present in ${REFERENCE_LOCALE}): ${key}`,
      );
      console.error(
        `   → add "${key.split('.').pop()}" to ${REFERENCE_LOCALE}/${key.split('.')[0]}.json`,
      );
      hasError = true;
    }
  }
}

if (hasError) {
  console.error('\n❌ Locale keys are out of sync.');
  process.exit(1);
} else {
  console.log('\n✅ All locale keys are in sync.');
}