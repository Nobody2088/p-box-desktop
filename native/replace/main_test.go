package main

import (
	"archive/zip"
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func TestExchange(t *testing.T) {
	for _, bad := range []bool{false, true} {
		dir := t.TempDir()
		live := filepath.Join(dir, "P BOX 中文")
		tmp := filepath.Join(dir, ".tmp", "P-BOX")
		for k, v := range map[string]string{live: "old", tmp: "new"} {
			os.MkdirAll(k, 0700)
			os.WriteFile(filepath.Join(k, "app"), []byte(v), 0600)
		}
		calls := 0
		err := activate(live, tmp, func(p string) error {
			calls++
			if calls == 1 && bad {
				return fail
			}
			return nil
		})
		b, _ := os.ReadFile(filepath.Join(live, "app"))
		if bad && (err == nil || calls != 2 || string(b) != "old") || !bad && (err != nil || calls != 1 || string(b) != "new") {
			t.Fatal("exchange", calls, err)
		}
	}
}
func TestUnsafe(t *testing.T) {
	for _, name := range []string{"../file", "a/../../b", "/x", "x:y", "C:\\escape"} {
		var buf bytes.Buffer
		w := zip.NewWriter(&buf)
		w.Create(name)
		w.Close()
		r, err := zip.NewReader(bytes.NewReader(buf.Bytes()), int64(buf.Len()))
		if err == nil && unpack(r, t.TempDir(), false) == nil {
			t.Fatal(name)
		}
	}
	if _, err := verify([]byte("{}")); err == nil {
		t.Fatal("manifest")
	}
}
