// Package savedlayout defines a view with one relationship and a new system,
// and a view where the same relationship comes from the boundary of its system.
package savedlayout

import . "goa.design/model/dsl"

var _ = Design("Store", "Three systems shown on one diagram.", func() {
	SoftwareSystem("Billing", "Receives orders to charge.", func() {
		Key("billing")
	})
	SoftwareSystem("Orders", "Accepts orders.", func() {
		Key("orders")
		Uses("Billing", "Charges orders", func() {
			Key("charge")
		})
		Container("API", "Accepts order requests.", "Go", func() {
			Key("api")
		})
	})
	SoftwareSystem("Reports", "Displays order totals.", func() {
		Key("reports")
	})
	Views(func() {
		SystemContextView("Orders", "Store", "Shows the store's systems.", func() {
			Add("Orders")
			Add("Billing")
			Add("Reports")
		})
		ContainerView("Orders", "Order Containers", "Shows what runs inside Orders.", func() {
			Add("Orders")
			Add("Orders/API")
			Add("Billing")
		})
	})
})
