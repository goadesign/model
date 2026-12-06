package stz

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"goa.design/model/mdl"
)

// TestApplyLayoutMatchesRelationshipUses checks that an imported workspace
// keeps bends with their dynamic step, including when another link shares
// the relationship ID. A single use keeps its bend after renumbering and
// when an older layout omits the order.
func TestApplyLayoutMatchesRelationshipUses(t *testing.T) {
	first := &mdl.RelationshipView{ID: "42", Order: "1"}
	retry := &mdl.RelationshipView{ID: "42", Order: "3"}
	parallelA := &mdl.RelationshipView{ID: "43", Order: "2"}
	parallelB := &mdl.RelationshipView{ID: "43", Order: "2"}
	only := &mdl.RelationshipView{ID: "44", Order: "4"}
	legacy := &mdl.RelationshipView{ID: "45", Order: "5"}
	view := &mdl.ViewProps{
		Key:               "flow",
		RelationshipViews: []*mdl.RelationshipView{first, retry, parallelA, parallelB, only, legacy},
	}
	workspace := &Workspace{Views: &Views{DynamicViews: []*mdl.DynamicView{{ViewProps: view}}}}
	workspace.ApplyLayout(WorkspaceLayout{"flow": {
		Relationships: []*mdl.RelationshipView{
			{ID: "42", Vertices: []*mdl.Vertex{{X: 999}}},
			{ID: "42", Order: "3", Vertices: []*mdl.Vertex{{X: 300}}},
			{ID: "42", Order: "1", Vertices: []*mdl.Vertex{{X: 100}}},
			{ID: "43", Order: "2", Vertices: []*mdl.Vertex{{X: 200}}},
			{ID: "44", Order: "2", Vertices: []*mdl.Vertex{{X: 400}}},
			{ID: "45", Vertices: []*mdl.Vertex{{X: 500}}},
		},
	}})

	assert.Equal(t, []*mdl.Vertex{{X: 100}}, first.Vertices)
	assert.Equal(t, []*mdl.Vertex{{X: 300}}, retry.Vertices)
	assert.Empty(t, parallelA.Vertices)
	assert.Empty(t, parallelB.Vertices)
	assert.Equal(t, []*mdl.Vertex{{X: 400}}, only.Vertices)
	assert.Equal(t, []*mdl.Vertex{{X: 500}}, legacy.Vertices)
}
