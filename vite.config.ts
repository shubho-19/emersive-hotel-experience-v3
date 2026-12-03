import { readdirSync, statSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** Byte size of every room file, so the loader can show a percentage even when the host gzips a response. */
function roomFileSizes(): Record<string, number> {
  const sizes: Record<string, number> = {};
  for (const name of ['room.glb', 'room_low.glb']) sizes[`models/${name}`] = statSync(`public/models/${name}`).size;
  for (const name of readdirSync('public/lightmaps').filter((n) => n.startsWith('room_'))) {
    sizes[`lightmaps/${name}`] = statSync(`public/lightmaps/${name}`).size;
  }
  return sizes;
}

// three.js and R3F are split out automatically because the canvas is loaded with React.lazy.
// Relative base so the build works at any sub-path, e.g. GitHub Pages /<repo>/.
export default defineConfig({
  base: './',
  plugins: [react()],
  define: { __ROOM_FILE_SIZES__: JSON.stringify(roomFileSizes()) },
});
