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
NSApplicationActivateIgnoringOtherApps = 1 << 1

cf.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
cf.CFStringCreateWithCString.restype = ctypes.c_void_p
cf.CFStringGetLength.argtypes = [ctypes.c_void_p]
cf.CFStringGetLength.restype = ctypes.c_long
cf.CFStringGetMaximumSizeForEncoding.argtypes = [ctypes.c_long, ctypes.c_uint32]
cf.CFStringGetMaximumSizeForEncoding.restype = ctypes.c_long
cf.CFStringGetCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_long, ctypes.c_uint32]
cf.CFStringGetCString.restype = ctypes.c_bool
cf.CFGetTypeID.argtypes = [ctypes.c_void_p]
cf.CFGetTypeID.restype = ctypes.c_ulong
cf.CFStringGetTypeID.argtypes = []
cf.CFStringGetTypeID.restype = ctypes.c_ulong
cf.CFRelease.argtypes = [ctypes.c_void_p]

app_services.AXIsProcessTrusted.restype = ctypes.c_bool
app_services.AXUIElementCreateSystemWide.restype = ctypes.c_void_p
app_services.AXUIElementCopyAttributeValue.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
app_services.AXUIElementCopyAttributeValue.restype = ctypes.c_int32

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


def wait_for_modifiers_release(timeout=0.55):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        flags = cg.CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState)
        if (flags & MODIFIER_MASK) == 0:
            return True
        time.sleep(0.015)
    return (cg.CGEventSourceFlagsState(kCGEventSourceStateHIDSystemState) & MODIFIER_MASK) == 0


def send_cmd_key(keycode):
    clean = wait_for_modifiers_release(0.55)
    source = cg.CGEventSourceCreate(kCGEventSourceStatePrivate)
    tap = kCGHIDEventTap if clean else kCGSessionEventTap
    ev_down = cg.CGEventCreateKeyboardEvent(source, keycode, True)
    ev_up = cg.CGEventCreateKeyboardEvent(source, keycode, False)
    try:
        cg.CGEventSetFlags(ev_down, kCGEventFlagMaskCommand)
        cg.CGEventSetFlags(ev_up, kCGEventFlagMaskCommand)
        cg.CGEventPost(tap, ev_down)
        time.sleep(0.02)
        cg.CGEventPost(tap, ev_up)
    finally:
        if ev_down:
            cf.CFRelease(ev_down)
        if ev_up:
            cf.CFRelease(ev_up)
        if source:
            cf.CFRelease(source)


def get_frontmost_pid():
    try:
        objc = ctypes.cdll.LoadLibrary('/usr/lib/libobjc.A.dylib')
        ctypes.cdll.LoadLibrary('/System/Library/Frameworks/AppKit.framework/AppKit')
        objc.objc_getClass.restype = ctypes.c_void_p
        objc.sel_registerName.restype = ctypes.c_void_p
        msg_ptr = ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)(('objc_msgSend', objc))
        msg_int = ctypes.CFUNCTYPE(ctypes.c_int32, ctypes.c_void_p, ctypes.c_void_p)(('objc_msgSend', objc))
        ws_cls = objc.objc_getClass(b'NSWorkspace')
        ws = msg_ptr(ws_cls, objc.sel_registerName(b'sharedWorkspace'))
        front = msg_ptr(ws, objc.sel_registerName(b'frontmostApplication'))
        if not front:
            return 0
        return int(msg_int(front, objc.sel_registerName(b'processIdentifier')) or 0)
    except Exception:
        return 0


def activate_pid(pid):
    if not pid or pid <= 0:
        return False
    try:
        objc = ctypes.cdll.LoadLibrary('/usr/lib/libobjc.A.dylib')
        ctypes.cdll.LoadLibrary('/System/Library/Frameworks/AppKit.framework/AppKit')
        objc.objc_getClass.restype = ctypes.c_void_p
        objc.sel_registerName.restype = ctypes.c_void_p
        msg_pid = ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int32)(('objc_msgSend', objc))
        msg_act = ctypes.CFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint64)(('objc_msgSend', objc))
        ra_cls = objc.objc_getClass(b'NSRunningApplication')
        app_obj = msg_pid(ra_cls, objc.sel_registerName(b'runningApplicationWithProcessIdentifier:'), int(pid))
        if not app_obj:
            return False
        return bool(msg_act(app_obj, objc.sel_registerName(b'activateWithOptions:'), NSApplicationActivateIgnoringOtherApps))
    except Exception:
        return False


if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else 'read'
    if mode == 'check':
        print('trusted' if app_services.AXIsProcessTrusted() else 'untrusted')
    elif mode == 'ax':
        sys.stdout.write(read_ax_selected_text())
    elif mode == 'copy':
        send_cmd_key(KEY_C)
    elif mode == 'frontmost':
        sys.stdout.write(str(get_frontmost_pid()))
    elif mode == 'paste':
        target_pid = int(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2].isdigit() else 0
        if target_pid > 0:
            activate_pid(target_pid)
            time.sleep(0.08)
        send_cmd_key(KEY_V)
