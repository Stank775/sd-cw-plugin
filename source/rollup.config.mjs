import commonjs from "@rollup/plugin-commonjs";
import nodeResolve from "@rollup/plugin-node-resolve";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";
import path from "node:path";
import url from "node:url";

const isWatching = !!process.env.ROLLUP_WATCH;
const sdPlugin = "com.sdcwplugs.cwgrid.sdPlugin";

/** @type {import('rollup').RollupOptions} */
const config = {
  input: "src/plugin.ts",
  output: {
    file: `${sdPlugin}/bin/plugin.js`,
    sourcemap: isWatching,
    sourcemapPathTransform: (relativeSourcePath, sourcemapPath) =>
      url.pathToFileURL(path.resolve(path.dirname(sourcemapPath), relativeSourcePath)).href,
  },
  onwarn(warning, warn) {
    // zod (a transitive dependency of the Stream Deck SDK) ships esbuild-only
    // annotation comments and intentional circular references. They are
    // harmless in the bundled output, so keep the build log focused.
    if (warning.code === "INVALID_ANNOTATION" || warning.code === "CIRCULAR_DEPENDENCY") {
      const details = `${warning.message ?? ""} ${Array.isArray(warning.ids) ? warning.ids.join(" ") : ""}`;
      if (details.includes("zod")) {
        return;
      }
    }
    warn(warning);
  },
  plugins: [
    {
      name: "watch-externals",
      buildStart() {
        this.addWatchFile(`${sdPlugin}/manifest.json`);
      },
    },
    typescript({
      tsconfig: "./tsconfig.build.json",
      mapRoot: isWatching ? "./" : undefined,
    }),
    nodeResolve({
      browser: false,
      exportConditions: ["node"],
      preferBuiltins: true,
    }),
    commonjs(),
    !isWatching && terser(),
    {
      name: "emit-module-package-file",
      generateBundle() {
        this.emitFile({ fileName: "package.json", source: '{ "type": "module" }\n', type: "asset" });
      },
    },
  ],
};

export default config;
