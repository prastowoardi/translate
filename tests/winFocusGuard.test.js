const test = require('node:test');
const assert = require('node:assert/strict');

const { parseWinProbeOutput, createWinFocusTracker } = require('../src/services/winFocusGuard');

test('parseWinProbeOutput parses valid Win32 probe payloads and rejects invalid ones', () => {
  assert.deepEqual(parseWinProbeOutput('12345,678,1,0,1,999'), {
    fgHwnd: 12345,
    fgPid: 678,
    isDown: true,
    tapped: false,
    outside: true,
    pointPid: 999,
  });
  assert.equal(parseWinProbeOutput(''), null);
  assert.equal(parseWinProbeOutput('1,2,3'), null);
  assert.equal(parseWinProbeOutput('1,abc,0,0,0,0'), null);
});

test('winFocusTracker hides on outside click even when OS foreground never moved to popup', () => {
  const tracker = createWinFocusTracker();
  const winHwnd = 1000;
  const ownPid = 200;

  // Popup opened while WhatsApp (pid 999) remained OS foreground; no click yet
  let res = tracker.evaluate({
    probe: { fgHwnd: 5000, fgPid: 999, isDown: false, tapped: false, outside: true, pointPid: 999 },
    winHwnd,
    ownPid,
    elapsedMs: 220,
  });
  assert.equal(res.shouldHide, false);
  assert.equal(tracker.hasSawOsFocus(), false);

  // User clicks outside onto WhatsApp
  res = tracker.evaluate({
    probe: { fgHwnd: 5000, fgPid: 999, isDown: true, tapped: true, outside: true, pointPid: 999 },
    winHwnd,
    ownPid,
    elapsedMs: 260,
  });
  assert.deepEqual(res, { shouldHide: true, reason: 'outside-click' });
});

test('winFocusTracker hides on fast outside tap between polls, but ignores clicks on own select popups or drags', () => {
  const tracker = createWinFocusTracker();
  const winHwnd = 1000;
  const ownPid = 200;

  // Clicking on own <select> dropdown extending outside window bounds must not close
  let res = tracker.evaluate({
    probe: { fgHwnd: winHwnd, fgPid: ownPid, isDown: true, tapped: true, outside: true, pointPid: ownPid },
    winHwnd,
    ownPid,
    elapsedMs: 300,
  });
  assert.equal(res.shouldHide, false);
  assert.equal(tracker.hasSawOsFocus(), true);

  // Release after drag/click started inside -> must not false-trigger on tapped bit
  res = tracker.evaluate({
    probe: { fgHwnd: winHwnd, fgPid: ownPid, isDown: false, tapped: true, outside: true, pointPid: 999 },
    winHwnd,
    ownPid,
    elapsedMs: 350,
  });
  assert.equal(res.shouldHide, false);

  // Fast tap outside after release -> hides
  res = tracker.evaluate({
    probe: { fgHwnd: winHwnd, fgPid: ownPid, isDown: false, tapped: true, outside: true, pointPid: 999 },
    winHwnd,
    ownPid,
    elapsedMs: 420,
  });
  assert.deepEqual(res, { shouldHide: true, reason: 'outside-click' });
});

test('winFocusTracker hides on OS foreground switch after popup had OS focus, and ignores opening grace period', () => {
  const tracker = createWinFocusTracker();
  const winHwnd = 1000;
  const ownPid = 200;

  // Opening click still held during < 180ms grace period
  let res = tracker.evaluate({
    probe: { fgHwnd: 5000, fgPid: 999, isDown: true, tapped: true, outside: true, pointPid: 999 },
    winHwnd,
    ownPid,
    elapsedMs: 60,
  });
  assert.equal(res.shouldHide, false);

  // Releasing held opening click at 120ms
  res = tracker.evaluate({
    probe: { fgHwnd: winHwnd, fgPid: ownPid, isDown: false, tapped: false, outside: true, pointPid: 999 },
    winHwnd,
    ownPid,
    elapsedMs: 120,
  });
  assert.equal(res.shouldHide, false);
  assert.equal(tracker.hasSawOsFocus(), true);

  // Alt+Tab or switching to another app at >= 250ms hides popup
  res = tracker.evaluate({
    probe: { fgHwnd: 5000, fgPid: 999, isDown: false, tapped: false, outside: false, pointPid: ownPid },
    winHwnd,
    ownPid,
    elapsedMs: 280,
  });
  assert.deepEqual(res, { shouldHide: true, reason: 'foreground-lost' });
});
