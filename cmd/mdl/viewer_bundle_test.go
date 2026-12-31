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
	// d09GMg starts every WOFF2 file written in base64.
	assert.NotContains(t, string(module), "d09GMg")
	assert.NotContains(t, string(module), "eval(")

	font, err := os.ReadFile(filepath.Join(out, "model-viewer-font.js"))
	require.NoError(t, err)
	assert.Equal(t, 3, strings.Count(string(font), "base64,d09GMg"), "one file for each weight")
	assert.Contains(t, string(font), "SIL OPEN FONT LICENSE Version 1.1")
	// The font turns on in the viewer the page already loads.
	assert.Contains(t, string(font), `from"./model-viewer.js"`)
	fontDeclarations, err := os.ReadFile(filepath.Join(out, "model-viewer-font.d.ts"))
	require.NoError(t, err)
	assert.Contains(t, string(fontDeclarations), "export declare function enableBundledFont(): void")

	declarations, err := os.ReadFile(filepath.Join(out, "model-viewer.d.ts"))
	require.NoError(t, err)
	assert.NotContains(t, string(declarations), "registerBundledFont")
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
	fontSum := sha256.Sum256(font)
	assert.Equal(t, hex.EncodeToString(fontSum[:]), manifest.FontSHA256)
	assert.Equal(t, moduleVersion(), manifest.ModelVersion)
	assert.NotEmpty(t, manifest.ModelVersion)
}

// TestViewerBundleRequiresOutputDirectory checks that the command refuses to
// guess where to write.
func TestViewerBundleRequiresOutputDirectory(t *testing.T) {
	assert.ErrorContains(t, runViewerBundle(""), "missing output directory")
}
