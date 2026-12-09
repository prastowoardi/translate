#!/usr/bin/env python3
import ctypes
import sys
import time

app_services = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices')
cg = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
cf = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')

kCFStringEncodingUTF8 = 0x08000100
kCGHIDEventTap = 0
kCGSessionEventTap = 1
kCGEventSourceStatePrivate = -1
kCGEventSourceStateHIDSystemState = 1
kCGEventFlagMaskShift = 0x00020000
kCGEventFlagMaskControl = 0x00040000
kCGEventFlagMaskAlternate = 0x00080000
kCGEventFlagMaskCommand = 0x00100000
MODIFIER_MASK = (
    kCGEventFlagMaskShift
    | kCGEventFlagMaskControl
    | kCGEventFlagMaskAlternate
    | kCGEventFlagMaskCommand
)
KEY_C = 8
KEY_V = 9
KEY_COMMAND = 55
NSApplicationActivateIgnoringOtherApps = 1 << 1
NSApplicationActivationPolicyProhibited = 2

cf.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
cf.CFStringCreateWithCString.restype = ctypes.c_void_p
cf.CFStringGetLength.argtypes = [ctypes.c_void_p]
cf.CFStringGetLength.restype = ctypes.c_long
cf.CFStringGetMaximumSizeForEncoding.argtypes = [ctypes.c_long, ctypes.c_uint32]
cf.CFStringGetMaximumSizeForEncoding.restype = ctypes.c_long
cf.CFStringGetCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_long, ctypes.c_uint32]
cf.CFStringGetCString.restype = ctypes.c_bool
cf.CFArrayGetCount.argtypes = [ctypes.c_void_p]
cf.CFArrayGetCount.restype = ctypes.c_long
cf.CFArrayGetValueAtIndex.argtypes = [ctypes.c_void_p, ctypes.c_long]
cf.CFArrayGetValueAtIndex.restype = ctypes.c_void_p
cf.CFBooleanGetValue.argtypes = [ctypes.c_void_p]
cf.CFBooleanGetValue.restype = ctypes.c_bool
cf.CFNumberGetValue.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
cf.CFNumberGetValue.restype = ctypes.c_bool
cf.CFGetTypeID.argtypes = [ctypes.c_void_p]
cf.CFGetTypeID.restype = ctypes.c_ulong
cf.CFStringGetTypeID.argtypes = []
cf.CFStringGetTypeID.restype = ctypes.c_ulong
cf.CFBooleanGetTypeID.argtypes = []
cf.CFBooleanGetTypeID.restype = ctypes.c_ulong
cf.CFNumberGetTypeID.argtypes = []
cf.CFNumberGetTypeID.restype = ctypes.c_ulong
cf.CFRelease.argtypes = [ctypes.c_void_p]

app_services.AXIsProcessTrusted.restype = ctypes.c_bool
app_services.AXUIElementCreateSystemWide.restype = ctypes.c_void_p
app_services.AXUIElementCreateApplication.argtypes = [ctypes.c_int32]
app_services.AXUIElementCreateApplication.restype = ctypes.c_void_p
app_services.AXUIElementCopyAttributeValue.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
app_services.AXUIElementCopyAttributeValue.restype = ctypes.c_int32
app_services.AXUIElementPerformAction.argtypes = [ctypes.c_void_p, ctypes.c_void_p]
app_services.AXUIElementPerformAction.restype = ctypes.c_int32

cg.CGEventSourceCreate.argtypes = [ctypes.c_int32]
cg.CGEventSourceCreate.restype = ctypes.c_void_p
cg.CGEventSourceFlagsState.argtypes = [ctypes.c_int32]
cg.CGEventSourceFlagsState.restype = ctypes.c_uint64
cg.CGEventCreateKeyboardEvent.argtypes = [ctypes.c_void_p, ctypes.c_uint16, ctypes.c_bool]
cg.CGEventCreateKeyboardEvent.restype = ctypes.c_void_p
cg.CGEventSetFlags.argtypes = [ctypes.c_void_p, ctypes.c_uint64]
cg.CGEventPost.argtypes = [ctypes.c_uint32, ctypes.c_void_p]


