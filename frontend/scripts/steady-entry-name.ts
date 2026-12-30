import type { Plugin } from 'vite';

export const steadyEntryName = (): Plugin => ({
  name: 'steady-entry-name',
  apply: 'build',
  configResolved(config) {
    const css = config.plugins.find((plugin) => plugin.name === 'vite:css-post');
    const named = css?.augmentChunkHash;
    if (!css || typeof named !== 'function') throw new Error("vite's css-post changed shape: no augmentChunkHash");
    css.augmentChunkHash = function (chunk) {
      const added = named.call(this, chunk);
      if (!chunk.isEntry) return added;
      const styles = [...(chunk.viteMetadata?.importedCss ?? [])].join('');
      if ((added ?? '') !== styles) throw new Error(`vite's css-post changed shape: it adds ${added} to the name of ${chunk.name}, not ${styles}`);
    };
  }
});
