package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

// Exercise the same directory exchange on a disposable runner. No fixed
// installation path, UAC operation, downloaded package or real profile.
func TestHostedWindowsHandoff(t *testing.T) {
	if runtime.GOOS != "windows" || os.Getenv("RUNNER_ENVIRONMENT") != "github-hosted" || os.Getenv("GITHUB_ACTIONS") != "true" {
		t.Skip()
	}
	d := t.TempDir()
	live := filepath.Join(d, "P-BOX 客户端")
	tmp := filepath.Join(d, "stage", "P-BOX")
	old := filepath.Join(d, "stage", "previous")
	if err := os.MkdirAll(filepath.Dir(tmp), 0700); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("node", "native/win-boot.cjs", "prepare", live, tmp)
	cmd.Dir = os.Getenv("GITHUB_WORKSPACE")
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
	// Use a working-directory lock held by a real Windows process.
	lock := exec.Command("node", "-e", "setTimeout(()=>{},1200)")
	lock.Dir = live
	if err := lock.Start(); err != nil {
		t.Fatal(err)
	}
	go lock.Wait()
	count := 0
	boot := func(p string) error {
		count++
		run := exec.Command("node", "native/win-boot.cjs", "verify", p)
		run.Dir = os.Getenv("GITHUB_WORKSPACE")
		run.Stdout = os.Stdout
		run.Stderr = os.Stderr
		return run.Run()
	}
	now := time.Now()
	if err := activate(live, tmp, boot); err != nil {
		t.Fatal("candidate did not start")
	}
	if _, err := os.Stat(filepath.Join(old, "old")); err != nil || count != 1 {
		t.Fatal("backup not preserved")
	}
	t.Log("Exchange and first real startup", time.Since(now))
	next := filepath.Join(d, "other", "failed")
	if err := os.MkdirAll(next, 0700); err != nil {
		t.Fatal(err)
	}
	if err := activate(live, next, func(p string) error {
		if _, err := os.Stat(filepath.Join(p, "new")); err != nil {
			return fail
		}
		return boot(p)
	}); err == nil || count != 2 {
		t.Fatal("expected single rollback startup")
	}
	if _, err := os.Stat(filepath.Join(live, "new")); err != nil {
		t.Fatal("failed to restore original")
	}
	t.Log("Forced failed startup restored the previous app and relaunched it")
}