def cfstr_to_py(ref):
    if not ref or cf.CFGetTypeID(ref) != cf.CFStringGetTypeID():
        return ''
    length = cf.CFStringGetLength(ref)
    max_size = cf.CFStringGetMaximumSizeForEncoding(length, kCFStringEncodingUTF8) + 1
    buf = ctypes.create_string_buffer(max_size)
    if cf.CFStringGetCString(ref, buf, max_size, kCFStringEncodingUTF8):
        return buf.value.decode('utf-8', errors='replace')
    return ''


def read_ax_selected_text():
    sys_wide = app_services.AXUIElementCreateSystemWide()
    if not sys_wide:
        return ''
    focused_attr = cf.CFStringCreateWithCString(None, b'AXFocusedUIElement', kCFStringEncodingUTF8)
    selected_attr = cf.CFStringCreateWithCString(None, b'AXSelectedText', kCFStringEncodingUTF8)
    focused_el = ctypes.c_void_p()
    selected_val = ctypes.c_void_p()
    result = ''
    try:
        err = app_services.AXUIElementCopyAttributeValue(sys_wide, focused_attr, ctypes.byref(focused_el))
        if err == 0 and focused_el.value:
            err2 = app_services.AXUIElementCopyAttributeValue(focused_el.value, selected_attr, ctypes.byref(selected_val))
            if err2 == 0 and selected_val.value:
                result = cfstr_to_py(selected_val.value)
    finally:
        if selected_val.value:
            cf.CFRelease(selected_val.value)
        if focused_el.value:
            cf.CFRelease(focused_el.value)
        cf.CFRelease(focused_attr)
        cf.CFRelease(selected_attr)
        cf.CFRelease(sys_wide)
    return result


def ax_copy_attr(el, name_bytes):
    attr = cf.CFStringCreateWithCString(None, name_bytes, kCFStringEncodingUTF8)
    val = ctypes.c_void_p()
    try:
        err = app_services.AXUIElementCopyAttributeValue(el, attr, ctypes.byref(val))
        return val.value if err == 0 and val.value else None
    finally:
        cf.CFRelease(attr)


def cfbool_to_py(ref):
    if not ref or cf.CFGetTypeID(ref) != cf.CFBooleanGetTypeID():
        return False
    return bool(cf.CFBooleanGetValue(ref))


def cfint_to_py(ref):
    if not ref or cf.CFGetTypeID(ref) != cf.CFNumberGetTypeID():
        return None
    val = ctypes.c_int32()
    return val.value if cf.CFNumberGetValue(ref, 3, ctypes.byref(val)) else None


