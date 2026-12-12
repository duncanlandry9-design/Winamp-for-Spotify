// Build: bundles everything into dist/winamp.js
import { build } from "esbuild";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
mkdirSync(resolve(here, "dist"), { recursive: true });
const minify = !process.argv.includes("--dev");

// Spectrum bars in decibels, like modern analysers (Webamp's are linear, so quiet music
// barely moves them). The analyser gets float samples instead of 8-bit ones, so quiet
// audio keeps its detail. Each FFT bin maps DB_FLOOR..DB_FLOOR+DB_RANGE onto the main
// window's 0..15 px bars, rescaled for the smaller bar areas (maxHeight 5 or 10).
// Webamp keeps bar heights in an Int16Array, so they stay whole pixels. No treble lift
// (the FFT's "equalize" table): with bars spaced by pitch it isn't needed. 60 dB like
// Soranix: full-scale music reaches the top, -40 dBFS music about 1 px, silence 0.
// Bars are spaced evenly in pitch from 47 Hz to 17 kHz like Soranix (Webamp's mostly
// log layout gave bass one bar and spent the last on 19-22 kHz, which Spotify doesn't send).
// Each bar shows the loudest FFT bin in its range, like Soranix (Webamp
// read single points, which at high pitch are ~8 bins apart and missed narrow sounds).
// The 1024-point FFT has 43 Hz bins, so the lowest 2 bars often match.
const DB_FLOOR = -30, DB_RANGE = 60;
const BAND_LO = 47 * 1024 / 44100, BAND_HI = 17000 * 1024 / 44100; // in FFT bins
const WEBAMP_PATCHES = [
  [/const (\w)=new Uint8Array\(1024\);(\w)\.getByteTimeDomainData\(\1\);for\(let (\w)=0;\3<\1\.length;\3\+\+\)(\w)\[\3\]=\(\1\[\3\]-128\)\/24/g,
    (_, a, an, i, t) => `const ${a}=new Float32Array(1024);${an}.getFloatTimeDomainData(${a});for(let ${i}=0;${i}<${a}.length;${i}++)${t}[${i}]=${a}[${i}]*128/24`],
  [/(\w)\[(\w)\]=Math\.sqrt\((\w)\[\2\]\*\3\[\2\]\+(\w)\[\2\]\*\4\[\2\]\)\*\(this\.equalize\?this\.equalize\[\2\]:1\)/g,
    (_, o, i, re, im) => `${o}[${i}]=Math.max(0,(20*Math.log10(Math.sqrt(${re}[${i}]*${re}[${i}]+${im}[${i}]*${im}[${i}])+1e-9)-(${DB_FLOOR}))*15/${DB_RANGE})`],
  [/(\w)=(\w)\/\((\w)-1\)\*511\*\(1-\.91\)\+\.91\*Math\.pow\(10,\w\);let (\w)=Math\.floor\(\1\),(\w)=Math\.ceil\(\1\);if\(.*?this\.sample\[\2\]=\w\*this\.outSpectralData\[\4\]\+\w\*this\.outSpectralData\[\5\]\}/g,
    (_, n, i, t, a, r) => {
      const at = (k) => `${BAND_LO}*Math.pow(${BAND_HI / BAND_LO},${k}/(${t}-1))`;
      return `${n}=${at(i)};let ${a}=Math.min(511,Math.floor(${n})),${r}=Math.min(512,Math.max(${a}+1,Math.floor(${at(`(${i}+1)`)})));` +
        `for(this.sample[${i}]=0;${a}<${r};${a}++)this.sample[${i}]=Math.max(this.sample[${i}],this.outSpectralData[${a}])`;
    }],
  // A wide bar is 4 sample points: take the loudest, not the average, so a narrow sound isn't cut to a quarter.
  [/this\.uVar12=\(this\.sample\[this\.chunk\+3\]\+this\.sample\[this\.chunk\+2\]\+this\.sample\[this\.chunk\+1\]\+this\.sample\[this\.chunk\]\)\/4/g,
    () => "this.uVar12=Math.max(this.sample[this.chunk+3],this.sample[this.chunk+2],this.sample[this.chunk+1],this.sample[this.chunk])"],
  [/this\.saData\[(\w)\]>=(\w)&&\(this\.saData\[\1\]=\2\)/g,
    (_, i, n) => `this.saData[${i}]=this.saData[${i}]*${n}/15,this.saData[${i}]>=${n}&&(this.saData[${i}]=${n})`],
  // Visualizer at ~60 fps instead of the screen's rate (144 Hz screens drew every bar 144
  // times a second while audio arrives ~43 times; Webamp's bar fall-off is per frame, so it
  // also fell 2.4x too fast and jittered). Frames 15.8 ms apart; the remainder carries over,
  // so 60 Hz screens draw every frame and faster screens average ~60.
  [/const (\w)=\(\)=>\{(\w)\.drawImage\((\w),0,0\),(\w)\.paintFrame\(\),(\w)=window\.requestAnimationFrame\(\1\)\}/g,
    (_, f, c, bg, p, req) => `const ${f}=(T=performance.now())=>{const d=T-(${f}.t||0);d>=15.8&&(${f}.t=T-d%15.8,${c}.drawImage(${bg},0,0),${p}.paintFrame()),${req}=window.requestAnimationFrame(${f})}`],
  // The kbps display takes text as is, so lossless can show "16L" / "24L" (pip.ts KBPS).
  [/function (\w+)\((\w)\)\{let (\w);const (\w)=Math\.round\(\2\/1e3\);return \3=String\(\4\),\4<=100&&/g,
    (m, _f, a) => m.replace("{", `{if(typeof ${a}=="string")return ${a};`)],
];
const webampPatches = {
  name: "webamp-patches",
  setup(b) {
    b.onLoad({ filter: /webamp\.lazy-bundle\.min\.js$/ }, ({ path }) => {
      let js = readFileSync(path, "utf8");
      for (const [re, fn] of WEBAMP_PATCHES) {
        const hits = js.match(re)?.length ?? 0;
        if (hits !== 1) throw new Error(`webamp-patches: expected 1 match for ${re}, found ${hits} (Webamp changed?)`);
        js = js.replace(re, fn);
      }
      return { contents: js, loader: "js" };
    });
  },
};

await build({
  plugins: [webampPatches],
  entryPoints: [resolve(here, "src/index.ts")],
  outfile: resolve(here, "dist/winamp.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome120"],
  minify,
  sourcemap: false,
  legalComments: "eof",
  alias: {
    "webamp-lazy": resolve(here, "node_modules/webamp/built/webamp.lazy-bundle.min.js"),
  },
  banner: {
    js: "/* Winamp for Spotify - Spicetify extension. Includes Webamp (MIT, github.com/captbaritone/webamp) and JSZip (MIT). */",
  },
  logLevel: "info",
});
