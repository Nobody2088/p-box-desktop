// Unprivileged replacement watchdog. It accepts no paths and never executes
// archive scripts. The only possible target is this user's standard installation.
package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

type envelope struct{ Payload, Signature []byte }
type manifest struct {
	Schema, Size                            int
	ID, Version, Target, File, SHA256, Asar string
}

var valid = regexp.MustCompile(`^(0|[1-9][0-9]{0,6})\.(0|[1-9][0-9]{0,6})\.(0|[1-9][0-9]{0,6})$`)
var fail = errors.New("invalid installation")

func target() string {
	if runtime.GOOS == "windows" {
		return "win32-x64"
	}
	return "darwin-arm64"
}
func verify(b []byte) (manifest, error) {
	var e envelope
	var m manifest
	key, _ := base64.StdEncoding.DecodeString("MCowBQYDK2VwAyEAyGSUhqM0hh9bb2X1p+Yby33SmWcPJX+P1u8L8URBc5M=")
	if len(b) > 8192 || json.Unmarshal(b, &e) != nil || !ed25519.Verify(key[12:], append([]byte("P-BOX-full-v1\x00"), e.Payload...), e.Signature) || json.Unmarshal(e.Payload, &m) != nil {
		return m, fail
	}
	if m.Schema != 1 || m.ID != "com.pbox.desktop" || m.Target != target() || !valid.MatchString(m.Version) || m.Size < 1 || m.Size > 536870912 || m.File != "P-BOX-Full-"+m.Version+"-"+target()+".zip" {
		return m, fail
	}
	return m, nil
}
func hash(f string) string {
	h := sha256.New()
	file, e := os.Open(f)
	if e != nil {
		return ""
	}
	defer file.Close()
	if _, e = io.Copy(h, file); e != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}
