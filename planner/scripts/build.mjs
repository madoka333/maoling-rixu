import { pack } from '../web/src/i18n/pack.js';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readBuildVersion } from './version.mjs';
import { readThirdPartyLicenses } from './licenses.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = readBuildVersion(root);
const thirdPartyLicenses = readThirdPartyLicenses(root);
const web = path.join(root, 'web');
const dist = path.join(root, 'dist');
const assets = path.join(root, 'android', 'app', 'src', 'main', 'assets', 'www');
const debug = process.env.RIXU_DEBUG === '1';

function rimraf(target) {
  if (target !== assets || !target.startsWith(root + path.sep)) throw new Error('Unrecognized output directory');
  if (fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('Refusing linked output');
  fs.rmSync(target, { recursive: true, force: true });
}
function copy(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}
function bytes(n) {
  return n > 1024 * 1024 ? (n / 1024 / 1024).toFixed(2) + ' MB' : (n / 1024).toFixed(1) + ' KB';
}

fs.mkdirSync(dist, { recursive: true });
// Only replace the web build outputs. dist/ also holds the delivered APK and
// other artifacts; a routine web build must never delete the installable.
for (const name of ['app.js', 'app.css', 'index.html', 'theme-init.js', 'favicon.png']) {
  fs.rmSync(path.join(dist, name), { force: true });
}

const result = await build({
  entryPoints: [path.join(web, 'src', 'main.js')],
  bundle: true,
  charset: 'utf8',
  plugins: [{
    name: 'local-languages',
    setup(builder) {
      builder.onLoad({ filter: /[\\/]i18n[\\/]catalog\.js$/ }, ({ path: file }) => {
        const input = path.join(path.dirname(file), 'messages.json');
        const columns = pack(JSON.parse(fs.readFileSync(input, 'utf8')));
        return { contents: 'export default ' + JSON.stringify(columns), loader: 'js', watchFiles: [input] };
      });
    }
  }],
  define: { __DEBUG_BUILD__: String(debug), __APP_VERSION__: JSON.stringify(version.version), __THIRD_PARTY_LICENSES__: JSON.stringify(thirdPartyLicenses) },
  format: 'iife',
  target: ['chrome90'],
  supported: { 'template-literal': false },
  minify: !debug,
  sourcemap: debug ? 'inline' : false,
  legalComments: 'none',
  outfile: path.join(dist, 'app.js'),
  logLevel: 'warning'
});

let css = ['tokens.css', 'base.css', 'components.css', 'screens.css', 'workspace.css', 'life.css', 'celebration.css', 'objectives.css', 'home.css', 'appearance.css']
  .map(name => fs.readFileSync(path.join(web, 'styles', name), 'utf8'))
  .join('\n');

// Keep the initial paint and desktop resources in sync with the same color table.
const palettes = JSON.parse(fs.readFileSync(path.join(root, '../shared/palettes.json'), 'utf8'));
const declarations = colors => Object.entries(colors).map(([key, value]) => '--' + key + ':' + value).join(';');
for (const [index, { id, name, light, dark, ...hero }] of palettes.entries()) {
  const selector = index === 0 ? ':root' : ':root[data-palette="' + id + '"]';
  css += '\n' + selector + '{' + declarations({ ...hero, ...light }) + '}\n' +
    selector + '[data-theme="dark"]{' + declarations(dark) + '}\n';
  css += '.palette-choice[data-sample="' + id + '"]{' + declarations({
    'sample-deep': hero['hero-start'], 'sample-pale': light['action-faint'], 'sample-mark': hero.highlight
  }) + '}\n';
}

const fontNames = ['bricolage-700.woff2', 'plex-sans-400.woff2', 'plex-mono-400.woff2', 'plex-mono-500.woff2'];
const fontData = {};
for (const name of fontNames) {
  const file = path.join(web, 'assets', 'fonts', name);
  if (fs.existsSync(file)) fontData[name] = fs.readFileSync(file).toString('base64');
}
css = css.replace(/url\("\.\.\/assets\/fonts\/([^"\\)]+)"\)/g, (match, name) => {
  if (!fontData[name]) {
    console.warn('Missing font asset:', name);
    return match;
  }
  return 'url(data:font/woff2;base64,' + fontData[name] + ')';
});
fs.writeFileSync(path.join(dist, 'app.css'), css, 'utf8');
copy(path.join(web, 'index.html'), path.join(dist, 'index.html'));
copy(path.join(web, 'theme-init.js'), path.join(dist, 'theme-init.js'));
copy(path.join(web, 'favicon.png'), path.join(dist, 'favicon.png'));

// Keep the Android asset directory exactly in sync with the web build.
rimraf(assets);
fs.mkdirSync(assets, { recursive: true });
// dist also holds the delivered APK; only the web outputs belong in the APK.
for (const name of ['app.js', 'app.css', 'index.html', 'theme-init.js', 'favicon.png']) {
  copy(path.join(dist, name), path.join(assets, name));
}

const report = [
  ['app.js', path.join(dist, 'app.js')],
  ['app.css', path.join(dist, 'app.css')],
  ['index.html', path.join(dist, 'index.html')],
  ['theme-init.js', path.join(dist, 'theme-init.js')]
].map(([name, file]) => name + ' ' + bytes(fs.statSync(file).size));
for (const license of thirdPartyLicenses) {
  for (const output of [dist, assets]) {
    fs.mkdirSync(path.join(output, 'licenses'), { recursive: true });
    fs.writeFileSync(path.join(output, 'licenses', path.basename(license.file)), license.text, 'utf8');
  }
}
for (const output of [dist, assets]) copy(path.join(root, 'licenses', 'feather-sources.json'), path.join(output, 'licenses', 'feather-sources.json'));
console.log('built ' + report.join(' · '));
console.log('synced android assets -> ' + assets);
if (result.warnings && result.warnings.length) {
  for (const warning of result.warnings) console.warn(warning.text);
}
