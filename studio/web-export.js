// Preserve the paths used by web/boot.js, including its import.meta.url lookups.
const files = [
  'studio/player.html', 'studio/player.rb', 'studio/player.js', 'studio/player.css', 'studio/i18n.js',
  'web/boot.js', 'web/components.rb', 'web/gamepad.js', 'web/start.rb', 'web/picorubitto-favicon-shell.svg',
  'emulator/emulator.js', 'emulator/game_adapter.rb', 'emulator/system-screen.js',
  'emulator/emulator.css', 'emulator/theme.css', 'emulator/picoruby/version.json',
  'emulator/picoruby/picoruby.js', 'emulator/picoruby/picoruby.wasm',
  'LICENSE', 'THIRD-PARTY-LICENSES.txt',
  'tools/fonts/MARUMINYA-OFL.txt', 'tools/fonts/MARUMINYAM-LICENSE.txt'
];

async function fetchEntry(path) {
  const url = window.GamingWeb.resource(`../${path}`);
  const response = await fetch(url, { cache: 'no-store' });
  const html = response.headers.get('content-type')?.includes('text/html');
  if (!response.ok || (html && !path.endsWith('.html'))) throw new Error(`${path} (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error(path);
  return { name: path === 'studio/player.html' ? 'index.html' : path, bytes };
}

export async function playerEntries(title, assets) {
  const entries = await Promise.all(files.map(fetchEntry));
  const manifest = JSON.stringify({ title, assets });
  entries.push({ name: 'game.json', bytes: new TextEncoder().encode(manifest) });
  return entries;
}
