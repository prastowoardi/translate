#!/usr/bin/env python3
import ctypes
import sys
import time

app_services = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices')
cg = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics')
cf = ctypes.cdll.LoadLibrary('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')

kCFStringEncodingUTF8 = 0x08000100
kCGHIDEventTap = 0
kCGEventSourceStateHIDSystemState = 1
kCGEventFlagMaskCommand = 0x100000
KEY_C = 8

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


def send_cmd_c():
    source = cg.CGEventSourceCreate(kCGEventSourceStateHIDSystemState)
    ev_down = cg.CGEventCreateKeyboardEvent(source, KEY_C, True)
    ev_up = cg.CGEventCreateKeyboardEvent(source, KEY_C, False)
    try:
        cg.CGEventSetFlags(ev_down, kCGEventFlagMaskCommand)
        cg.CGEventSetFlags(ev_up, kCGEventFlagMaskCommand)
        cg.CGEventPost(kCGHIDEventTap, ev_down)
        time.sleep(0.02)
        cg.CGEventPost(kCGHIDEventTap, ev_up)
    finally:
        if ev_down:
            cf.CFRelease(ev_down)
        if ev_up:
            cf.CFRelease(ev_up)
        if source:
            cf.CFRelease(source)


if __name__ == '__main__':
    mode = sys.argv[1] if len(sys.argv) > 1 else 'read'
    if mode == 'check':
        print('trusted' if app_services.AXIsProcessTrusted() else 'untrusted')
    elif mode == 'ax':
        sys.stdout.write(read_ax_selected_text())
    elif mode == 'copy':
        send_cmd_c()
