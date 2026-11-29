// This file defines the DSL that gives elements and relationships an
// identifier that survives renames.
package dsl

import (
	"slices"
	"strings"
	"unicode"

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
// A key must be unique among all the elements and relationships of the
// design. Giving different keys to two relationships between the same
// elements also makes them distinct when they share a description.
//
// A container defined from a Goa service has the name of the service as key
// unless Key sets another one. If that name is already the key of something
// else the container has no key.
//
// Key may appear in Person, SoftwareSystem, Container, Component,
// DeploymentNode, Uses, InteractsWith or Delivers. It may also appear in the
// Link of a dynamic view, where it names the relationship to show when
// several relationships between the two elements have the same description.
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
	if key == "" {
		eval.ReportError("Key: key cannot be empty")
		return
	}
	if strings.TrimSpace(key) != key {
		eval.ReportError("Key: key %q cannot start or end with a space", key)
		return
	}
	if strings.ContainsFunc(key, unicode.IsControl) {
		eval.ReportError("Key: key %q cannot contain control characters", key)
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
// The ID of an element changes when the element is renamed. PreviousNames
// lets tools that saved data under the old ID find it again: the generated
// JSON lists the IDs computed from the previous names in the "legacyIds"
// field of the element, of its children and of its relationships. Use it
// when renaming an element whose diagram positions were saved before it had
// a key.
//
// PreviousNames may appear in Person, SoftwareSystem, Container, Component
// or DeploymentNode.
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

// setKey records a key set in the design on the element. It replaces a
// derived key and reports an error when the design sets two different keys.
func setKey(el *expr.Element, key string) {
	if el.Key != "" && !el.KeyImplicit && el.Key != key {
		eval.ReportError("Key: key already set to %q", el.Key)
		return
	}
	el.Key = key
	el.KeyImplicit = false
}