func unpack(r *zip.Reader, root string, mac bool) error {
	seen := map[string]bool{}
	links := map[string]string{}
	total := uint64(0)
	if len(r.File) > 30000 {
		return fail
	}
	for _, f := range r.File {
		name := strings.TrimSuffix(f.Name, "/")
		if mac {
			if name == "P-BOX.app" && f.FileInfo().IsDir() {
				continue
			}
			if !strings.HasPrefix(name, "P-BOX.app/") {
				return fail
			}
			name = strings.TrimPrefix(name, "P-BOX.app/")
		}
		if !filepath.IsLocal(name) || strings.ContainsAny(name, "\\:\x00") || filepath.ToSlash(filepath.Clean(name)) != name || seen[strings.ToLower(name)] || f.UncompressedSize64 > 536870912 {
			return fail
		}
		seen[strings.ToLower(name)] = true
		total += f.UncompressedSize64
		if total > 1610612736 {
			return fail
		}
		dest := filepath.Join(root, name)
		if f.FileInfo().IsDir() {
			if e := os.MkdirAll(dest, 0755); e != nil {
				return e
			}
			continue
		}
		if e := os.MkdirAll(filepath.Dir(dest), 0755); e != nil {
			return e
		}
		src, e := f.Open()
		if e != nil {
			return e
		}
		if f.Mode()&os.ModeSymlink != 0 {
			data, e := io.ReadAll(io.LimitReader(src, 4097))
			src.Close()
			if !mac || e != nil || len(data) > 4096 || !filepath.IsLocal(string(data)) {
				return fail
			}
			links[dest] = string(data)
			continue
		}
		if !f.Mode().IsRegular() {
			src.Close()
			return fail
		}
		mode := os.FileMode(0644)
		if f.Mode().Perm()&0111 != 0 {
			mode = 0755
		}
		out, e := os.OpenFile(dest, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
		if e != nil {
			src.Close()
			return e
		}
		n, e := io.Copy(out, io.LimitReader(src, int64(f.UncompressedSize64)+1))
		src.Close()
		ce := out.Close()
		if e != nil || ce != nil || n != int64(f.UncompressedSize64) {
			return fail
		}
	}
	for dest, v := range links {
		if e := os.Symlink(v, dest); e != nil {
			return e
		}
	}
	return nil
}
func stable(p string) bool {
	v, e := filepath.EvalSymlinks(p)
	return e == nil && strings.EqualFold(v, p)
}
func installPath() string {
	if runtime.GOOS == "windows" {
		p, _ := os.UserCacheDir()
		return filepath.Join(p, "Programs", "P-BOX")
	}
	return "/Applications/P-BOX.app"
}
func executable(p string) string {
	if runtime.GOOS == "windows" {
		return filepath.Join(p, "P-BOX.exe")
	}
	return filepath.Join(p, "Contents", "MacOS", "P-BOX")
}
func stage(dir, live string) (string, error) {
	b, e := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if e != nil {
		return "", e
	}
	m, e := verify(b)
	if e != nil {
		return "", e
	}
	z := filepath.Join(dir, "package.zip")
	file, e := os.Open(z)
	if e != nil {
		return "", e
	}
	defer file.Close()
	st, e := file.Stat()
	if e != nil || st.Size() != int64(m.Size) {
		return "", fail
	}
	sum := sha256.New()
	if _, e = io.Copy(sum, file); e != nil || hex.EncodeToString(sum.Sum(nil)) != m.SHA256 {
		return "", fail
	}
	r, e := zip.NewReader(file, st.Size())
	if e != nil {
		return "", e
	}
	mac := runtime.GOOS == "darwin"
	d, e := os.MkdirTemp(filepath.Dir(live), ".P-BOX-update-*.noindex")
	if e != nil {
		return "", e
	}
	keep := false
	defer func() {
		if !keep {
			os.RemoveAll(d)
		}
	}()
	tmp := filepath.Join(d, filepath.Base(live))
	if e = os.Mkdir(tmp, 0755); e != nil {
		return "", e
	}
	if e = unpack(r, tmp, mac); e != nil {
		return "", e
	}
	asar := "resources/app.asar"
	if mac {
		asar = "Contents/Resources/app.asar"
		for k, v := range map[string]string{"CFBundleIdentifier": m.ID, "CFBundleShortVersionString": m.Version, "CFBundleExecutable": "P-BOX"} {
			o, err := exec.Command("/usr/bin/plutil", "-extract", k, "raw", filepath.Join(tmp, "Contents/Info.plist")).Output()
			if err != nil || strings.TrimSpace(string(o)) != v {
				return "", fail
			}
		}
		if e = exec.Command("/usr/bin/codesign", "--verify", "--deep", "--strict", tmp).Run(); e != nil {
			return "", e
		}
	} else {
		// Preserve the per-user NSIS uninstaller. No code from the existing
		// installation is invoked by the updater.
		const un = "Uninstall P-BOX.exe"
		if b, err := os.ReadFile(filepath.Join(live, un)); err == nil {
			if err = os.WriteFile(filepath.Join(tmp, un), b, 0600); err != nil {
				return "", err
			}
		}
	}
	if len(m.Asar) != 64 || hash(filepath.Join(tmp, asar)) != m.Asar || !stable(executable(tmp)) {
		return "", fail
	}
	keep = true
	return tmp, nil
}
func move(from, to string) error {
	for i := 0; i < 50; i++ {
		if e := os.Rename(from, to); e == nil {
			return nil
		}
		time.Sleep(150 * time.Millisecond)
	}
	return fail
}
func activate(live, tmp string, start func(string) error) error {
	old := filepath.Join(filepath.Dir(tmp), "previous")
	if err := move(live, old); err != nil {
		_ = start(live)
		return err
	}
	if err := move(tmp, live); err != nil {
		if move(old, live) == nil {
			_ = start(live)
		}
		return err
	}
	if err := start(live); err != nil {
		if move(live, tmp) == nil && move(old, live) == nil {
			_ = start(live)
		}
		return err
	}
	return nil
}
func main() {
	if len(os.Args) != 2 || !regexp.MustCompile("^[a-f0-9-]{36}$").MatchString(os.Args[1]) {
		os.Exit(2)
	}
	nonce := os.Args[1]
	home, err := os.UserConfigDir()
	if err != nil {
		os.Exit(2)
	}
	dir := filepath.Join(home, "PBox", "updates-v1", "full-"+nonce)
	live := installPath()
	if !stable(live) || !stable(executable(live)) || !stable(dir) {
		os.Exit(2)
	}
	tmp, err := stage(dir, live)
	if err != nil {
		os.Exit(3)
	}
	fmt.Println("READY")
	in := bufio.NewReader(os.Stdin)
	line, err := in.ReadBytes('\n')
	if err != nil || !bytes.Equal(line, []byte("COMMIT\n")) {
		os.RemoveAll(filepath.Dir(tmp))
		return
	}
	if _, err = in.ReadByte(); err != io.EOF {
		return
	}
	time.Sleep(800 * time.Millisecond)
	launches := 0
	err = activate(live, tmp, func(p string) error {
		launches++
		cmd := exec.Command(executable(p), "--pb-resume="+nonce)
		cmd.Dir = filepath.Dir(p)
		if err := cmd.Start(); err != nil {
			return err
		}
		if launches > 1 {
			return nil
		}
		done := make(chan error, 1)
		go func() { done <- cmd.Wait() }()
		for i := 0; i < 600; i++ {
			if _, err := os.Stat(filepath.Join(dir, "ready")); err == nil {
				return nil
			}
			select {
			case <-done:
				return fail
			case <-time.After(100 * time.Millisecond):
			}
		}
		_ = cmd.Process.Kill()
		<-done
		return fail
	})
	if err != nil {
		os.Exit(4)
	}
	os.RemoveAll(dir)
}
