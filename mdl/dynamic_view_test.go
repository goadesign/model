// This file checks which relationships get an order in a generated dynamic view.
package mdl_test

import (
	"encoding/json"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	. "goa.design/model/dsl"
	"goa.design/model/expr"
	"goa.design/model/mdl"
	"goa.design/model/stz"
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

// TestDynamicViewNotesAndLinkOrder uses the authoring API and compares the
// ordered steps written by Model with the relationships Structurizr receives.
func TestDynamicViewNotesAndLinkOrder(t *testing.T) {
	generated := run(t, func() {
		store := SoftwareSystem("Store")
		worker := SoftwareSystem("Worker", func() { Uses(store, "Records work") })
		auditor := SoftwareSystem("Auditor", func() { Key("auditor") })
		Views(func() {
			DynamicView(Global, "RunWork", func() {
				Link(worker, store, "Records work")
				Note(auditor, "Verifies the record")
				Link(worker, store, "Records work", func() { Order(2) })
				Link(worker, store, "Records work", func() { Order(5) })
				Link(worker, store, "Records work", func() { Order(4) })
				Note("Auditor", "Records the decision")
				Link(worker, store, "Records work")
			})
			DynamicView(Global, "LocalWork", func() {
				Note(auditor, "Opens the record")
				Note(auditor, "Checks the total")
			})
		})
	})
	data, err := json.Marshal(generated)
	require.NoError(t, err)
	var model mdl.Design
	require.NoError(t, json.Unmarshal(data, &model))
	require.Len(t, model.Views.DynamicViews, 2)
	var participant string
	for _, system := range model.Model.Systems {
		if system.Key == "auditor" {
			participant = system.ID
		}
	}
	require.NotEmpty(t, participant)

	byKey := func(views []*mdl.DynamicView) map[string]*mdl.DynamicView {
		index := make(map[string]*mdl.DynamicView, len(views))
		for _, view := range views {
			index[view.Key] = view
		}
		return index
	}
	native := byKey(model.Views.DynamicViews)
	mixed, local := native["RunWork"], native["LocalWork"]
	require.NotNil(t, mixed)
	require.NotNil(t, local)
	assert.Equal(t, []*mdl.DynamicViewNote{
		{ElementID: participant, Order: "2", Text: "Verifies the record"},
		{ElementID: participant, Order: "6", Text: "Records the decision"},
	}, mixed.Notes)
	assert.Equal(t, []*mdl.DynamicViewNote{
		{ElementID: participant, Order: "1", Text: "Opens the record"},
		{ElementID: participant, Order: "2", Text: "Checks the total"},
	}, local.Notes)
	assert.Empty(t, local.ElementViews)
	assert.Empty(t, local.RelationshipViews)
	var orders []string
	for _, link := range mixed.RelationshipViews {
		orders = append(orders, link.Order)
	}
	assert.ElementsMatch(t, []string{"1", "2", "4", "5", "7"}, orders)
	for _, element := range mixed.ElementViews {
		assert.NotEqual(t, participant, element.ID, "the note-only participant has no spatial element")
	}

	workspace, err := json.Marshal(stz.WorkspaceFromDesign(expr.Root))
	require.NoError(t, err)
	assert.NotContains(t, string(workspace), `"notes":`)
	var exported stz.Workspace
	require.NoError(t, json.Unmarshal(workspace, &exported))
	require.Len(t, exported.Views.DynamicViews, 2)
	projected := byKey(exported.Views.DynamicViews)
	require.NotNil(t, projected["RunWork"])
	require.NotNil(t, projected["LocalWork"])
	assert.Equal(t, mixed.RelationshipViews, projected["RunWork"].RelationshipViews)
	assert.Empty(t, projected["LocalWork"].RelationshipViews)
}

// TestDynamicViewExplicitNoteOrder preserves tied, earlier and nonconsecutive
// orders in Model JSON and uses the highest order for the next implicit step.
func TestDynamicViewExplicitNoteOrder(t *testing.T) {
	design := run(t, func() {
		inventory := SoftwareSystem("Inventory")
		orders := SoftwareSystem("Orders", func() { Uses(inventory, "Checks stock") })
		Views(func() {
			DynamicView(Global, "CheckStock", func() {
				Note(orders, "Read the order", func() { Order(3) })
				Note(orders, "Check the address", func() { Order(3) })
				Note(inventory, "Read the stock count", func() { Order(3) })
				Link(orders, inventory, "Checks stock", func() { Order(4) })
				Note(orders, "Review the results", func() { Order(12) })
				Note(orders, "Save the decision")
				Note(orders, "Open the order", func() { Order(1) })
			})
			DynamicView(Global, "CheckAgain", func() {
				Link(orders, inventory, "Checks stock", func() { Order(4) })
				Note(orders, "Confirm the item", func() { Order(12) })
				Note(orders, "Open the order", func() { Order(1) })
				Link(orders, inventory, "Checks stock")
			})
		})
	})
	data, err := json.Marshal(design)
	require.NoError(t, err)
	var model mdl.Design
	require.NoError(t, json.Unmarshal(data, &model))

	notes := make(map[string][]string)
	links := make(map[string][]string)
	for _, view := range model.Views.DynamicViews {
		for _, note := range view.Notes {
			notes[view.Key] = append(notes[view.Key], note.Order)
		}
		for _, link := range view.RelationshipViews {
			links[view.Key] = append(links[view.Key], link.Order)
		}
	}
	assert.Equal(t, []string{"3", "3", "3", "12", "13", "1"}, notes["CheckStock"])
	assert.Equal(t, []string{"12", "1"}, notes["CheckAgain"])
	assert.Equal(t, []string{"4"}, links["CheckStock"])
	assert.ElementsMatch(t, []string{"4", "13"}, links["CheckAgain"])
}

// TestSequenceAuthoringErrors checks that DSL evaluation rejects a bad order
// or a note whose text, participant, or enclosing view is invalid.
func TestSequenceAuthoringErrors(t *testing.T) {
	for _, test := range []struct {
		name string
		run  func(source, destination *expr.SoftwareSystem)
		want string
	}{
		{
			name: "nonpositive order",
			run: func(source, destination *expr.SoftwareSystem) {
				DynamicView(Global, "flow", func() {
					Link(source, destination, "Calls", func() { Order(0) })
				})
			},
			want: "expected a positive integer, got 0",
		},
		{
			name: "order on a spatial link",
			run: func(source, destination *expr.SoftwareSystem) {
				SystemLandscapeView("landscape", func() {
					Link(source, destination, "Calls", func() { Order(2) })
				})
			},
			want: "Order must be used on a Link or Note in a DynamicView",
		},
		{
			name: "nonpositive note order",
			run: func(source, _ *expr.SoftwareSystem) {
				DynamicView(Global, "flow", func() {
					Note(source, "Checks the order", func() { Order(-1) })
				})
			},
			want: "expected a positive integer, got -1",
		},
		{
			name: "conflicting note orders",
			run: func(source, _ *expr.SoftwareSystem) {
				DynamicView(Global, "flow", func() {
					Note(source, "Checks the order", func() {
						Order(2)
						Order(3)
					})
				})
			},
			want: "order already set to 2",
		},
		{
			name: "unrelated note option",
			run: func(source, _ *expr.SoftwareSystem) {
				DynamicView(Global, "flow", func() {
					Note(source, "Checks the order", func() { Description("Accepts the order") })
				})
			},
			want: "in dynamic view note",
		},
		{
			name: "multiple note options functions",
			run: func(source, _ *expr.SoftwareSystem) {
				DynamicView(Global, "flow", func() {
					Note(source, "Checks the order", func() { Order(2) }, func() { Order(3) })
				})
			},
			want: "expected at most one options function",
		},
		{
			name: "empty note text",
			run: func(source, _ *expr.SoftwareSystem) {
				DynamicView(Global, "flow", func() { Note(source, " ") })
			},
			want: "text must not be empty",
		},
		{
			name: "unknown note participant",
			run: func(_, _ *expr.SoftwareSystem) {
				DynamicView(Global, "flow", func() { Note("Missing", "Checks the order") })
			},
			want: "Note:",
		},
		{
			name: "note in a spatial view",
			run: func(source, _ *expr.SoftwareSystem) {
				SystemLandscapeView("landscape", func() { Note(source, "Checks the order") })
			},
			want: "Note must be used in a DynamicView",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			err := runInvalid(t, func() {
				destination := SoftwareSystem("Destination")
				source := SoftwareSystem("Source", func() { Uses(destination, "Calls") })
				Views(func() { test.run(source, destination) })
			})
			assert.ErrorContains(t, err, test.want)
		})
	}
}
