// The skill installer publishes MDL's canonical diagram-editing instructions
// to the project locations discovered by supported coding agents. It preserves
// locally edited skill files unless the caller explicitly authorizes replacement.
package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"

	"goa.design/model/skills"
)

type (
	agentSkillLocation struct {
		name        string
		projectDirs []string
		skillsDir   string
		executables []string
	}

	// diagramSkill holds the name and exact contents shipped by mdl.
	diagramSkill struct {
		name    string
		content string
	}

	skillInstallResult struct {
		agent   string
		path    string
		changed bool
	}

	skillTargetState struct {
		agent   string
		path    string
		content string
		changed bool
	}

	executableLookup func(string) (string, error)
)

const (
	legacyDiagramSkillName = "editing-model-diagrams"
	writingSkillName       = "writing-model-diagrams"
	arrangingSkillName     = "arranging-model-diagrams"
	agentsSkillsDir        = ".agents/skills"
	claudeSkillsDir        = ".claude/skills"
	legacyCursorSkillsDir  = ".cursor/skills"
)

var agentSkillLocations = []agentSkillLocation{
	{
		name:        "Cursor and Codex",
		projectDirs: []string{".cursor", ".agents"},
		skillsDir:   agentsSkillsDir,
		executables: []string{"cursor", "cursor-agent", "codex"},
	},
	{
		name:        "Claude Code",
		projectDirs: []string{".claude"},
		skillsDir:   claudeSkillsDir,
		executables: []string{"claude"},
	},
}

// runSkillInstall discovers the coding agents available to the current project
// and installs the selected skills in every location those agents read.
func runSkillInstall(name string, force bool) error {
	root, err := os.Getwd()
	if err != nil {
		return fmt.Errorf("determine current repository: %w", err)
	}

	locations, detected, err := detectAgentSkillLocations(root, exec.LookPath)
	if err != nil {
		return err
	}
	results, removedLegacy, err := installSkills(root, locations, name, force)
	if err != nil {
		return err
	}
	if !detected {
		fmt.Println("No supported coding agent detected; using the portable Agent Skills fallback.")
	}
	for _, result := range results {
		if result.changed {
			fmt.Printf("Installed MDL diagram skill for %s at %s\n", result.agent, result.path)
		} else {
			fmt.Printf("MDL diagram skill for %s is already current at %s\n", result.agent, result.path)
		}
	}
	for _, path := range removedLegacy {
		fmt.Printf("Removed the previous combined diagram skill at %s\n", path)
	}
	return nil
}

// detectAgentSkillLocations returns every supported project location whose
// agent executable or project configuration directory is present. It retains
// the shared Agent Skills location as a fallback when no agent can be detected.
func detectAgentSkillLocations(root string, lookPath executableLookup) ([]agentSkillLocation, bool, error) {
	var locations []agentSkillLocation
	for _, location := range agentSkillLocations {
		detected, err := agentSkillLocationDetected(root, location, lookPath)
		if err != nil {
			return nil, false, err
		}
		if detected {
			locations = append(locations, location)
		}
	}
	if len(locations) > 0 {
		return locations, true, nil
	}
	return agentSkillLocations[:1], false, nil
}

// agentSkillLocationDetected reports whether the repository is configured for
// an agent or one of the agent's command-line executables is available.
func agentSkillLocationDetected(root string, location agentSkillLocation, lookPath executableLookup) (bool, error) {
	for _, dir := range location.projectDirs {
		projectDir := filepath.Join(root, dir)
		info, err := os.Stat(projectDir)
		if err == nil && info.IsDir() {
			return true, nil
		}
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return false, fmt.Errorf("inspect %s project configuration: %w", location.name, err)
		}
	}

	for _, executable := range location.executables {
		if _, err := lookPath(executable); err == nil {
			return true, nil
		}
	}
	return false, nil
}

