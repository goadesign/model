package stz_test

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"goa.design/goa/v3/eval"
	goaexpr "goa.design/goa/v3/expr"

	. "goa.design/model/dsl"
	"goa.design/model/expr"
	"goa.design/model/mdl"
	"goa.design/model/stz"
)

// TestWorkspaceHoldsOnlyStructurizrFields checks that the Structurizr
// workspace of a design leaves out what model adds to its own JSON, and
// keeps the relationship properties, which Structurizr defines.
func TestWorkspaceHoldsOnlyStructurizrFields(t *testing.T) {
	goaexpr.ResetDSL(t)
	expr.Root = &expr.Design{Model: &expr.Model{}, Views: &expr.Views{}}
	expr.Registry = make(map[string]any)
	require.NoError(t, eval.Register(expr.Root))
	orders := &goaexpr.ServiceExpr{Name: "orders"}
	orders.Methods = []*goaexpr.MethodExpr{{Name: "create_order", Service: orders}}
	goaexpr.Root.Services = append(goaexpr.Root.Services, orders)
	require.True(t, eval.Execute(func() {
		Design("test", func() {
			AddImpliedRelationships()
			SoftwareSystem("Shop", func() {
				Key("shop")
				PreviousNames("Store")
				Container(orders, func() {
					Key("orders")
					Component("Pricing", func() { Key("pricing") })
				})
			})
			Person("Customer", func() {
				Key("customer")
				Uses("Shop/orders", "Places orders", func() {
					Key("place")
					Prop("owner", "sales")
					Transport("grpc")
					Calls("create_order")
					Publishes("order_events", "order.placed")
					Subscribes("refund_events")
					Dispatches("refund_jobs")
					Processes("report_jobs")
				})
			})
			DeploymentEnvironment("Live", func() {
				DeploymentNode("Cloud", func() {
					Key("cloud")
					InfrastructureNode("Balancer", func() { Key("balancer") })
					ContainerInstance("Shop/orders")
				})
			})
		})
	}, nil), eval.Context.Error())

	workspace, err := stz.RunDSL()
	require.NoError(t, err)
	written, err := json.Marshal(workspace)
	require.NoError(t, err)
	own, err := json.Marshal(mdl.ModelizeDesign(expr.Root))
	require.NoError(t, err)
	for _, field := range []string{
		"key", "legacyIds", "serviceName", "transport", "calls",
		"publishes", "subscribes", "dispatches", "processes", "impliedBy",
	} {
		assert.Contains(t, string(own), `"`+field+`":`, "the design sets %s", field)
		assert.NotContains(t, string(written), `"`+field+`":`, field)
	}
	assert.Contains(t, string(written), `"properties":{"owner":"sales"}`)
}

// TestWorkspaceLayoutPreservesSpacing verifies that Model's native spacing
// metadata does not change the layout values sent to Structurizr.
func TestWorkspaceLayoutPreservesSpacing(t *testing.T) {
	rank, node, edge := 300, 600, 200
	layout := &expr.AutoLayout{RankSep: &rank, NodeSep: &node, EdgeSep: &edge}
	design := &expr.Design{
		Model: &expr.Model{},
		Views: &expr.Views{ContextViews: []*expr.ContextView{{
			ViewProps: &expr.ViewProps{
				Key:        "context",
				AutoLayout: layout,
			},
		}}},
	}

	workspace, err := json.Marshal(stz.WorkspaceFromDesign(design))
	require.NoError(t, err)
	assert.Contains(t, string(workspace), `"automaticLayout":{"rankSeparation":300,"nodeSeparation":600,"edgeSeparation":200}`)

	layout.ExplicitRankSep = true
	native, err := json.Marshal(mdl.ModelizeDesign(design))
	require.NoError(t, err)
	assert.Contains(t, string(native), `"layoutSpacingOverrides":{"context":{"rank":true}}`)

	workspaceWithExplicitRank, err := json.Marshal(stz.WorkspaceFromDesign(design))
	require.NoError(t, err)
	assert.NotContains(t, string(workspaceWithExplicitRank), `"layoutSpacingOverrides"`)
	assert.Equal(t, workspace, workspaceWithExplicitRank)
}
