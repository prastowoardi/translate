#!/usr/bin/env python3
"""Simulate Ctrl+V paste on Linux (Wayland XDG RemoteDesktop portal or X11 XTest)."""

import argparse
import ctypes
import json
import os
import subprocess
import sys
import time

# Linux evdev keycodes (<linux/input-event-codes.h>)
EVDEV_KEY_LEFTCTRL = 29
EVDEV_KEY_V = 47

# X11 / XKB keysyms
XK_CONTROL_L = 0xFFE3
XK_CONTROL_R = 0xFFE4
XK_SHIFT_L = 0xFFE1
XK_SHIFT_R = 0xFFE2
XK_ALT_L = 0xFFE9
XK_ALT_R = 0xFFEA
XK_SUPER_L = 0xFFEB
XK_SUPER_R = 0xFFEC
XK_V_LOWER = 0x0076
XK_V_UPPER = 0x0056


def emit(payload):
    sys.stdout.write(json.dumps(payload) + '\n')
    sys.stdout.flush()


def load_restore_token(token_file):
    if not token_file:
        return ''
    try:
        with open(token_file, 'r', encoding='utf-8') as f:
            data = json.load(f)
        token = data.get('restore_token', '')
        return token if isinstance(token, str) else ''
    except Exception:
        return ''


def save_restore_token(token_file, token):
    if not token_file:
        return
    try:
        parent = os.path.dirname(token_file)
        if parent:
            os.makedirs(parent, exist_ok=True)
        tmp_path = f'{token_file}.tmp.{os.getpid()}'
        with open(tmp_path, 'w', encoding='utf-8') as f:
            json.dump({'restore_token': token}, f)
        os.chmod(tmp_path, 0o600)
        os.replace(tmp_path, token_file)
    except Exception:
        pass


def clear_restore_token(token_file):
    if not token_file:
        return
    try:
        if os.path.exists(token_file):
            os.unlink(token_file)
    except Exception:
        pass


def prefers_keysym_for_v():
    """Use keysym for non-QWERTY Latin layouts (Dvorak/Colemak/Workman/Bepo) so 'v' maps by letter."""
    try:
        out = subprocess.check_output(
            ['gsettings', 'get', 'org.gnome.desktop.input-sources', 'sources'],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=1.0,
        ).lower()
        for layout in ('dvorak', 'colemak', 'workman', 'bepo'):
            if layout in out:
                return True
    except Exception:
        pass
    return False


