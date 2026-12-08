const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createRequire} = require('node:module');
const sharp = require('sharp');
const androidCliRequire = createRequire(require.resolve('@react-native-community/cli-platform-android/package.json'));
const {XMLParser, XMLValidator} = androidCliRequire('fast-xml-parser');
const makeRoot = path.dirname(require.resolve('@bam.tech/react-native-make/package.json'));
const {setIconTask} = require(path.join(makeRoot, 'dist/modules/setIcon/setIcon.task.js'));

const parser = new XMLParser({ignoreAttributes: false, parseAttributeValue: false});
const comment = '<!-- Keep <application android:icon="@mipmap/comment" android:roundIcon="@mipmap/comment_round"> unchanged -->';
const children = `
  <activity android:name=".MainActivity" android:exported="true" android:icon="@mipmap/activity_icon" android:launchMode="singleTask">
    <intent-filter android:autoVerify="true">
      <action android:name="android.intent.action.VIEW" />
      <category android:name="android.intent.category.DEFAULT" />
      <category android:name="android.intent.category.BROWSABLE" />
      <data android:scheme="https" android:host="meetings.example.test" />
    </intent-filter>
    <intent-filter>
      <action android:name="android.intent.action.VIEW" />
      <category android:name="android.intent.category.DEFAULT" />
      <category android:name="android.intent.category.BROWSABLE" />
      <data android:scheme="conferencing" android:host="my-host" />
    </intent-filter>
  </activity>
  <service android:name=".ForegroundService" android:foregroundServiceType="microphone|mediaPlayback" />
  <meta-data android:name="example.metadata" android:value="preserve-me" />`;
const wrap = application => `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.INTERNET" />
  ${comment}
  ${application}
</manifest>`;
const cases = [
  ['single-line application tag from CLI output', wrap(`<application android:name=".MainApplication" android:label="@string/app_name" android:icon="@mipmap/old" android:roundIcon="@mipmap/old_round" android:allowBackup="false" android:theme="@style/AppTheme" android:enableOnBackInvokedCallback="false">${children}</application>`)],
  ['multiline application attributes', wrap(`<application
    android:name=".MainApplication"
    android:label="@string/app_name"
    android:icon="@mipmap/old"
    android:roundIcon="@mipmap/old_round"
    android:allowBackup="false"
    android:theme="@style/AppTheme">${children}</application>`)],
  ['single quotes, quoted angle brackets, and CRLF', wrap(`<application android:name='.MainApplication' android:label="A > B android:icon='literal'" android:icon = '@mipmap/old' android:roundIcon = '@mipmap/old_round' tools:ignore='GoogleAppIndexingWarning'>${children}</application>`).replace(/\n/g, '\r\n')],
  ['self-closing application without an icon attribute', wrap('<application android:name=".MainApplication" android:roundIcon="@mipmap/old_round" />')],
];
const densities = [[36, 'ldpi'], [48, 'mdpi'], [72, 'hdpi'], [96, 'xhdpi'], [144, 'xxhdpi'], [192, 'xxxhdpi']];

for (const [name, manifest] of cases) {
  test(`Android icon generation preserves ${name}`, async t => {
    assert.equal(XMLValidator.validate(manifest), true, 'fixture must be valid XML');
    if (name.includes('CRLF')) {
      assert.ok(manifest.includes('\r\n'), 'the CRLF fixture must use Windows line endings');
    }
    const project = await fs.mkdtemp(path.join(os.tmpdir(), 'android-icon-manifest-'));
    t.after(() => fs.rm(project, {recursive: true, force: true}));
    const main = path.join(project, 'android/app/src/main');
    await fs.mkdir(main, {recursive: true});
    const file = path.join(main, 'AndroidManifest.xml');
    await fs.writeFile(file, manifest);
    const icon = path.join(project, 'icon.png');
    await sharp({create: {width: 1024, height: 1024, channels: 3, background: '#2196f3'}}).png().toFile(icon);
    const previousDirectory = process.cwd();
    try {
      process.chdir(project);
      await setIconTask([], {}, {path: icon, platform: 'android', background: '#123456'});
      const updated = await fs.readFile(file, 'utf8');
      assert.equal(XMLValidator.validate(updated), true, 'icon generation must leave a valid manifest');
      const expected = parser.parse(manifest);
      delete expected.manifest.application['@_android:roundIcon'];
      expected.manifest.application['@_android:icon'] = '@mipmap/ic_launcher';
      assert.deepEqual(parser.parse(updated), expected, 'only application icon attributes may change');
      assert.ok(updated.includes(comment), 'XML comments must not be edited');
      for (const [size, density] of densities) {
        for (const relative of [`mipmap-${density}/ic_launcher.png`, `mipmap-${density}-v26/ic_foreground.png`]) {
          const metadata = await sharp(path.join(main, 'res', relative)).metadata();
          assert.equal(metadata.format, 'png');
          assert.equal(metadata.width, size);
          assert.equal(metadata.height, size);
        }
        await fs.access(path.join(main, 'res', `mipmap-${density}-v26/ic_launcher.xml`));
      }
      assert.match(await fs.readFile(path.join(main, 'res/values/colors-icon.xml'), 'utf8'), /#123456/);
      await setIconTask([], {}, {path: icon, platform: 'android', background: '#123456'});
      assert.equal(await fs.readFile(file, 'utf8'), updated, 'rerunning icon generation must be idempotent');
    } finally {
      process.chdir(previousDirectory);
    }
  });
}
