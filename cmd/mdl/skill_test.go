// These tests protect skill installation as a non-destructive repository
// operation: creation and upgrades are explicit, while local edits survive by
// default.
package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"goa.design/model/skills"
)

func TestDetectAgentSkillLocations(t *testing.T) {
	tests := []struct {
		name        string
		projectDirs []string
		executables []string
		wantDirs    []string
		wantFound   bool
	}{
		{
			name:        "detects Cursor executable",
			executables: []string{"cursor-agent"},
			wantDirs:    []string{agentsSkillsDir},
			wantFound:   true,
		},
		{
			name:        "detects Codex project directory",
			projectDirs: []string{".agents"},
			wantDirs:    []string{agentsSkillsDir},
			wantFound:   true,
		},
		{
			name:        "detects Claude Code executable",
			executables: []string{"claude"},
			wantDirs:    []string{claudeSkillsDir},
			wantFound:   true,
		},
		{
			name:        "shares one copy between Cursor and Codex",
			projectDirs: []string{".cursor"},
			executables: []string{"codex", "claude"},
			wantDirs: []string{
				agentsSkillsDir,
				claudeSkillsDir,
			},
			wantFound: true,
		},
		{
			name:     "uses portable fallback",
			wantDirs: []string{agentsSkillsDir},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			root := t.TempDir()
			for _, dir := range tt.projectDirs {
				require.NoError(t, os.MkdirAll(filepath.Join(root, dir), 0o755))
			}

			locations, found, err := detectAgentSkillLocations(root, executableLookupFor(tt.executables))

			require.NoError(t, err)
			assert.Equal(t, tt.wantFound, found)
			assert.Equal(t, tt.wantDirs, skillLocationDirs(locations))
		})
	}
}

// TestInstallSkills exercises selection, stock migration, and the default
// protection for local edits across both supported skill directories.
func TestInstallSkills(t *testing.T) {
	t.Run("installs both exported guides and is idempotent", func(t *testing.T) {
		root := t.TempDir()
		for _, changed := range []bool{true, false} {
			results, removed, err := installSkills(root, agentSkillLocations, "", false)
			require.NoError(t, err)
			assert.Empty(t, removed)
			require.Len(t, results, 4)
			for index, location := range agentSkillLocations {
				writing := results[index*2]
				arranging := results[index*2+1]
				assert.Equal(t, changed, writing.changed)
				assert.Equal(t, changed, arranging.changed)
				assert.Equal(t, skillFile(root, location.skillsDir, writingSkillName), writing.path)
				assert.Equal(t, skillFile(root, location.skillsDir, arrangingSkillName), arranging.path)
				assert.Equal(t, skills.WritingModelDiagrams(), readSkillFile(t, writing.path))
				assert.Equal(t, skills.ArrangingModelDiagrams(), readSkillFile(t, arranging.path))
			}
		}
	})

	for _, tc := range []struct{ name, other, content string }{
		{writingSkillName, arrangingSkillName, skills.WritingModelDiagrams()},
		{arrangingSkillName, writingSkillName, skills.ArrangingModelDiagrams()},
	} {
		t.Run(tc.name, func(t *testing.T) {
			root := t.TempDir()
			results, _, err := installSkills(root, agentSkillLocations, tc.name, false)
			require.NoError(t, err)
			require.Len(t, results, 2)
			for index, location := range agentSkillLocations {
				assert.Equal(t, skillFile(root, location.skillsDir, tc.name), results[index].path)
				assert.Equal(t, tc.content, readSkillFile(t, results[index].path))
				assert.NoFileExists(t, skillFile(root, location.skillsDir, tc.other))
			}
		})
	}

	t.Run("unknown skill touches nothing", func(t *testing.T) {
		root := t.TempDir()
		_, _, err := installSkills(root, agentSkillLocations, "missing-skill", false)
		assert.ErrorContains(t, err, `unknown diagram skill "missing-skill"`)
		entries, err := os.ReadDir(root)
		require.NoError(t, err)
		assert.Empty(t, entries)
	})

	t.Run("stock combined copies are retired in every location", func(t *testing.T) {
		stock, err := os.ReadFile("testdata/stock-combined-skill.md")
		require.NoError(t, err)
		root := t.TempDir()
		var obsolete []string
		for _, dir := range []string{agentsSkillsDir, legacyCursorSkillsDir, claudeSkillsDir} {
			path := skillFile(root, dir, legacyDiagramSkillName)
			writeSkillFile(t, path, string(stock))
			obsolete = append(obsolete, path)
		}
		nearby := filepath.Join(filepath.Dir(obsolete[0]), "personal-notes.md")
		writeSkillFile(t, nearby, "Personal notes")
		results, removed, err := installSkills(root, agentSkillLocations, writingSkillName, false)
		require.NoError(t, err)
		assert.Equal(t, obsolete, removed)
		require.Len(t, results, 2)
		for _, path := range obsolete {
			assert.NoFileExists(t, path)
		}
		assert.Equal(t, "Personal notes", readSkillFile(t, nearby))
		for _, path := range obsolete[1:] {
			assert.NoDirExists(t, filepath.Dir(path))
		}
		assert.NoFileExists(t, skillFile(root, agentsSkillsDir, arrangingSkillName))
	})

	for _, name := range []string{writingSkillName, legacyDiagramSkillName} {
		t.Run("local edits to "+name, func(t *testing.T) {
			root := t.TempDir()
			modified := skillFile(root, claudeSkillsDir, name)
			writeSkillFile(t, modified, "Local edits")
			_, _, err := installSkills(root, agentSkillLocations, "", false)
			assert.ErrorContains(t, err, modified)
			assert.Equal(t, "Local edits", readSkillFile(t, modified))
			assert.NoFileExists(t, skillFile(root, agentsSkillsDir, writingSkillName))

			_, _, err = installSkills(root, agentSkillLocations, "", true)
			require.NoError(t, err)
			assert.Equal(t, skills.WritingModelDiagrams(), readSkillFile(t,
				skillFile(root, claudeSkillsDir, writingSkillName)))
			assert.NoFileExists(t, skillFile(root, claudeSkillsDir, legacyDiagramSkillName))
		})
	}
}

// skillFile gives the on-disk location used for each test fixture.
func skillFile(root, dir, name string) string {
	return filepath.Join(root, filepath.FromSlash(dir), name, "SKILL.md")
}

// readSkillFile returns the installed contents for byte comparisons.
func readSkillFile(t *testing.T, path string) string {
	t.Helper()
	content, err := os.ReadFile(path)
	require.NoError(t, err)
	return string(content)
}

// writeSkillFile creates one installed skill or fixture inside the test root.
func writeSkillFile(t *testing.T, path, content string) {
	t.Helper()
	require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o755))
	require.NoError(t, os.WriteFile(path, []byte(content), 0o644))
}

// executableLookupFor builds a deterministic PATH lookup for discovery tests.
func executableLookupFor(executables []string) executableLookup {
	available := make(map[string]struct{}, len(executables))
	for _, executable := range executables {
		available[executable] = struct{}{}
	}
	return func(file string) (string, error) {
		if _, ok := available[file]; ok {
			return filepath.Join("/bin", file), nil
		}
		return "", exec.ErrNotFound
	}
}

// skillLocationDirs returns relative skills directories for concise discovery assertions.
func skillLocationDirs(locations []agentSkillLocation) []string {
	paths := make([]string, 0, len(locations))
	for _, location := range locations {
		paths = append(paths, location.skillsDir)
	}
	return paths
}
