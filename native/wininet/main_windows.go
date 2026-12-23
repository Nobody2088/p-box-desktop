// Per-user LAN connection only. No elevation, registry path or command arguments.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"runtime"
	"syscall"
	"unsafe"
)

type Option struct {
	Key   uint32
	_     uint32
	Value uintptr
}
type List struct {
	Size          uint32
	Conn          *uint16
	Count, Failed uint32
	Options       *Option
}
type Settings struct {
	Flags               uint32
	Server, Bypass, Pac string
}
type Command struct {
	Op              string
	Expected, Value *Settings
}

var internet = syscall.NewLazyDLL(os.Getenv("SystemRoot") + `\System32\wininet.dll`)
var query = internet.NewProc("InternetQueryOptionW")
var set = internet.NewProc("InternetSetOptionW")
var free = syscall.NewLazyDLL("kernel32.dll").NewProc("GlobalFree")

func ensure(ok bool) {
	if !ok {
		panic("WinINet operation failed")
	}
}

func text(addr uintptr) string {
	p := (*uint16)(unsafe.Pointer(addr))
	if p == nil {
		return ""
	}
	defer free.Call(uintptr(unsafe.Pointer(p)))
	var n int
	for ; n < 65536; n++ {
		if *(*uint16)(unsafe.Add(unsafe.Pointer(p), n*2)) == 0 {
			break
		}
	}
	ensure(n < 65536)
	return syscall.UTF16ToString(unsafe.Slice(p, n))
}
func get() Settings {
	a := []Option{{Key: 10}, {Key: 2}, {Key: 3}, {Key: 4}}
	l := List{Size: 32, Count: 4, Options: &a[0]}
	size := l.Size
	ok, _, _ := query.Call(0, 75, uintptr(unsafe.Pointer(&l)), uintptr(unsafe.Pointer(&size)))
	ensure(ok != 0)
	s := Settings{uint32(a[0].Value), text(a[1].Value), text(a[2].Value), text(a[3].Value)}
	runtime.KeepAlive(a)
	return s
}
func notify() {
	for _, key := range []uintptr{39, 37} {
		ok, _, _ := set.Call(0, key, 0, 0)
		ensure(ok != 0)
	}
}
func put(s Settings) {
	ensure(s.Flags <= 15)
	// Keep the stored PAC URL. Only disable its flag while the lease is held.
	server, e := syscall.UTF16PtrFromString(s.Server)
	ensure(e == nil)
	bypass, e := syscall.UTF16PtrFromString(s.Bypass)
	ensure(e == nil)
	a := []Option{{Key: 1}, {Key: 2, Value: uintptr(unsafe.Pointer(server))}, {Key: 3, Value: uintptr(unsafe.Pointer(bypass))}}
	a[0].Value = uintptr(s.Flags)
	l := List{Size: 32, Count: uint32(len(a)), Options: &a[0]}
	ok, _, _ := set.Call(0, 75, uintptr(unsafe.Pointer(&l)), uintptr(l.Size))
	runtime.KeepAlive(server)
	runtime.KeepAlive(bypass)
	runtime.KeepAlive(a)
	ensure(ok != 0)
	notify()
}
func main() {
	defer func() {
		if recover() != nil {
			fmt.Fprintln(os.Stderr, "WinINet operation failed")
			os.Exit(2)
		}
	}()
	ensure(unsafe.Sizeof(Option{}) == 16 && unsafe.Sizeof(List{}) == 32)
	var c Command
	ensure(json.NewDecoder(io.LimitReader(os.Stdin, 1048576)).Decode(&c) == nil)
	switch c.Op {
	case "read":
		ensure(json.NewEncoder(os.Stdout).Encode(get()) == nil)
	case "set":
		ensure(c.Expected != nil && c.Value != nil && *c.Expected == get() && c.Value.Pac == c.Expected.Pac)
		put(*c.Value)
	case "notify":
		notify()
	default:
		panic("invalid")
	}
}
