// Non-elevated, one-shot Windows UAC broker. No path or command input.
package main

import (
	"crypto/sha256"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"unsafe"
)

var expected string // SHA-256 set by build, never read from runtime configuration.

type executeInfo struct {
	size, mask                   uint32
	hwnd                         uintptr
	verb, file, params, dir      *uint16
	show                         int32
	instance, idList, class, key uintptr
	hotKey                       uint32
	icon, process                uintptr
}

func u16(s string) *uint16 {
	p, e := syscall.UTF16PtrFromString(s)
	if e != nil {
		panic(e)
	}
	return p
}
func lock(path string, dir bool) (syscall.Handle, error) {
	// Disallow junctions as well as renaming an ancestor during the prompt.
	flags := uint32(0x00200000)
	share := uint32(syscall.FILE_SHARE_READ)
	mode := uint32(syscall.GENERIC_READ)
	if dir {
		flags |= 0x02000000
		share |= syscall.FILE_SHARE_WRITE
		mode = 0x80
	}
	h, e := syscall.CreateFile(u16(path), mode, share, nil, syscall.OPEN_EXISTING, flags, 0)
	if e != nil {
		return h, e
	}
	var info syscall.ByHandleFileInformation
	if syscall.GetFileInformationByHandle(h, &info) != nil || info.FileAttributes&syscall.FILE_ATTRIBUTE_REPARSE_POINT != 0 || (info.FileAttributes&syscall.FILE_ATTRIBUTE_DIRECTORY != 0) != dir {
		syscall.CloseHandle(h)
		return 0, syscall.EINVAL
	}
	return h, nil
}
func run() int {
	if len(os.Args) != 3 || !regexp.MustCompile("^[a-f0-9]{64}$").MatchString(os.Args[1]) || !regexp.MustCompile("^[1-9][0-9]{0,9}$").MatchString(os.Args[2]) {
		return 2
	}
	data, e := io.ReadAll(io.LimitReader(os.Stdin, 24<<20))
	if e != nil || len(data) == 0 || len(data) >= 24<<20 || fmt.Sprintf("%x", sha256.Sum256(data)) != expected {
		return 2
	}
	var system [32768]uint16
	n, _, _ := syscall.NewLazyDLL("kernel32.dll").NewProc("GetSystemDirectoryW").Call(uintptr(unsafe.Pointer(&system[0])), uintptr(len(system)))
	if n == 0 || n >= uintptr(len(system)) {
		return 2
	}
	sys := syscall.UTF16ToString(system[:n])
	home := filepath.Clean(os.Getenv("LOCALAPPDATA"))
	if !filepath.IsAbs(home) || !strings.EqualFold(filepath.VolumeName(home), filepath.VolumeName(sys)) || strings.ContainsAny(home[2:], "%:") {
		return 2
	}
	path := home[:3]
	for _, segment := range strings.Split(home[3:], "\\") {
		if segment == "" || strings.TrimRight(segment, ". ") != segment {
			return 2
		}
		path = filepath.Join(path, segment)
		h, e := lock(path, true)
		if e != nil {
			return 2
		}
		defer syscall.CloseHandle(h)
	}
	tmp, e := os.MkdirTemp(home, "PBoxTun-")
	if e != nil {
		return 2
	}
	defer os.Remove(tmp)
	h, e := lock(tmp, true)
	if e != nil {
		return 2
	}
	defer syscall.CloseHandle(h)
	file := filepath.Join(tmp, "P-BOX Network.exe")
	if len(syscall.StringToUTF16(file)) >= 260 {
		return 2
	}
	out, e := os.OpenFile(file, os.O_EXCL|os.O_CREATE|os.O_WRONLY, 0500)
	if e != nil {
		return 2
	}
	defer os.Remove(file)
	_, e = out.Write(data)
	if out.Close() != nil || e != nil {
		return 2
	}
	fh, e := lock(file, false)
	if e != nil {
		return 2
	}
	held := os.NewFile(uintptr(fh), file)
	defer held.Close()
	hash := sha256.New()
	if count, e := io.Copy(hash, io.LimitReader(held, int64(len(data))+1)); e != nil || count != int64(len(data)) || fmt.Sprintf("%x", hash.Sum(nil)) != expected {
		return 2
	}
	s := executeInfo{mask: 0x140, verb: u16("runas"), file: u16(file), params: u16(os.Args[1] + " " + os.Args[2]), dir: u16(sys)}
	s.size = uint32(unsafe.Sizeof(s))
	ok, _, err := syscall.NewLazyDLL(filepath.Join(sys, "shell32.dll")).NewProc("ShellExecuteExW").Call(uintptr(unsafe.Pointer(&s)))
	if ok == 0 {
		if err == syscall.Errno(1223) {
			return 4
		}
		return 3
	}
	process := syscall.Handle(s.process)
	defer syscall.CloseHandle(process)
	if _, e = syscall.WaitForSingleObject(process, syscall.INFINITE); e != nil {
		return 3
	}
	var exit uint32
	if syscall.GetExitCodeProcess(process, &exit) != nil || exit != 0 {
		return 3
	}
	return 0
}
func main() { os.Exit(run()) }
