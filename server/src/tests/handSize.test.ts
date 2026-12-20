import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CARD_ASPECT,
  computeHandBounds,
  handCardAdvance,
  nearestPreset,
  presetWidth,
  resolveHandWidth,
} from '../../../client/src/lib/handSize.ts';

test('CW-004 hand bounds stay sensible across mobile viewports', () => {
  const portrait = computeHandBounds({
    viewportW: 390,
    availableCenterH: 724,
    dockOverhead: 92,
    minCenterH: 224,
  });
  assert.ok(portrait.minW >= 54 && portrait.minW <= 96);
  assert.equal(portrait.compact, portrait.minW);
  assert.ok(portrait.normal > portrait.minW);
  assert.ok(portrait.large >= portrait.normal);
  assert.equal(portrait.expanded, portrait.maxW);
  assert.ok(portrait.maxW <= 240);
  assert.ok(portrait.normal >= 90 && portrait.normal <= 120);

  for (const [vw, vh] of [
    [320, 568],
    [360, 640],
    [375, 667],
    [390, 844],
    [412, 915],
    [430, 932],
  ] as const) {
    const availableCenterH = vh - 46 - 74;
    const b = computeHandBounds({ viewportW: vw, availableCenterH, dockOverhead: 92, minCenterH: 224 });
    assert.ok(b.minW >= 44, `${vw}x${vh} minW`);
    assert.ok(b.maxW >= b.minW, `${vw}x${vh} max>=min`);
    assert.ok(b.compact <= b.normal, `${vw}x${vh} compact<=normal`);
    assert.ok(b.normal <= b.large, `${vw}x${vh} normal<=large`);
    assert.ok(b.large <= b.expanded, `${vw}x${vh} large<=expanded`);
    assert.ok(b.expanded <= Math.floor(vw * 0.78), `${vw}x${vh} width cap`);
  }

  const shortLandscape = computeHandBounds({
    viewportW: 844,
    availableCenterH: 319,
    dockOverhead: 72,
    minCenterH: 156,
  });
  assert.ok(shortLandscape.maxW > shortLandscape.minW);
  assert.ok(shortLandscape.maxW <= 80);

  const desktop = computeHandBounds({
    viewportW: 1280,
    availableCenterH: 648,
    dockOverhead: 102,
    minCenterH: 224,
  });
  assert.ok(desktop.normal <= 132);
  assert.ok(desktop.expanded <= 240);
});

test('CW-004 preset resolution clamps custom widths and keeps the 5:7 ratio constant', () => {
  const bounds = computeHandBounds({
    viewportW: 390,
    availableCenterH: 724,
    dockOverhead: 92,
    minCenterH: 224,
  });
  assert.equal(CARD_ASPECT, 7 / 5);
  assert.equal(resolveHandWidth('normal', null, bounds).width, bounds.normal);
  assert.equal(resolveHandWidth('normal', null, bounds).label, 'normal');

  const tooSmall = resolveHandWidth('custom', 10, bounds);
  assert.equal(tooSmall.width, bounds.minW);
  assert.equal(tooSmall.label, 'compact');

  const tooBig = resolveHandWidth('custom', 9999, bounds);
  assert.equal(tooBig.width, bounds.maxW);
  assert.equal(tooBig.label, 'expanded');

  const middle = resolveHandWidth('custom', bounds.compact + 20, bounds);
  assert.equal(middle.label, 'custom');
  assert.equal(middle.width, bounds.compact + 20);

  const large = presetWidth('large', bounds);
  assert.equal(nearestPreset(large + 5, bounds, 8), 'large');
  assert.equal(nearestPreset(large + 9, bounds, 8), null);
});

test('CW-004 adaptive card spacing overlaps only to a readable limit, then scrolls', () => {
  // Five 100px cards fit a 366px strip by overlapping to ~66px visibility.
  const fitted = handCardAdvance(366, 100, 5);
  assert.equal(fitted.scrollable, false);
  assert.ok(fitted.advance >= 100 * 0.62);
  assert.ok(fitted.advance < 100);
  assert.ok(100 + 4 * fitted.advance <= 366.5);

  // Large 240px cards never shrink; five of them need horizontal scrolling.
  const largeHand = handCardAdvance(366, 240, 5);
  assert.equal(largeHand.scrollable, true);
  assert.ok(largeHand.advance >= 240 * 0.62);
  assert.ok(240 + 4 * largeHand.advance > 366);

  // Two cards in a roomy strip keep a clean gap and stay centered.
  const roomy = handCardAdvance(600, 100, 2);
  assert.equal(roomy.scrollable, false);
  assert.equal(roomy.advance, 108);

  // Single card is never stretched or overlapped.
  const single = handCardAdvance(366, 120, 1);
  assert.equal(single.advance, 120);
  assert.equal(single.scrollable, false);

  // A 6-player starting hand of 7 cards at 100px fits with overlap, not shrink.
  const seven = handCardAdvance(366, 100, 7);
  assert.ok(seven.advance >= 44);
  if (!seven.scrollable) {
    assert.ok(100 + 6 * seven.advance <= 366.5);
  } else {
    assert.ok(100 + 6 * seven.advance > 366);
  }
});