def paste_wayland_portal(token_file, delay_ms):
    start_ts = time.monotonic()
    try:
        import gi
        gi.require_version('Gio', '2.0')
        from gi.repository import Gio, GLib
    except Exception as exc:
        emit({'ok': False, 'reason': 'unavailable', 'error': f'gi unavailable: {exc}'})
        return

    try:
        bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    except Exception as exc:
        emit({'ok': False, 'reason': 'unavailable', 'error': f'session bus unavailable: {exc}'})
        return

    portal_bus = 'org.freedesktop.portal.Desktop'
    portal_path = '/org/freedesktop/portal/desktop'
    rd_iface = 'org.freedesktop.portal.RemoteDesktop'
    session_iface = 'org.freedesktop.portal.Session'

    try:
        ver_variant = bus.call_sync(
            portal_bus,
            portal_path,
            'org.freedesktop.DBus.Properties',
            'Get',
            GLib.Variant('(ss)', (rd_iface, 'version')),
            GLib.VariantType('(v)'),
            Gio.DBusCallFlags.NONE,
            2000,
            None,
        )
        portal_version = int(ver_variant.unpack()[0])
    except Exception as exc:
        emit({'ok': False, 'reason': 'unavailable', 'error': f'RemoteDesktop portal unavailable: {exc}'})
        return

    sender = bus.get_unique_name()
    if not sender or not sender.startswith(':'):
        emit({'ok': False, 'reason': 'unavailable', 'error': 'invalid DBus unique name'})
        return
    sender_clean = sender[1:].replace('.', '_')
    pid = os.getpid()
    seq = 0

    def next_token(prefix):
        nonlocal seq
        seq += 1
        return f'translate_{prefix}_{pid}_{seq}'

    def call_portal(method_name, variant_sig, args_tuple, timeout_ms=45000):
        req_token = next_token('req')
        expected_path = f'/org/freedesktop/portal/desktop/request/{sender_clean}/{req_token}'
        target_paths = {expected_path}
        result_box = {}
        loop = GLib.MainLoop()

        def on_response(_conn, _snd, obj_path, _iface, _sig, params):
            if obj_path in target_paths:
                resp_code, results = params.unpack()
                result_box['response'] = int(resp_code)
                result_box['results'] = results or {}
                loop.quit()

        def on_timeout():
            result_box['timeout'] = True
            loop.quit()
            return False

        sub_id = bus.signal_subscribe(
            portal_bus,
            'org.freedesktop.portal.Request',
            'Response',
            None,
            None,
            Gio.DBusSignalFlags.NONE,
            on_response,
        )
        timeout_id = GLib.timeout_add(timeout_ms, on_timeout)
        try:
            # Inject handle_token into the last dict element (options)
            opts = args_tuple[-1]
            opts['handle_token'] = GLib.Variant('s', req_token)
            ret = bus.call_sync(
                portal_bus,
                portal_path,
                rd_iface,
                method_name,
                GLib.Variant(variant_sig, args_tuple),
                GLib.VariantType('(o)'),
                Gio.DBusCallFlags.NONE,
                5000,
                None,
            )
            actual_path = ret.unpack()[0]
            target_paths.add(actual_path)
            if 'response' not in result_box and 'timeout' not in result_box:
                loop.run()
        finally:
            GLib.source_remove(timeout_id)
            bus.signal_unsubscribe(sub_id)

        if result_box.get('timeout'):
            raise TimeoutError(f'{method_name} timed out')
        return result_box.get('response', 2), result_box.get('results', {})

    session_handle = None
    saved_token = load_restore_token(token_file)

    try:
        sess_token = next_token('sess')
        resp, res = call_portal(
            'CreateSession',
            '(a{sv})',
            ({'session_handle_token': GLib.Variant('s', sess_token)},),
            timeout_ms=5000,
        )
        if resp != 0 or not res.get('session_handle'):
            emit({'ok': False, 'reason': 'unavailable', 'error': f'CreateSession failed ({resp})'})
            return
        session_handle = res['session_handle']

        select_opts = {
            'types': GLib.Variant('u', 1),  # 1 = Keyboard
        }
        if portal_version >= 2:
            select_opts['persist_mode'] = GLib.Variant('u', 2)  # Persist until revoked
            if saved_token:
                select_opts['restore_token'] = GLib.Variant('s', saved_token)

        resp, _ = call_portal(
            'SelectDevices',
            '(oa{sv})',
            (session_handle, select_opts),
            timeout_ms=5000,
        )
        if resp != 0:
            emit({'ok': False, 'reason': 'unavailable', 'error': f'SelectDevices failed ({resp})'})
            return

        start_call_ts = time.monotonic()
        resp, res = call_portal(
            'Start',
            '(osa{sv})',
            (session_handle, '', {}),
            timeout_ms=55000,
        )
        start_elapsed = time.monotonic() - start_call_ts

        if resp != 0:
            if saved_token:
                clear_restore_token(token_file)
            emit({'ok': False, 'reason': 'denied', 'error': f'RemoteDesktop Start rejected ({resp})'})
            return

        devices = int(res.get('devices', 0))
        if (devices & 1) == 0:
            if saved_token:
                clear_restore_token(token_file)
            emit({'ok': False, 'reason': 'no-keyboard-device', 'error': 'Keyboard access not enabled'})
            return

        new_token = res.get('restore_token')
        if isinstance(new_token, str) and new_token:
            save_restore_token(token_file, new_token)

        # Wait for popup/dialog hide animation to restore focus and for user's shortcut keys to lift
        if start_elapsed >= 0.45:
            time.sleep(0.45)
        else:
            remaining = (delay_ms / 1000.0) - (time.monotonic() - start_ts)
            if remaining > 0:
                time.sleep(remaining)

        use_keysym = prefers_keysym_for_v()
        if use_keysym:
            notify_method = 'NotifyKeyboardKeysym'
            ctrl_key = XK_CONTROL_L
            v_key = XK_V_LOWER
        else:
            notify_method = 'NotifyKeyboardKeycode'
            ctrl_key = EVDEV_KEY_LEFTCTRL
            v_key = EVDEV_KEY_V

        def send_key(key_val, state):
            bus.call_sync(
                portal_bus,
                portal_path,
                rd_iface,
                notify_method,
                GLib.Variant('(oa{sv}iu)', (session_handle, {}, key_val, state)),
                None,
                Gio.DBusCallFlags.NONE,
                2000,
                None,
            )

        # Warm up Mutter's virtual keyboard device so Wayland/Qt/IBus clients process
        # the new wl_keyboard keymap before the actual Ctrl+V chord arrives.
        send_key(ctrl_key, 1)
        time.sleep(0.025)
        send_key(ctrl_key, 0)
        time.sleep(0.06)

        send_key(ctrl_key, 1)
        time.sleep(0.045)
        send_key(v_key, 1)
        time.sleep(0.035)
        send_key(v_key, 0)
        time.sleep(0.03)
        send_key(ctrl_key, 0)

        # Allow compositor and target app to deliver/handle paste before tearing down the session
        time.sleep(0.14)
        emit({'ok': True, 'method': 'wayland-portal'})
    except Exception as exc:
        emit({'ok': False, 'reason': 'error', 'error': str(exc)})
    finally:
        if session_handle:
            try:
                bus.call_sync(
                    portal_bus,
                    session_handle,
                    session_iface,
                    'Close',
                    None,
                    None,
                    Gio.DBusCallFlags.NONE,
                    1500,
                    None,
                )
            except Exception:
                pass


