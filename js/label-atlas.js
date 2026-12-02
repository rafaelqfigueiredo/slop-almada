import * as THREE from 'three/webgpu';

export function createLabelAtlas({ cols, lines, cellW, cellH, rows, drawCell }) {
  const width = cols * cellW, height = lines * cellH;
  const data = new Uint8Array(width * height);
  const band = document.createElement('canvas');
  band.width = width;
  band.height = cellH;
  const ctx = band.getContext('2d', { willReadFrequently: true });
  for (let line = 0; line < lines && line * cols < rows; line++) {
    ctx.clearRect(0, 0, width, cellH);
    for (let column = 0; column < cols && line * cols + column < rows; column++) {
      ctx.save();
      ctx.translate(column * cellW, 0);
      ctx.beginPath();
      ctx.rect(0, 0, cellW, cellH);
      ctx.clip();
      drawCell(ctx, line * cols + column);
      ctx.restore();
    }
    const pixels = ctx.getImageData(0, 0, width, cellH).data;
    for (let y = 0; y < cellH; y++) {
      const target = (height - 1 - (line * cellH + y)) * width;
      for (let x = 0; x < width; x++) data[target + x] = pixels[(y * width + x) * 4 + 3];
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RedFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}
