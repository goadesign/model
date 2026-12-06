// This file checks which relationships get an order in a generated dynamic view.
package mdl_test

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	. "goa.design/model/dsl"
	"goa.design/model/mdl"
)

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