def trigger_menu_copy():
    pid = get_frontmost_pid()
    if pid <= 0:
        return False
    ax_app = app_services.AXUIElementCreateApplication(pid)
    if not ax_app:
        return False
    press_action = cf.CFStringCreateWithCString(None, b'AXPress', kCFStringEncodingUTF8)
    menu_bar = None
    top_items = None
    try:
        menu_bar = ax_copy_attr(ax_app, b'AXMenuBar')
        if not menu_bar:
            return False
        top_items = ax_copy_attr(menu_bar, b'AXChildren')
        if not top_items:
            return False
        top_count = cf.CFArrayGetCount(top_items)
        # Standard macOS menu bar order: 0=Apple, 1=App, 2=File, 3=Edit, 4=Format/View.
        # Restricting to [3, 2, 4] avoids scanning huge History/Bookmarks/Window menus in browsers.
        candidate_indices = [idx for idx in (3, 2, 4) if idx < top_count]
        for i in candidate_indices:
            top_item = cf.CFArrayGetValueAtIndex(top_items, i)
            submenus = ax_copy_attr(top_item, b'AXChildren')
            if not submenus:
                continue
            try:
                if cf.CFArrayGetCount(submenus) == 0:
                    continue
                submenu = cf.CFArrayGetValueAtIndex(submenus, 0)
                menu_items = ax_copy_attr(submenu, b'AXChildren')
                if not menu_items:
                    continue
                try:
                    item_count = cf.CFArrayGetCount(menu_items)
                    for j in range(item_count):
                        mi = cf.CFArrayGetValueAtIndex(menu_items, j)
                        cmd_ref = ax_copy_attr(mi, b'AXMenuItemCmdChar')
                        cmd_char = cfstr_to_py(cmd_ref) if cmd_ref else ''
                        if cmd_ref:
                            cf.CFRelease(cmd_ref)
                        if cmd_char != 'C':
                            continue
                        mods_ref = ax_copy_attr(mi, b'AXMenuItemCmdModifiers')
                        mods_val = cfint_to_py(mods_ref) if mods_ref else 0
                        if mods_ref:
                            cf.CFRelease(mods_ref)
                        if mods_val not in (None, 0):
                            continue
                        enabled_ref = ax_copy_attr(mi, b'AXEnabled')
                        is_enabled = cfbool_to_py(enabled_ref) if enabled_ref else False
                        if enabled_ref:
                            cf.CFRelease(enabled_ref)
                        if not is_enabled:
                            continue
                        if app_services.AXUIElementPerformAction(mi, press_action) == 0:
                            return True
                finally:
                    cf.CFRelease(menu_items)
            finally:
                cf.CFRelease(submenus)
        return False
    except Exception:
        return False
    finally:
        if top_items:
            cf.CFRelease(top_items)
        if menu_bar:
            cf.CFRelease(menu_bar)
        cf.CFRelease(press_action)
        cf.CFRelease(ax_app)


def wait_for_modifiers_release(timeout=0.35):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        flags = cg.CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState)
        if (flags & MODIFIER_MASK) == 0:
            return True
        time.sleep(0.01)
    return (cg.CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState) & MODIFIER_MASK) == 0


def send_cmd_key(keycode, wait_modifiers=True):
    clean = wait_for_modifiers_release(0.35) if wait_modifiers else (
        (cg.CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState) & MODIFIER_MASK) == 0
    )
    source = cg.CGEventSourceCreate(kCGEventSourceStatePrivate)
    tap = kCGHIDEventTap if clean else kCGSessionEventTap
    cmd_down = cg.CGEventCreateKeyboardEvent(source, KEY_COMMAND, True)
    ev_down = cg.CGEventCreateKeyboardEvent(source, keycode, True)
    ev_up = cg.CGEventCreateKeyboardEvent(source, keycode, False)
    cmd_up = cg.CGEventCreateKeyboardEvent(source, KEY_COMMAND, False)
    try:
        cg.CGEventSetFlags(cmd_down, kCGEventFlagMaskCommand)
        cg.CGEventSetFlags(ev_down, kCGEventFlagMaskCommand)
        cg.CGEventSetFlags(ev_up, kCGEventFlagMaskCommand)
        cg.CGEventSetFlags(cmd_up, 0)
        cg.CGEventPost(tap, cmd_down)
        time.sleep(0.008)
        cg.CGEventPost(tap, ev_down)
        time.sleep(0.015)
        cg.CGEventPost(tap, ev_up)
        time.sleep(0.008)
        cg.CGEventPost(tap, cmd_up)
    finally:
        if cmd_down:
            cf.CFRelease(cmd_down)
        if ev_down:
            cf.CFRelease(ev_down)
        if ev_up:
            cf.CFRelease(ev_up)
        if cmd_up:
            cf.CFRelease(cmd_up)
        if source:
            cf.CFRelease(source)


_OBJC_STATE = None


