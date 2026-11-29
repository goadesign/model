package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// TestViewerBundleWritesViewerAndManifest checks that the command writes a
// self-contained viewer: one module that needs only React, its declarations,
// the license of the layout engine, and a manifest that names the model
// version and the digest of the module that was written.
func TestViewerBundleWritesViewerAndManifest(t *testing.T) {
	out := filepath.Join(t.TempDir(), "vendor", "model-viewer")
	require.NoError(t, runViewerBundle(out))

	module, err := os.ReadFile(filepath.Join(out, "model-viewer.js"))
	require.NoError(t, err)
	// The notice names the license of the layout engine; a page that
	// bundles the module again keeps comments that start this way.
	assert.True(t, strings.HasPrefix(string(module), "/*!"), "license notice")
	assert.Contains(t, string(module[:400]), "Eclipse Public License 2.0")
	assert.Contains(t, string(module), `from"react"`)
	assert.Contains(t, string(module), "as ModelViewer}")
	// The viewer is shown by pages that load no font and run no generated code.
	assert.NotContains(t, string(module), "@font-face")
	assert.NotContains(t, string(module), "eval(")

	declarations, err := os.ReadFile(filepath.Join(out, "model-viewer.d.ts"))
	require.NoError(t, err)
	assert.Contains(t, string(declarations), "export interface ModelViewerProps")
	assert.Contains(t, string(declarations), "export declare const ModelViewer")

	license, err := os.ReadFile(filepath.Join(out, "LICENSE.elk.txt"))
	require.NoError(t, err)
	assert.Contains(t, string(license), "Eclipse Public License - v 2.0")

	raw, err := os.ReadFile(filepath.Join(out, "manifest.json"))
	require.NoError(t, err)
	assert.Contains(t, string(raw), `"modelVersion"`)
	var manifest viewerManifest
	require.NoError(t, json.Unmarshal(raw, &manifest))
	sum := sha256.Sum256(module)
	assert.Equal(t, hex.EncodeToString(sum[:]), manifest.SHA256)
	assert.Equal(t, moduleVersion(), manifest.ModelVersion)
	assert.NotEmpty(t, manifest.ModelVersion)
}

// TestViewerBundleRequiresOutputDirectory checks that the command refuses to
// guess where to write.
func TestViewerBundleRequiresOutputDirectory(t *testing.T) {
	assert.ErrorContains(t, runViewerBundle(""), "missing output directory")
}
