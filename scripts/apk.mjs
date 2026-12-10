// Builds the Android app as a new revision: Onespace-<version>-r<revision>.apk. Every run gets the next number.
import { execSync } from 'node:child_process';
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const manifest = join(root, 'package.json');
const before = readFileSync(manifest, 'utf8');
const { version, revision: last } = JSON.parse(before);
const revision = last + 1;
const env = { ...process.env };
if (process.platform === 'win32') {
  env.JAVA_HOME ??= 'C:/Program Files/Android/Android Studio/jbr';
  env.ANDROID_HOME ??= join(homedir(), 'AppData', 'Local', 'Android', 'Sdk');
}
const run = (command, cwd = root) => execSync(command, { cwd, env, stdio: 'inherit' });

writeFileSync(manifest, before.replace(/("revision":\s*)\d+/, `$1${revision}`));
try {
  run('npm run build');
  run('npx cap sync android');
  run(`${process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew'} :app:assembleDebug -q`, join(root, 'android'));
} catch {
  // The number goes to the next build that works.
  writeFileSync(manifest, before);
  console.error('The APK was not built.');
  process.exit(1);
}
const out = join(root, 'android/app/build/outputs/apk/debug');
for (const name of readdirSync(out)) if (/^Onespace-.*\.apk$/.test(name)) rmSync(join(out, name));
const apk = join(out, `Onespace-${version}-r${revision}.apk`);
copyFileSync(join(out, 'app-debug.apk'), apk);
console.log(`\nBuilt ${apk}`);
