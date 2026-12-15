package main

import (
	"errors"
	"runtime"
	"syscall"
	"unsafe"
)

type credential struct {
	flags, kind     uint32
	target, comment *uint16
	written         syscall.Filetime
	size            uint32
	blob            *byte
	persist, count  uint32
	attrs           uintptr
	alias, user     *uint16
}

func vault(op, id, value string) (string, error) {
	dll := syscall.NewLazyDLL("advapi32.dll")
	name, _ := syscall.UTF16PtrFromString(id)
	defer runtime.KeepAlive(name)
	target := uintptr(unsafe.Pointer(name))
	switch op {
	case "save":
		b := []byte(value)
		c := credential{kind: 1, target: name, size: uint32(len(b)), blob: &b[0], persist: 2, user: name}
		ok, _, err := dll.NewProc("CredWriteW").Call(uintptr(unsafe.Pointer(&c)), 0)
		runtime.KeepAlive(c)
		if ok == 0 {
			return "", err
		}
	case "read":
		var c *credential
		ok, _, err := dll.NewProc("CredReadW").Call(target, 1, 0, uintptr(unsafe.Pointer(&c)))
		if ok == 0 {
			return "", err
		}
		defer dll.NewProc("CredFree").Call(uintptr(unsafe.Pointer(c)))
		return string(unsafe.Slice(c.blob, c.size)), nil
	case "remove":
		ok, _, err := dll.NewProc("CredDeleteW").Call(target, 1, 0)
		if ok == 0 && !errors.Is(err, syscall.Errno(1168)) {
			return "", err
		}
	}
	return "", nil
}