def _get_objc_state():
    global _OBJC_STATE
    if _OBJC_STATE is None:
        objc = ctypes.cdll.LoadLibrary('/usr/lib/libobjc.A.dylib')
        ctypes.cdll.LoadLibrary('/System/Library/Frameworks/AppKit.framework/AppKit')
        objc.objc_getClass.restype = ctypes.c_void_p
        objc.sel_registerName.restype = ctypes.c_void_p
        msg_ptr = ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)(('objc_msgSend', objc))
        msg_policy = ctypes.CFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_long)(('objc_msgSend', objc))
        # Keep Python.app out of the Dock; otherwise loading AppKit registers it as a Foreground app.
        ns_app_cls = objc.objc_getClass(b'NSApplication')
        if ns_app_cls:
            ns_app = msg_ptr(ns_app_cls, objc.sel_registerName(b'sharedApplication'))
            if ns_app:
                msg_policy(ns_app, objc.sel_registerName(b'setActivationPolicy:'), NSApplicationActivationPolicyProhibited)
        _OBJC_STATE = {
            'msg_ptr': msg_ptr,
            'msg_int': ctypes.CFUNCTYPE(ctypes.c_int32, ctypes.c_void_p, ctypes.c_void_p)(('objc_msgSend', objc)),
            'msg_pid': ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int32)(('objc_msgSend', objc)),
            'msg_act': ctypes.CFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint64)(('objc_msgSend', objc)),
            'ws_cls': objc.objc_getClass(b'NSWorkspace'),
            'ra_cls': objc.objc_getClass(b'NSRunningApplication'),
            'sel_shared_ws': objc.sel_registerName(b'sharedWorkspace'),
            'sel_front_app': objc.sel_registerName(b'frontmostApplication'),
            'sel_pid': objc.sel_registerName(b'processIdentifier'),
            'sel_run_pid': objc.sel_registerName(b'runningApplicationWithProcessIdentifier:'),
            'sel_activate': objc.sel_registerName(b'activateWithOptions:'),
        }
    return _OBJC_STATE


def get_frontmost_pid():
    try:
        st = _get_objc_state()
        ws = st['msg_ptr'](st['ws_cls'], st['sel_shared_ws'])
        front = st['msg_ptr'](ws, st['sel_front_app'])
        if not front:
            return 0
        return int(st['msg_int'](front, st['sel_pid']) or 0)
    except Exception:
        return 0


def activate_pid(pid):
    if not pid or pid <= 0:
        return False
    try:
        st = _get_objc_state()
        app_obj = st['msg_pid'](st['ra_cls'], st['sel_run_pid'], int(pid))
        if not app_obj:
            return False
        return bool(st['msg_act'](app_obj, st['sel_activate'], NSApplicationActivateIgnoringOtherApps))
    except Exception:
        return False


def handle_command(mode, arg=''):
    if mode == 'check':
        return 'trusted' if app_services.AXIsProcessTrusted() else 'untrusted'
    if mode == 'ax':
        return read_ax_selected_text()
    if mode == 'frontmost':
        return str(get_frontmost_pid())
    if mode == 'prep':
        pid = get_frontmost_pid()
        ax_text = read_ax_selected_text()
        return f'{pid}\n{ax_text}'
    if mode == 'copy':
        wait_for_modifiers_release(0.35)
        if trigger_menu_copy():
            return 'menu'
        send_cmd_key(KEY_C, wait_modifiers=False)
        return 'key'
    if mode == 'copy-key':
        send_cmd_key(KEY_C, wait_modifiers=True)
        return 'key'
    if mode == 'paste':
        target_pid = int(arg) if arg and str(arg).isdigit() else 0
        if target_pid > 0:
            activate_pid(target_pid)
            time.sleep(0.06)
        send_cmd_key(KEY_V, wait_modifiers=True)
        return ''
    return ''


def run_daemon():
    import json
    # Pre-warm AppKit/objc handles once at startup
    _get_objc_state()
    sys.stdout.write('{"ready":true}\n')
    sys.stdout.flush()
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get('id')
            out = handle_command(req.get('cmd', ''), req.get('arg', ''))
            sys.stdout.write(json.dumps({'id': req_id, 'out': out}) + '\n')
        except Exception as exc:
            sys.stdout.write(json.dumps({'id': req_id, 'out': '', 'error': str(exc)}) + '\n')
        sys.stdout.flush()


if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else 'read'
    if mode == '--daemon':
        run_daemon()
    else:
        arg = sys.argv[2] if len(sys.argv) > 2 else ''
        out = handle_command(mode, arg)
        if mode == 'check':
            print(out)
        elif out:
            sys.stdout.write(out)
