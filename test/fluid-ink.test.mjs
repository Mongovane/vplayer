/**
 * Background ink: the idle screen must return to the plain grid.
 *
 * The fluid simulation itself needs a GPU, but the two guarantees that
 * matter are pure: the idle timeline always ends in clear+transparent,
 * and the palette derived from any theme brand stays in the visible-ink
 * band on the light paper wash.
 *
 *   node test/fluid-ink.test.mjs
 */
import assert from 'node:assert/strict';
import { hexToRgb, deriveInkPalette, idleFade, IDLE_CLEAR_MS, glyphLayout } from '../public/src/fluid-ink.js';

let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };

// hex parsing
assert.deepEqual(hexToRgb('#9161c6'), [0x91 / 255, 0x61 / 255, 0xc6 / 255]); passed++;
ok(hexToRgb('nope') === null, 'invalid hex rejected');
ok(hexToRgb('') === null, 'empty hex rejected');

// palette: every theme brand yields 4 in-band ink colours
for (const brand of ['#b9343c', '#4964a0', '#9b86bc', '#ba7159', '#9161c6', '#6669b3', '#7779ad', '#575f75', '#ac884b']) {
  const pal = deriveInkPalette(brand);
  ok(pal.length === 4, `${brand} palette size`);
  for (const c of pal) {
    ok(c.every((v) => v >= 0 && v <= 1), `${brand} channel range`);
    const lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    ok(lum > 0.12 && lum < 0.72, `${brand} ink luminance ${lum.toFixed(2)} visible on paper`);
  }
}
ok(deriveInkPalette('garbage').length === 4, 'bad brand falls back');

// idle timeline: full ink while active, guaranteed clear at the end
ok(idleFade(0).opacity === 1 && !idleFade(0).clear, 'active: full opacity');
ok(idleFade(1800).dissipation <= 0.7, 'early idle: gentle dissipation');
ok(idleFade(4200).dissipation > 2, 'late idle: dissipation ramps up');
const midFade = idleFade(4800);
ok(midFade.opacity > 0 && midFade.opacity < 1, 'fade window: partial opacity');
ok(idleFade(IDLE_CLEAR_MS).clear && idleFade(IDLE_CLEAR_MS).opacity === 0, 'deadline: clear + transparent');
ok(idleFade(60000).clear, 'long idle stays cleared');
// monotonic opacity once fading starts
let prev = 1;
for (let t = 4200; t <= IDLE_CLEAR_MS; t += 100) {
  const o = idleFade(t).opacity;
  ok(o <= prev, `opacity monotonic at ${t}ms`);
  prev = o;
}

// glyph layout: word spans the stage, centred above middle, fits height
for (const [w, h] of [[1280, 800], [390, 844], [800, 360]]) {
  const g = glyphLayout(w, h, 'VANE');
  ok(g.word === 'VANE', 'glyph word');
  ok(g.fontPx * 4 * 0.78 <= w * 0.9, `${w}x${h} glyph fits width`);
  ok(g.fontPx <= h * 0.34 + 0.001, `${w}x${h} glyph fits height`);
  ok(g.cx === w / 2 && g.cy < h / 2, `${w}x${h} glyph centred above middle`);
}
ok(glyphLayout(1000, 600, '').word === 'VANE', 'empty glyph falls back to VANE');
// desktop shrink: scale shrinks the word, mobile scale=1 is untouched
const full = glyphLayout(1440, 900, 'VANE', 1);
const shrunk = glyphLayout(1440, 900, 'VANE', 0.42);
ok(Math.abs(shrunk.fontPx - full.fontPx * 0.42) < 0.01, 'glyph scale 0.42 shrinks desktop word');
ok(glyphLayout(390, 844, 'VANE', 1).fontPx === glyphLayout(390, 844, 'VANE').fontPx, 'mobile glyph size unchanged');
ok(glyphLayout(1440, 900, 'VANE', 99).fontPx <= full.fontPx * 1.2 + 0.01, 'glyph scale clamped');
ok(glyphLayout(1000, 600, 'ABCDEFGHIJ').word.length === 8, 'glyph word capped');

console.log(`fluid-ink: ${passed} assertions passed`);
