// Package savedlayout defines a view with one relationship and a new system.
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
	})
})
