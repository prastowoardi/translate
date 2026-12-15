function parseWinProbeOutput(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const parts = raw.trim().split(',').map((part) => Number(part));
  if (parts.length < 6 || parts.some((n) => Number.isNaN(n))) return null;

  const [fgHwnd, fgPid, downNum, tappedNum, outsideNum, pointPid] = parts;
  return {
    fgHwnd,
    fgPid,
    isDown: downNum === 1,
    tapped: tappedNum === 1,
    outside: outsideNum === 1,
    pointPid,
  };
}

function createWinFocusTracker() {
  let sawOsFocus = false;
  let lastMouseDown = false;

  function reset() {
    sawOsFocus = false;
    lastMouseDown = false;
  }

  function hasSawOsFocus() {
    return sawOsFocus;
  }

  function evaluate({ probe, winHwnd, ownPid, elapsedMs }) {
    if (!probe || !winHwnd) {
      return { shouldHide: false, reason: '' };
    }

    if (probe.fgHwnd === winHwnd) {
      sawOsFocus = true;
    }

    if (elapsedMs >= 250 && sawOsFocus && probe.fgHwnd !== winHwnd && probe.fgPid !== ownPid) {
      return { shouldHide: true, reason: 'foreground-lost' };
    }

    const freshPress = !lastMouseDown && probe.isDown;
    const fastTap = !lastMouseDown && !probe.isDown && probe.tapped;
    lastMouseDown = probe.isDown;

    if (elapsedMs >= 180 && (freshPress || fastTap) && probe.outside && probe.pointPid !== ownPid) {
      return { shouldHide: true, reason: 'outside-click' };
    }

    return { shouldHide: false, reason: '' };
  }

  return {
    reset,
    hasSawOsFocus,
    evaluate,
  };
}

module.exports = {
  parseWinProbeOutput,
  createWinFocusTracker,
};
