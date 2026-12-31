// This file implements "mdl viewer-bundle". The command writes the
// embeddable model viewer, a React component that shows one view of a model
// inside another page, to a directory of the caller's choice. The viewer is
// built from webapp/src/viewer and carried inside the mdl binary, so a
// project that runs the mdl of the goa.design/model version it depends on
// gets the viewer that reads the JSON this version produces.
package main

import (
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime/debug"

	model "goa.design/model/pkg"
)

type (
	// viewerManifest describes a written viewer so that the project using
	// it can check the copy it keeps against the model version it uses.
	viewerManifest struct {
		// ModelVersion is the version of the goa.design/model module the
		// viewer was built from.
		ModelVersion string `json:"modelVersion"`
		// SHA256 is the hex encoded SHA-256 digest of model-viewer.js.
		SHA256 string `json:"sha256"`
		// FontSHA256 is the hex encoded SHA-256 digest of model-viewer-font.js.
		FontSHA256 string `json:"fontSha256"`
	}
)

const (
	// viewerModule is the ES module that exports the ModelViewer component.
	viewerModule = "model-viewer.js"
	// viewerFontModule is the ES module that carries the optional diagram font.
	viewerFontModule = "model-viewer-font.js"
	// viewerManifestFile is the name of the manifest written with the viewer.
	viewerManifestFile = "manifest.json"
	// viewerDir is the directory of the built viewer inside viewerFS.
	viewerDir = "webapp/dist-viewer"
	// modulePath is the path of the Go module this command belongs to.
	modulePath = "goa.design/model"
)

// viewerFS holds the built viewer: the module, the optional font module,
// their type declarations and the license of the layout engine.
//
//go:embed webapp/dist-viewer/*
var viewerFS embed.FS

// runViewerBundle writes the viewer files and their manifest to outDir,
// creating the directory if needed and replacing files of the same name.
func runViewerBundle(outDir string) error {
	if outDir == "" {
		return fmt.Errorf(`missing output directory, use "-out DIR"`)
	}
	entries, err := viewerFS.ReadDir(viewerDir)
	if err != nil {
		return fmt.Errorf("read embedded viewer: %w", err)
	}
	if err := os.MkdirAll(outDir, 0o755); err != nil {
		return fmt.Errorf("create %s: %w", outDir, err)
	}
	digests := make(map[string]string, len(entries))
	for _, entry := range entries {
		content, err := viewerFS.ReadFile(viewerDir + "/" + entry.Name())
		if err != nil {
			return fmt.Errorf("read embedded %s: %w", entry.Name(), err)
		}
		sum := sha256.Sum256(content)
		digests[entry.Name()] = hex.EncodeToString(sum[:])
		if err := os.WriteFile(filepath.Join(outDir, entry.Name()), content, 0o644); err != nil {
			return fmt.Errorf("write %s: %w", entry.Name(), err)
		}
	}
	for _, module := range []string{viewerModule, viewerFontModule} {
		if digests[module] == "" {
			return fmt.Errorf("embedded viewer has no %s", module)
		}
	}
	manifest, err := json.MarshalIndent(viewerManifest{
		ModelVersion: moduleVersion(),
		SHA256:       digests[viewerModule],
		FontSHA256:   digests[viewerFontModule],
	}, "", "  ")
	if err != nil {
		return fmt.Errorf("encode manifest: %w", err)
	}
	if err := os.WriteFile(filepath.Join(outDir, viewerManifestFile), append(manifest, '\n'), 0o644); err != nil {
		return fmt.Errorf("write %s: %w", viewerManifestFile, err)
	}
	fmt.Println("Wrote model viewer to", outDir)
	return nil
}

// moduleVersion returns the version of the goa.design/model module this
// binary was built from: the version recorded by the Go toolchain when the
// command was built as a dependency of another module (as "go run
// goa.design/model/cmd/mdl" does), and the version declared in the source
// otherwise.
func moduleVersion() string {
	info, ok := debug.ReadBuildInfo()
	if ok && info.Main.Path == modulePath && info.Main.Version != "" && info.Main.Version != "(devel)" {
		return info.Main.Version
	}
	return model.Version()
}
