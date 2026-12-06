// This file checks which relationships get an order in a generated dynamic view.
package mdl_test

import (
	"encoding/json"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	. "goa.design/model/dsl"
	"goa.design/model/mdl"
)

// TestDynamicViewKeepsEqualOrderUses checks that marshaling an imported
// dynamic view preserves the sequence of uses that share a relationship and
// an order. The viewer uses that sequence to address each occurrence.
func TestDynamicViewKeepsEqualOrderUses(t *testing.T) {
	view := &mdl.DynamicView{ViewProps: &mdl.ViewProps{Key: "flow"}}
	var expected []string
	for index := range 30 {
		id := strconv.Itoa(index % 3)
		label := "Call " + strconv.Itoa(index)
		view.RelationshipViews = append(view.RelationshipViews, &mdl.RelationshipView{
			ID: id, Order: "2", Description: label,
		})
		if id == "1" {
			expected = append(expected, label)
		}
	}
	data, err := json.Marshal(view)
	require.NoError(t, err)
	var saved mdl.DynamicView
	require.NoError(t, json.Unmarshal(data, &saved))

	var actual []string
	for _, link := range saved.RelationshipViews {
		if link.ID == "1" {
			actual = append(actual, link.Description)
		}
	}
	assert.Equal(t, expected, actual)
}

// TestDynamicViewKeepsExplicitResponse checks that a response imported with a
// dynamic view reaches the sequence renderer when the model is exported.
func TestDynamicViewKeepsExplicitResponse(t *testing.T) {
	var view mdl.DynamicView
	require.NoError(t, json.Unmarshal([]byte(`{
		"key": "flow",
		"relationships": [
			{"id": "lookup", "order": "1"},
			{"id": "lookup", "order": "2", "response": true}
		]
	}`), &view))
	data, err := json.Marshal(&view)
	require.NoError(t, err)
	var exported struct {
		Relationships []map[string]any
	}
	require.NoError(t, json.Unmarshal(data, &exported))
	require.Len(t, exported.Relationships, 2)
	assert.NotContains(t, exported.Relationships[0], "response")
	assert.Equal(t, true, exported.Relationships[1]["response"])
}

// TestDynamicViewOrdersLinks checks that the serialized view numbers links
// in their declared order and leaves relationships added for context unnumbered.
func TestDynamicViewOrdersLinks(t *testing.T) {
	design := run(t, func() {
		store := SoftwareSystem("Store")
		processor := SoftwareSystem("Processor", func() {
			Uses(store, "Stores orders", func() { Key("store-order") })
		})
		gateway := SoftwareSystem("Gateway", func() {
			Uses(processor, "Sends orders")
			Uses(store, "Checks order history", func() { Key("history") })
		})
		Views(func() {
			DynamicView(Global, "SubmitOrder", func() {
				Link(gateway, processor, "Sends orders", func() {
					Description("Submits the new order")
				})
				Link(processor, store, "Stores orders")
			})
		})
	})

	data, err := json.Marshal(design)
	require.NoError(t, err)
	var generated mdl.Design
	require.NoError(t, json.Unmarshal(data, &generated))
	require.Len(t, generated.Views.DynamicViews, 1)

	descriptions := make(map[string]string)
	for _, system := range generated.Model.Systems {
		for _, relationship := range system.Relationships {
			descriptions[relationship.ID] = relationship.Description
		}
	}

	orders := make(map[string]string)
	for _, relationship := range generated.Views.DynamicViews[0].RelationshipViews {
		description := descriptions[relationship.ID]
		orders[description] = relationship.Order
		if description == "Sends orders" {
			assert.Equal(t, "Submits the new order", relationship.Description)
		}
	}
	assert.Equal(t, map[string]string{"Sends orders": "1", "Stores orders": "2", "Checks order history": ""}, orders)
}

// TestLinkWithOnlyOptions checks that a link can select a relationship and
// set its label through the options function without a positional description.
func TestLinkWithOnlyOptions(t *testing.T) {
	design := run(t, func() {
		store := SoftwareSystem("Store")
		gateway := SoftwareSystem("Gateway", func() {
			Uses(store, "Looks up orders", func() { Key("lookup") })
		})
		Views(func() {
			DynamicView(Global, "LookupOrder", func() {
				Link(gateway, store, func() {
					Key("lookup")
					Description("Finds the customer's order")
				})
			})
		})
	})

	require.Len(t, design.Views.DynamicViews, 1)
	links := design.Views.DynamicViews[0].RelationshipViews
	require.Len(t, links, 1)
	assert.Equal(t, design.Model.Systems[1].Relationships[0].ID, links[0].ID)
	assert.Equal(t, "Finds the customer's order", links[0].Description)
}
