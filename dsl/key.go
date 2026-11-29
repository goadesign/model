// This file defines the DSL that gives elements and relationships an
// identifier that survives renames.
package dsl

import (
	"slices"

	"goa.design/goa/v3/eval"
	"goa.design/model/expr"
)

// Key sets the stable identifier of an element or relationship.
//
// The ID of an element is computed from its name and the names of its
// parents, and the ID of a relationship from its endpoints and description:
// both change when one of these changes, and anything saved by ID (the
// position of the element in a diagram for example) is then lost. A key
// stays the same until the design changes it. The generated JSON carries it
// in the "key" field beside "id", and diagram layouts are saved by key when
// there is one.
//
// A key keeps what is saved for the element or relationship that has it,
// nothing more: the children and the relationships of a renamed element are
// still identified by its name unless they have keys of their own. When
// renaming an element, also list its earlier names with PreviousNames so
// that everything saved for it is found again.
//
// A key must be unique among all the elements and relationships of the
// design. Giving different keys to two relationships between the same
// elements also makes them distinct when they share a description.
//
// Key may appear in Person, SoftwareSystem, Container, Component,
// DeploymentNode, InfrastructureNode, Uses, InteractsWith or Delivers. It
// may also appear in the Link of a view, where it names the relationship to
// show when several relationships between the two elements have the same
// description.
//
// Key takes exactly one argument: the key. It cannot be empty, start or end
// with a space, or contain control characters.
//
// Example:
//
//	var _ = Design(func() {
//	    SoftwareSystem("Shop", func() {
//	        Container("Order Service", func() {
//	            Key("orders")
//	            Uses("Billing", "Charges the customer", func() {
//	                Key("orders-charge-billing")
//	            })
//	        })
//	    })
//	})
func Key(key string) {
	if reason := expr.KeyFormatError(key); reason != "" {
		eval.ReportError("Key: %s", reason)
		return
	}
	switch e := eval.Current().(type) {
	case *expr.Person:
		setKey(e.Element, key)
	case *expr.SoftwareSystem:
		setKey(e.Element, key)
	case *expr.Container:
		setKey(e.Element, key)
	case *expr.Component:
		setKey(e.Element, key)
	case *expr.DeploymentNode:
		setKey(e.Element, key)
	case *expr.InfrastructureNode:
		setKey(e.Element, key)
	case *expr.Relationship:
		if e.Key != "" && e.Key != key {
			eval.ReportError("Key: key already set to %q", e.Key)
			return
		}
		e.Key = key
	case *expr.RelationshipView:
		if e.Key != "" && e.Key != key {
			eval.ReportError("Key: key already set to %q", e.Key)
			return
		}
		e.Key = key
	default:
		eval.IncompatibleDSL()
	}
}

// PreviousNames lists the names an element had in earlier versions of the
// design.
//
// The ID of an element changes when the element is renamed, and with it the
// IDs of its children and of its relationships. PreviousNames lets tools
// that saved data under the old IDs find it again: the generated JSON lists
// the IDs computed from the previous names in the "legacyIds" field of the
// element, of its children and of its relationships. Use it whenever a
// renamed element has saved diagram positions, whether or not it has a key:
// a key keeps the position of the element itself, PreviousNames keeps those
// of its children and the routes of its relationships.
//
// PreviousNames may appear in Person, SoftwareSystem, Container, Component,
// DeploymentNode or InfrastructureNode.
//
// PreviousNames accepts one or more names. It may appear multiple times in
// the same expression in which case the names accumulate.
//
// Example:
//
//	var _ = Design(func() {
//	    SoftwareSystem("Shop", func() {
//	        PreviousNames("Store", "Web Store")
//	    })
//	})
func PreviousNames(first string, names ...string) {
	var el *expr.Element
	switch e := eval.Current().(type) {
	case *expr.Person:
		el = e.Element
	case *expr.SoftwareSystem:
		el = e.Element
	case *expr.Container:
		el = e.Element
	case *expr.Component:
		el = e.Element
	case *expr.DeploymentNode:
		el = e.Element
	case *expr.InfrastructureNode:
		el = e.Element
	default:
		eval.IncompatibleDSL()
		return
	}
	for _, name := range append([]string{first}, names...) {
		if name == "" {
			eval.ReportError("PreviousNames: name cannot be empty")
			continue
		}
		if name != el.Name && !slices.Contains(el.PreviousNames, name) {
			el.PreviousNames = append(el.PreviousNames, name)
		}
	}
}

// setKey records the key on the element and reports an error when the
// design sets two different keys.
func setKey(el *expr.Element, key string) {
	if el.Key != "" && el.Key != key {
		eval.ReportError("Key: key already set to %q", el.Key)
		return
	}
	el.Key = key
}
