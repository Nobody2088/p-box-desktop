package main

import (
	"os"
	"syscall"
	"unsafe"
)

func init() {
	var token syscall.Token
	proc, err := syscall.GetCurrentProcess()
	if err != nil || syscall.OpenProcessToken(proc, syscall.TOKEN_QUERY, &token) != nil {
		os.Exit(7)
	}
	defer token.Close()
	var elevated, used uint32
	ok, _, _ := syscall.NewLazyDLL("advapi32.dll").NewProc("GetTokenInformation").Call(uintptr(token), 20, uintptr(unsafe.Pointer(&elevated)), 4, uintptr(unsafe.Pointer(&used)))
	if ok == 0 || elevated != 0 {
		os.Exit(7)
	}
}
