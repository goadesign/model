// Package skills provides the Model guides shipped with this module version.
// Tools can present them without installing the mdl command or reading files.
package skills

import _ "embed"

//go:embed writing-model-diagrams/SKILL.md
var writingModelDiagrams string

//go:embed arranging-model-diagrams/SKILL.md
var arrangingModelDiagrams string

// WritingModelDiagrams returns the complete skill for authoring the Model DSL
// and reviewing the diagrams it generates.
func WritingModelDiagrams() string {
	return writingModelDiagrams
}

// ArrangingModelDiagrams returns the complete skill for manually arranging and
// saving a diagram in the Model visual editor.
func ArrangingModelDiagrams() string {
	return arrangingModelDiagrams
}