// installSkills checks all selected destinations and the obsolete copies
// before writing. It retires the old combined skill after the new files exist.
func installSkills(
	root string, locations []agentSkillLocation, name string, force bool,
) ([]skillInstallResult, []string, error) {
	skills, err := selectedDiagramSkills(name)
	if err != nil {
		return nil, nil, err
	}
	states := make([]skillTargetState, 0, len(locations)*len(skills))
	var obsolete []string
	for _, location := range locations {
		dir := filepath.Join(root, filepath.FromSlash(location.skillsDir))
		for _, skill := range skills {
			target := filepath.Join(dir, skill.name, "SKILL.md")
			existing, err := os.ReadFile(target)
			if err != nil && !errors.Is(err, os.ErrNotExist) {
				return nil, nil, fmt.Errorf("read diagram skill %s: %w", target, err)
			}
			changed := string(existing) != skill.content
			if err == nil && changed && !force {
				return nil, nil, fmt.Errorf("%s contains local changes; rerun with -force to replace it", target)
			}
			states = append(states, skillTargetState{
				agent: location.name, path: target, content: skill.content, changed: changed,
			})
		}
		oldDirs := []string{dir}
		if location.skillsDir == agentsSkillsDir {
			oldDirs = append(oldDirs, filepath.Join(root, filepath.FromSlash(legacyCursorSkillsDir)))
		}
		for _, oldDir := range oldDirs {
			target := filepath.Join(oldDir, legacyDiagramSkillName, "SKILL.md")
			content, err := os.ReadFile(target)
			switch {
			case errors.Is(err, os.ErrNotExist):
				continue
			case err != nil:
				return nil, nil, fmt.Errorf("read previous diagram skill %s: %w", target, err)
			case !force && !isStockCombinedSkill(content):
				return nil, nil, fmt.Errorf("%s contains local changes; rerun with -force to migrate it", target)
			}
			obsolete = append(obsolete, target)
		}
	}

	results := make([]skillInstallResult, 0, len(states))
	for _, state := range states {
		if state.changed {
			if err := os.MkdirAll(filepath.Dir(state.path), 0o755); err != nil {
				return nil, nil, fmt.Errorf("create diagram skill directory %s: %w", state.path, err)
			}
			if err := os.WriteFile(state.path, []byte(state.content), 0o644); err != nil {
				return nil, nil, fmt.Errorf("write diagram skill %s: %w", state.path, err)
			}
		}
		results = append(results, skillInstallResult{agent: state.agent, path: state.path, changed: state.changed})
	}
	for _, path := range obsolete {
		if err := removeCombinedSkill(path); err != nil {
			return nil, nil, err
		}
	}
	return results, obsolete, nil
}

// removeCombinedSkill retires the old file and its directory when empty.
func removeCombinedSkill(path string) error {
	if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("remove previous diagram skill %s: %w", path, err)
	}
	dir := filepath.Dir(path)
	entries, err := os.ReadDir(dir)
	switch {
	case errors.Is(err, os.ErrNotExist):
		return nil
	case err != nil:
		return fmt.Errorf("inspect previous diagram skill directory %s: %w", dir, err)
	case len(entries) > 0:
		return nil
	}
	if err := os.Remove(dir); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("remove empty diagram skill directory %s: %w", dir, err)
	}
	return nil
}

// selectedDiagramSkills returns both shipped skills when the operator omits a name.
func selectedDiagramSkills(name string) ([]diagramSkill, error) {
	writing := diagramSkill{writingSkillName, skills.WritingModelDiagrams()}
	arranging := diagramSkill{arrangingSkillName, skills.ArrangingModelDiagrams()}
	switch name {
	case "":
		return []diagramSkill{writing, arranging}, nil
	case writingSkillName:
		return []diagramSkill{writing}, nil
	case arrangingSkillName:
		return []diagramSkill{arranging}, nil
	default:
		return nil, fmt.Errorf("unknown diagram skill %q. Choose %s or %s", name, writingSkillName, arrangingSkillName)
	}
}

// isStockCombinedSkill recognizes exact copies of the combined skill shipped
// before the split. Keep these hashes so an edited file is never mistaken for
// a distributed version.
func isStockCombinedSkill(content []byte) bool {
	switch fmt.Sprintf("%x", sha256.Sum256(content)) {
	case "e73451be5a131a766adebcf76e2e8a7469b63e3361d5cf2d0a7413b33a64abd8", // 421b6d0
		"729764148e86252048200fbe5331a14a2728379e48ed9c0e6fb301974ec6c433", // 30d31ef
		"147248dbe3d3ba736a9987da9feb967f6ad73bfc3aabf44f29f399ef39c4811a": // 24ea0e9
		return true
	default:
		return false
	}
}
