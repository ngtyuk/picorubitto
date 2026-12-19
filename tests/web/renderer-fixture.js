// Baselines embed 3D in GameEmulator. Instrument the current factory before
// it is evaluated in the test iframe so counters and depth stay private.
async function rendererSource() {
  const response = await fetch('../../emulator/renderer3d.js', { cache: 'no-store' });
  if (!response.ok) throw new Error('Cannot load renderer3d.js');
  return response.text();
}

function instrumentRenderer(source, methods) {
  const marker = source.includes('window.createGameRenderer3D =')
    ? 'const api = {' : 'window.GameEmulator = {';
  if (!source.includes(marker)) throw new Error('Missing renderer API');
  return source.replace(marker, marker + methods);
}
