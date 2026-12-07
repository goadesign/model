package main

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// TestSVGRejectsInvalidArguments exercises the CLI argument parser before SVG
// export reads a design or starts a browser.
func TestSVGRejectsInvalidArguments(t *testing.T) {
	path := filepath.Join(t.TempDir(), "design.json")
	tests := []struct {
		name string
		args []string
		want string
	}{
		{name: "neither source", want: "provide one Go design package or one -model JSON file"},
		{
			name: "both sources",
			args: []string{"pkg/model", "-model", path},
			want: "provide one Go design package or one -model JSON file",
		},
		{
			name: "trailing package",
			args: []string{"-model", path, "pkg/model"},
			want: `unexpected svg argument "pkg/model"`,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			args := append([]string{"run", ".", "svg"}, test.args...)
			cmd := exec.CommandContext(t.Context(), "go", args...)
			output, err := cmd.CombinedOutput()
			if err == nil || !strings.Contains(string(output), test.want) {
				t.Fatalf("want %q, got %v: %s", test.want, err, output)
			}
		})
	}
}

// TestSVGInputRefusesMissingFile reports the source the CLI could not open.
func TestSVGInputRefusesMissingFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "missing.json")
	_, err := svgInput("", config{modelJSON: path})
	if err == nil || !strings.Contains(err.Error(), "read Model JSON") {
		t.Fatalf("expected a Model file read error, got %v", err)
	}
}
