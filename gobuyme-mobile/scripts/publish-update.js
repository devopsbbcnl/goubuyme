#!/usr/bin/env node
/*
 * Publish an over-the-air (EAS) update with the same EXPO_PUBLIC_* values the store build used.
 *
 *   npm run update:production -- "Fix checkout total rounding"
 *   npm run update:preview    -- "Test the new vendor screen"
 *
 * Why this exists: `eas update` bundles the JS on this machine, so without it the bundle would
 * pick up the local .env (LAN IP API URL, test keys) and ship that to every phone. Values set in
 * the environment win over .env files, so loading the profile's env from eas.json first makes
 * the update match the build. EAS-managed secrets (e.g. the Google Maps key) come from
 * `--environment`.
 *
 * Only JS/asset changes can go out this way. A native change (new native library, permission,
 * app.json plugin/icon/splash change, Expo SDK upgrade) needs a new store build AND a new
 * runtimeVersion in app.json + android/app/src/main/res/values/strings.xml, or old binaries
 * would receive code they can't run.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const profile = process.argv[2];
const message = process.argv.slice(3).join(' ').trim();
const allowed = ['production', 'preview'];

if (!allowed.includes(profile) || !message) {
  console.error('Usage: node scripts/publish-update.js <production|preview> "<what changed>"');
  process.exit(1);
}

const eas = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eas.json'), 'utf8'));
const build = eas.build?.[profile];
if (!build?.env || !build.channel) {
  console.error(`eas.json build.${profile} needs both "env" and "channel".`);
  process.exit(1);
}

const env = { ...process.env, ...build.env };
console.log(`Publishing to channel "${build.channel}" with API ${env.EXPO_PUBLIC_API_URL}`);

const result = spawnSync(
  'npx',
  ['eas-cli', 'update', '--channel', build.channel, '--environment', profile, '--message', message, '--non-interactive'],
  { stdio: 'inherit', env, shell: process.platform === 'win32' },
);
process.exit(result.status ?? 1);
