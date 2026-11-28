import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

test('Project Scaffolding Verification - Configuration & Build Files', (t) => {
  const root = process.cwd();

  // 1. package.json
  const pkgPath = resolve(root, 'package.json');
  assert.ok(existsSync(pkgPath), 'package.json must exist');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  assert.equal(pkg.type, 'module', 'package.json must specify "type": "module"');
  assert.ok(pkg.scripts?.dev, 'dev script must be configured');
  assert.ok(pkg.scripts?.build, 'build script must be configured');
  assert.ok(pkg.scripts?.test, 'test script must be configured');
  assert.ok(pkg.dependencies?.firebase, 'firebase dependency must be present');
  assert.ok(pkg.devDependencies?.vite, 'vite devDependency must be present');

  // 2. vite.config.js
  const viteConfigPath = resolve(root, 'vite.config.js');
  assert.ok(existsSync(viteConfigPath), 'vite.config.js must exist');

  // 3. firebase.json
  const fbPath = resolve(root, 'firebase.json');
  assert.ok(existsSync(fbPath), 'firebase.json must exist');
  const fb = JSON.parse(readFileSync(fbPath, 'utf8'));
  assert.ok(fb.hosting, 'hosting block must exist in firebase.json');
  assert.equal(fb.hosting.public, 'dist', 'hosting public dir must be "dist"');
  assert.ok(Array.isArray(fb.hosting.rewrites), 'hosting rewrites must be configured');
  assert.equal(fb.hosting.rewrites[0].destination, '/index.html', 'SPA rewrite must route to /index.html');
  assert.ok(fb.firestore?.rules, 'firestore rules must be specified');
  assert.ok(fb.firestore?.indexes, 'firestore indexes must be specified');

  // 4. firestore.rules & firestore.indexes.json
  const rulesPath = resolve(root, fb.firestore.rules);
  assert.ok(existsSync(rulesPath), 'firestore.rules must exist');
  const rulesContent = readFileSync(rulesPath, 'utf8');
  assert.ok(rulesContent.includes('rules_version = \'2\';'), 'firestore.rules must specify rules_version 2');

  const indexesPath = resolve(root, fb.firestore.indexes);
  assert.ok(existsSync(indexesPath), 'firestore.indexes.json must exist');
  const indexes = JSON.parse(readFileSync(indexesPath, 'utf8'));
  assert.ok(Array.isArray(indexes.indexes), 'indexes array must be present');

  // 5. .gitignore
  const gitignorePath = resolve(root, '.gitignore');
  assert.ok(existsSync(gitignorePath), '.gitignore must exist');
  const gitignoreContent = readFileSync(gitignorePath, 'utf8');
  assert.ok(gitignoreContent.includes('node_modules'), '.gitignore must ignore node_modules');
  assert.ok(gitignoreContent.includes('dist'), '.gitignore must ignore dist');

  // 6. public/manifest.webmanifest
  const manifestPath = resolve(root, 'public/manifest.webmanifest');
  assert.ok(existsSync(manifestPath), 'manifest.webmanifest must exist');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  assert.ok(manifest.name, 'manifest must have a name');
  assert.equal(manifest.display, 'standalone', 'manifest display must be standalone');

  // 7. public/favicon.ico
  const faviconPath = resolve(root, 'public/favicon.ico');
  assert.ok(existsSync(faviconPath), 'public/favicon.ico must exist');

  // 8. index.html
  const indexPath = resolve(root, 'index.html');
  assert.ok(existsSync(indexPath), 'index.html must exist');
  const indexContent = readFileSync(indexPath, 'utf8');
  assert.ok(indexContent.includes('manifest.webmanifest'), 'index.html must link to manifest');
  assert.ok(indexContent.includes('favicon.ico'), 'index.html must link to favicon');
  assert.ok(indexContent.includes('id="app"'), 'index.html must have #app container');
});

test('Project Scaffolding Verification - Core Module Exports', async (t) => {
  // 1. firebase-config.js
  const fbConfig = await import('../src/js/firebase-config.js');
  assert.ok(fbConfig.firebaseConfig !== undefined, 'firebaseConfig must be exported');
  assert.ok(typeof fbConfig.isFirebaseConfigured === 'boolean', 'isFirebaseConfigured must be boolean');

  // 2. config.js
  const config = await import('../src/js/config.js');
  assert.ok(config.SHIFT_CONFIG, 'SHIFT_CONFIG must be exported');
  assert.equal(Object.keys(config.SHIFT_CONFIG).length, 4, 'Must define exactly 4 shifts');
  assert.equal(config.SHIFT_CONFIG.morning.color, '#F59E0B', 'Morning shift color must be #F59E0B');
  assert.equal(config.SHIFT_CONFIG.afternoon.color, '#10B981', 'Afternoon shift color must be #10B981');
  assert.equal(config.SHIFT_CONFIG.evening.color, '#F97316', 'Evening shift color must be #F97316');
  assert.equal(config.SHIFT_CONFIG.night.color, '#8B5CF6', 'Night shift color must be #8B5CF6');
  assert.equal(config.DEFAULT_RATES.DAY, 25000, 'Default day rate must be 25,000 VND');
  assert.equal(config.DEFAULT_RATES.NIGHT, 35000, 'Default night rate must be 35,000 VND');
});
