// .cube LUT parser → RGB float array for a WebGL2 3D texture.
// Supports 1D shaper-less 3D LUTs (LUT_3D_SIZE), the common export format.

export function parseCube(text) {
  const lines = text.split(/\r?\n/);
  let size = 0;
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  const values = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const key = parts[0].toUpperCase();
    if (key === 'LUT_3D_SIZE') { size = parseInt(parts[1], 10); continue; }
    if (key === 'DOMAIN_MIN') { domainMin = parts.slice(1, 4).map(Number); continue; }
    if (key === 'DOMAIN_MAX') { domainMax = parts.slice(1, 4).map(Number); continue; }
    if (key === 'TITLE' || key === 'LUT_1D_SIZE' || key === 'LUT_3D_INPUT_RANGE') continue;
    if (parts.length >= 3) {
      const r = parseFloat(parts[0]), g = parseFloat(parts[1]), b = parseFloat(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) values.push(r, g, b);
    }
  }
  if (!size || size < 2 || size > 65) throw new Error('Invalid or unsupported LUT_3D_SIZE');
  if (values.length !== size * size * size * 3) {
    throw new Error(`LUT data mismatch: expected ${size ** 3} entries, got ${values.length / 3}`);
  }
  // Normalize to 0..1 if a custom domain was declared.
  const data = new Float32Array(values.length);
  const span = [0, 1, 2].map((i) => (domainMax[i] - domainMin[i]) || 1);
  for (let i = 0; i < values.length; i++) {
    const ch = i % 3;
    data[i] = Math.min(1, Math.max(0, (values[i] - domainMin[ch]) / span[ch]));
  }
  // .cube ordering is red-fastest (r + g*N + b*N*N) — matches GL TEXTURE_3D (x=r,y=g,z=b).
  return { data, size };
}

export async function loadLutFile(file) {
  const text = await file.text();
  return parseCube(text);
}