def wait_x11_modifiers_release(x11, dpy, timeout_s=0.5):
    mod_syms = (
        XK_CONTROL_L,
        XK_CONTROL_R,
        XK_SHIFT_L,
        XK_SHIFT_R,
        XK_ALT_L,
        XK_ALT_R,
        XK_SUPER_L,
        XK_SUPER_R,
    )
    mod_codes = [kc for sym in mod_syms if (kc := x11.XKeysymToKeycode(dpy, sym)) > 0]
    if not mod_codes:
        return

    keymap = (ctypes.c_char * 32)()
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        x11.XQueryKeymap(dpy, keymap)
        held = False
        for kc in mod_codes:
            byte_val = keymap[kc >> 3][0] if isinstance(keymap[kc >> 3], bytes) else keymap[kc >> 3]
            if byte_val & (1 << (kc & 7)):
                held = True
                break
        if not held:
            return
        time.sleep(0.015)


def paste_x11_xtest(delay_ms):
    try:
        x11 = ctypes.CDLL('libX11.so.6')
        xtst = ctypes.CDLL('libXtst.so.6')
    except OSError as exc:
        emit({'ok': False, 'reason': 'unavailable', 'error': f'X11/XTest libraries unavailable: {exc}'})
        return

    x11.XOpenDisplay.argtypes = [ctypes.c_char_p]
    x11.XOpenDisplay.restype = ctypes.c_void_p
    x11.XCloseDisplay.argtypes = [ctypes.c_void_p]
    x11.XCloseDisplay.restype = ctypes.c_int
    x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]
    x11.XKeysymToKeycode.restype = ctypes.c_uint8
    x11.XQueryKeymap.argtypes = [ctypes.c_void_p, ctypes.c_char * 32]
    x11.XQueryKeymap.restype = ctypes.c_int
    x11.XFlush.argtypes = [ctypes.c_void_p]
    x11.XFlush.restype = ctypes.c_int
    x11.XSync.argtypes = [ctypes.c_void_p, ctypes.c_int]
    x11.XSync.restype = ctypes.c_int

    xtst.XTestFakeKeyEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
    xtst.XTestFakeKeyEvent.restype = ctypes.c_int

    dpy = x11.XOpenDisplay(None)
    if not dpy:
        emit({'ok': False, 'reason': 'unavailable', 'error': 'XOpenDisplay returned NULL'})
        return

    try:
        if delay_ms > 0:
            time.sleep(delay_ms / 1000.0)

        wait_x11_modifiers_release(x11, dpy, timeout_s=0.5)

        ctrl_kc = x11.XKeysymToKeycode(dpy, XK_CONTROL_L) or (EVDEV_KEY_LEFTCTRL + 8)
        v_kc = (
            x11.XKeysymToKeycode(dpy, XK_V_LOWER)
            or x11.XKeysymToKeycode(dpy, XK_V_UPPER)
            or (EVDEV_KEY_V + 8)
        )

        xtst.XTestFakeKeyEvent(dpy, ctrl_kc, 1, 0)
        xtst.XTestFakeKeyEvent(dpy, v_kc, 1, 0)
        x11.XFlush(dpy)
        time.sleep(0.015)
        xtst.XTestFakeKeyEvent(dpy, v_kc, 0, 0)
        xtst.XTestFakeKeyEvent(dpy, ctrl_kc, 0, 0)
        x11.XSync(dpy, 0)
        emit({'ok': True, 'method': 'x11-xtest'})
    except Exception as exc:
        emit({'ok': False, 'reason': 'error', 'error': str(exc)})
    finally:
        x11.XCloseDisplay(dpy)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['wayland-portal', 'x11-xtest'])
    parser.add_argument('--token-file', default='')
    parser.add_argument('--delay-ms', type=int, default=120)
    args = parser.parse_args()

    if args.mode == 'wayland-portal':
        paste_wayland_portal(args.token_file, args.delay_ms)
    else:
        paste_x11_xtest(args.delay_ms)


if __name__ == '__main__':
    main()
