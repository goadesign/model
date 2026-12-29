// This file checks, from the DSL to the generated JSON model, how elements
// and relationships are identified: IDs keep their meaning, keys survive
// renames, legacy IDs point back to earlier IDs, and relationships carry the
// details of what they call, publish, consume, dispatch and process.
package mdl_test

import (
	"slices"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"goa.design/goa/v3/eval"
	goaexpr "goa.design/goa/v3/expr"

	. "goa.design/model/dsl"
	"goa.design/model/expr"
	"goa.design/model/mdl"
)

// TestKeyLeavesIDsUnchanged checks that setting keys changes no ID: models
// and layouts produced before keys existed stay valid.
func TestKeyLeavesIDsUnchanged(t *testing.T) {
	design := func(keys bool) func() {
		key := func(k string) {
			if keys {
				Key(k)
			}
		}
		return func() {
			Person("Customer", func() { key("customer") })
			SoftwareSystem("Shop", func() {
				key("shop")
				Container("Orders", func() {
					key("orders")
					Component("Pricing", func() { key("pricing") })
				})
			})
			DeploymentEnvironment("Live", func() {
				DeploymentNode("Cloud", func() { key("cloud") })
			})
		}
	}
	plain := run(t, design(false))
	keyed := run(t, design(true))

	assert.Equal(t, ids(plain), ids(keyed), "IDs must not depend on keys")
	assert.Equal(t, map[string]string{
		"Customer": "customer", "Shop": "shop", "Orders": "orders", "Pricing": "pricing", "Cloud": "cloud",
	}, keys(keyed))
	assert.Empty(t, keys(plain))
}

// TestKeySurvivesRename checks that renaming an element changes its ID and
// the IDs of its children, keeps their keys, and that PreviousNames lists
// the earlier IDs so data saved under them can be found.
func TestKeySurvivesRename(t *testing.T) {
	before := run(t, func() {
		SoftwareSystem("Store", func() {
			Container("Orders", func() {
				Key("orders")
				Component("Pricing")
			})
		})
		DeploymentEnvironment("Live", func() {
			DeploymentNode("Cloud", func() {
				DeploymentNode("Zone", func() {
					InfrastructureNode("Balancer")
					ContainerInstance("Store/Orders")
				})
			})
		})
	})
	after := run(t, func() {
		SoftwareSystem("Shop", func() {
			PreviousNames("Store")
			Container("Order Service", func() {
				Key("orders")
				PreviousNames("Orders")
				Component("Pricing")
			})
		})
		DeploymentEnvironment("Live", func() {
			DeploymentNode("Datacenter", func() {
				PreviousNames("Cloud")
				DeploymentNode("Zone", func() {
					InfrastructureNode("Balancer")
					ContainerInstance("Shop/Order Service")
				})
			})
		})
	})
	old, renamed := ids(before), ids(after)
	oldOrders := before.Model.Systems[0].Containers[0]
	newOrders := after.Model.Systems[0].Containers[0]
	newSystem := after.Model.Systems[0]

	assert.NotEqual(t, old["Store"], renamed["Shop"])
	assert.Equal(t, []string{old["Store"]}, newSystem.LegacyIDs)

	assert.NotEqual(t, oldOrders.ID, newOrders.ID)
	assert.Equal(t, "orders", newOrders.Key)
	assert.Contains(t, newOrders.LegacyIDs, oldOrders.ID, "renamed container under renamed system")
	assert.NotContains(t, newOrders.LegacyIDs, newOrders.ID)

	// A child that was not renamed still changes ID with its parents.
	assert.Contains(t, newOrders.Components[0].LegacyIDs, oldOrders.Components[0].ID)

	oldZone := before.Model.DeploymentNodes[0].Children[0]
	newZone := after.Model.DeploymentNodes[0].Children[0]
	assert.Equal(t, []string{before.Model.DeploymentNodes[0].ID}, after.Model.DeploymentNodes[0].LegacyIDs)
	assert.Contains(t, newZone.LegacyIDs, oldZone.ID)
	assert.Contains(t, newZone.InfrastructureNodes[0].LegacyIDs, oldZone.InfrastructureNodes[0].ID)
	assert.Contains(t, newZone.ContainerInstances[0].LegacyIDs, oldZone.ContainerInstances[0].ID)
}

// TestElementWithoutHistoryHasNoLegacyIDs checks that the JSON of a design
// that uses neither keys nor previous names is the same as before they
// existed.
func TestElementWithoutHistoryHasNoLegacyIDs(t *testing.T) {
	d := run(t, func() {
		Person("Customer", func() { Uses("Shop", "Buys from") })
		SoftwareSystem("Shop", func() { Container("Orders") })
	})
	assert.Nil(t, d.Model.People[0].LegacyIDs)
	assert.Nil(t, d.Model.People[0].Relationships[0].LegacyIDs)
	assert.Nil(t, d.Model.Systems[0].LegacyIDs)
	assert.Nil(t, d.Model.Systems[0].Containers[0].LegacyIDs)
	assert.Empty(t, d.Model.Systems[0].Containers[0].Key)
}

// TestRelationshipKeys checks that a key makes two relationships with the
// same endpoints and description distinct, that it survives a change of
// description, and that the ID from before the key is listed as legacy.
func TestRelationshipKeys(t *testing.T) {
	unkeyed := run(t, func() {
		SoftwareSystem("Shop", func() {
			Container("Orders")
			Container("Gateway", func() {
				Uses("Orders", "Uses")
				Uses("Orders", "Uses") // same relationship declared twice
			})
		})
	})
	rels := unkeyed.Model.Systems[0].Containers[1].Relationships
	require.Len(t, rels, 1, "identical relationships are still merged")
	unkeyedID := rels[0].ID

	keyed := run(t, func() {
		SoftwareSystem("Shop", func() {
			Container("Orders")
			Container("Gateway", func() {
				Uses("Orders", "Uses", func() { Key("read") })
				Uses("Orders", "Uses", func() { Key("write") })
				Uses("Orders", "Uses", func() { Key("write") }) // declared twice
			})
		})
	})
	rels = keyed.Model.Systems[0].Containers[1].Relationships
	require.Len(t, rels, 2, "relationships with different keys are distinct")
	assert.Equal(t, "read", rels[0].Key)
	assert.Equal(t, "write", rels[1].Key)
	assert.NotEqual(t, rels[0].ID, rels[1].ID)
	assert.NotEqual(t, unkeyedID, rels[0].ID)
	assert.Equal(t, []string{unkeyedID}, rels[0].LegacyIDs, "ID from before the key was set")
	assert.Equal(t, []string{unkeyedID}, rels[1].LegacyIDs)

	relabeled := run(t, func() {
		SoftwareSystem("Shop", func() {
			Container("Orders")
			Container("Gateway", func() {
				Uses("Orders", "Reads orders from", func() { Key("read") })
			})
		})
	})
	assert.Equal(t, rels[0].ID, relabeled.Model.Systems[0].Containers[1].Relationships[0].ID,
		"a keyed relationship keeps its ID when its description changes")
}

// TestRelationshipLegacyIDsFollowRenamedEndpoints checks that a relationship
// lists the IDs it had when its source and destination had earlier names.
func TestRelationshipLegacyIDsFollowRenamedEndpoints(t *testing.T) {
	var orders *expr.Container
	before := run(t, func() {
		SoftwareSystem("Shop", func() {
			orders = Container("Orders")
			Container("Gateway", func() { Uses(orders, "Places orders", func() { Key("place") }) })
		})
	})
	after := run(t, func() {
		SoftwareSystem("Shop", func() {
			orders = Container("Order Service", func() { PreviousNames("Orders") })
			Container("Edge", func() {
				PreviousNames("Gateway")
				Uses(orders, "Places orders", func() { Key("place") })
			})
		})
	})
	oldRel := before.Model.Systems[0].Containers[1].Relationships[0]
	newRel := after.Model.Systems[0].Containers[1].Relationships[0]
	assert.NotEqual(t, oldRel.ID, newRel.ID)
	assert.Contains(t, newRel.LegacyIDs, oldRel.ID)
	assert.Equal(t, "place", newRel.Key)
}

// TestGoaServiceContainer checks that a container defined from a Goa service
// records the service name and, like any element, has a key only when the
// design sets one.
func TestGoaServiceContainer(t *testing.T) {
	t.Run("records the service name and no key", func(t *testing.T) {
		d := run(t, func() {
			orders := goaService("orders")
			SoftwareSystem("Shop", func() { Container(orders) })
		})
		c := d.Model.Systems[0].Containers[0]
		assert.Equal(t, "orders", c.ServiceName)
		assert.Empty(t, c.Key)
	})
	t.Run("takes the key the design sets", func(t *testing.T) {
		d := run(t, func() {
			orders := goaService("orders")
			SoftwareSystem("Shop", func() { Container(orders, func() { Key("order-service") }) })
		})
		c := d.Model.Systems[0].Containers[0]
		assert.Equal(t, "orders", c.ServiceName)
		assert.Equal(t, "order-service", c.Key)
	})
	t.Run("same service in two systems", func(t *testing.T) {
		d := run(t, func() {
			orders := goaService("orders")
			SoftwareSystem("Shop", func() { Container(orders) })
			SoftwareSystem("Backoffice", func() { Container(orders) })
		})
		assert.Equal(t, "orders", d.Model.Systems[0].Containers[0].ServiceName)
		assert.Equal(t, "orders", d.Model.Systems[1].Containers[0].ServiceName)
	})
}

// TestInfrastructureNodeKey checks that an infrastructure node takes a key
// and earlier names like the other named elements.
func TestInfrastructureNodeKey(t *testing.T) {
	d := run(t, func() {
		DeploymentEnvironment("Live", func() {
			DeploymentNode("Cloud", func() {
				InfrastructureNode("Load Balancer", func() {
					Key("balancer")
					PreviousNames("Balancer")
				})
			})
		})
	})
	node := d.Model.DeploymentNodes[0].InfrastructureNodes[0]
	assert.Equal(t, "balancer", node.Key)
	assert.Len(t, node.LegacyIDs, 1)
}

// TestInvalidKeys checks every way a key is refused.
func TestInvalidKeys(t *testing.T) {
	// The ID of the "Orders" container, used below as a key by another
	// element: tools look elements up by key, or by ID when they have no
	// key, so that key would name two elements.
	ordersID := run(t, func() {
		SoftwareSystem("Shop", func() { Container("Orders") })
	}).Model.Systems[0].Containers[0].ID

	cases := []struct {
		name   string
		design func()
		want   string
	}{
		{
			name:   "empty",
			design: func() { Person("Customer", func() { Key("") }) },
			want:   "key cannot be empty",
		},
		{
			name: "two keys on one element",
			design: func() {
				Person("Customer", func() {
					Key("customer")
					Key("buyer")
				})
			},
			want: `key already set to "customer"`,
		},
		{
			name: "same key on two elements",
			design: func() {
				Person("Customer", func() { Key("shop") })
				SoftwareSystem("Shop", func() { Key("shop") })
			},
			want: `key "shop" is already used by person "Customer"`,
		},
		{
			name: "same key on an element and a relationship",
			design: func() {
				SoftwareSystem("Shop", func() { Key("shop") })
				Person("Customer", func() { Uses("Shop", "Buys from", func() { Key("shop") }) })
			},
			want: `key "shop" is already used by software system "Shop"`,
		},
		{
			name: "key equal to the ID of another element",
			design: func() {
				Person("Customer", func() { Key(ordersID) })
				SoftwareSystem("Shop", func() { Container("Orders") })
			},
			want: `key "` + ordersID + `" is the ID of container "Orders"`,
		},
		{
			name:   "leading space",
			design: func() { Person("Customer", func() { Key(" customer") }) },
			want:   `key " customer" cannot start or end with a space`,
		},
		{
			name:   "control character",
			design: func() { Person("Customer", func() { Key("cus\ttomer") }) },
			want:   "cannot contain control characters",
		},
		{
			// A saved layout holds the bend points of a relationship under
			// "e-" followed by its key: an element with that key would
			// share the entry.
			name: "element key equal to the layout entry of a relationship",
			design: func() {
				SoftwareSystem("Shop", func() { Key("e-buy") })
				Person("Customer", func() { Uses("Shop", "Buys from", func() { Key("buy") }) })
			},
			want: `key "e-buy" is ambiguous in saved layouts with the entry of relationship "Buys from"`,
		},
		{
			// The entry "e-buy-deleted" records that the bend points of
			// "buy" were removed; it is also the entry of "buy-deleted".
			name: "relationship key equal to the deleted entry of another",
			design: func() {
				SoftwareSystem("Shop")
				Person("Customer", func() {
					Uses("Shop", "Buys from", func() { Key("buy") })
					Uses("Shop", "Returns to", func() { Key("buy-deleted") })
				})
			},
			want: "is ambiguous in saved layouts",
		},
		{
			name: "same relationship key with another description",
			design: func() {
				SoftwareSystem("Shop")
				Person("Customer", func() {
					Uses("Shop", "Buys from", func() { Key("buy") })
					Uses("Shop", "Purchases from", func() { Key("buy") })
				})
			},
			want: `key "buy" is already used by the relationship with description "Buys from"`,
		},
		{
			name: "same relationship declared with other details",
			design: func() {
				SoftwareSystem("Shop")
				Person("Customer", func() {
					Uses("Shop", "Buys from", func() { Publishes("orders") })
					Uses("Shop", "Buys from", func() { Publishes("returns") })
				})
			},
			want: "already declared with different properties, transport, calls, events or jobs",
		},
		{
			name: "key already used by an infrastructure node",
			design: func() {
				Person("Customer", func() { Key("edge") })
				DeploymentEnvironment("Live", func() {
					DeploymentNode("Cloud", func() {
						InfrastructureNode("Balancer", func() { Key("edge") })
					})
				})
			},
			want: `key "edge" is already used by`,
		},
		{
			name: "same relationship declared with other properties",
			design: func() {
				SoftwareSystem("Shop")
				Person("Customer", func() {
					Uses("Shop", "Buys from", func() { Prop("owner", "sales") })
					Uses("Shop", "Buys from", func() { Prop("owner", "support") })
				})
			},
			want: "already declared with different properties, transport, calls, events or jobs",
		},
		{
			name:   "outside an element or relationship",
			design: func() { Key("design") },
			want:   "invalid use of",
		},
		{
			name:   "empty previous name",
			design: func() { Person("Customer", func() { PreviousNames("") }) },
			want:   "name cannot be empty",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := runInvalid(t, c.design)
			assert.ErrorContains(t, err, c.want)
		})
	}
}

// TestRelationshipDetails checks that the properties of a relationship and
// what it calls, publishes, consumes, dispatches and processes reach the JSON
// model.
func TestRelationshipDetails(t *testing.T) {
	d := run(t, func() {
		SoftwareSystem("Shop", func() {
			Container("Orders")
			Container("Gateway", func() {
				Uses("Orders", "Places orders", func() {
					Transport("grpc")
					Calls("create_order", "get_order")
					Calls("get_order", "cancel_order")
					Publishes("order_events", "order.placed")
					Publishes("order_events", "order.cancelled")
					Publishes("audit")
					Subscribes("refund_events", "refund.issued")
					Dispatches("refund_jobs", "issue_refund")
					Processes("report_jobs")
					Prop("owner", "payments")
					Prop("sla", "99.9")
				})
				Uses("Orders", "Reads the catalog", func() {
					// Any protocol name is accepted, and calls need none.
					Transport("amqp")
					Calls("catalog.read")
				})
			})
		})
	})
	rels := d.Model.Systems[0].Containers[1].Relationships
	require.Len(t, rels, 2)
	r := rels[0]
	assert.Equal(t, "grpc", r.Transport)
	assert.Equal(t, []string{"create_order", "get_order", "cancel_order"}, r.Calls)
	assert.Equal(t, []*mdl.StreamTopics{
		{Stream: "order_events", Topics: []string{"order.placed", "order.cancelled"}},
		{Stream: "audit"},
	}, r.Publishes)
	assert.Equal(t, []*mdl.StreamTopics{{Stream: "refund_events", Topics: []string{"refund.issued"}}}, r.Subscribes)
	assert.Equal(t, []*mdl.PoolJobs{{Pool: "refund_jobs", Jobs: []string{"issue_refund"}}}, r.Dispatches)
	assert.Equal(t, []*mdl.PoolJobs{{Pool: "report_jobs"}}, r.Processes)
	assert.Equal(t, map[string]string{"owner": "payments", "sla": "99.9"}, r.Properties)

	other := rels[1]
	assert.Equal(t, "amqp", other.Transport)
	assert.Equal(t, []string{"catalog.read"}, other.Calls)
	assert.Nil(t, other.Properties)
	assert.Nil(t, other.Publishes)
	assert.Nil(t, other.Subscribes)
	assert.Nil(t, other.Dispatches)
	assert.Nil(t, other.Processes)
}

// TestCallsAreCheckedAgainstGoaService checks that the methods a
// relationship calls must exist when its destination is a container defined
// from a Goa service, unless it names a transport other than gRPC and HTTP:
// the names are then not methods, and the Goa design does not list them.
func TestCallsAreCheckedAgainstGoaService(t *testing.T) {
	design := func(transport string, calls ...string) func() {
		return func() {
			orders := goaService("orders", "create_order")
			SoftwareSystem("Shop", func() {
				c := Container(orders)
				Container("Gateway", func() {
					Uses(c, "Places orders", func() {
						if transport != "" {
							Transport(transport)
						}
						Calls(calls[0], calls[1:]...)
					})
				})
			})
		}
	}
	t.Run("defined method", func(t *testing.T) {
		d := run(t, design("grpc", "create_order"))
		assert.Equal(t, []string{"create_order"}, d.Model.Systems[0].Containers[1].Relationships[0].Calls)
	})
	t.Run("undefined method", func(t *testing.T) {
		err := runInvalid(t, design("http", "create_order", "delete_order"))
		assert.ErrorContains(t, err, `calls method "delete_order" which service "orders" does not define`)
	})
	t.Run("transport names in any letter case", func(t *testing.T) {
		err := runInvalid(t, design("HTTP", "delete_order"))
		assert.ErrorContains(t, err, `calls method "delete_order" which service "orders" does not define`)
	})
	t.Run("undefined method without a transport", func(t *testing.T) {
		err := runInvalid(t, design("", "delete_order"))
		assert.ErrorContains(t, err, `calls method "delete_order" which service "orders" does not define`)
	})
	t.Run("defined method without a transport", func(t *testing.T) {
		d := run(t, design("", "create_order"))
		assert.Equal(t, []string{"create_order"}, d.Model.Systems[0].Containers[1].Relationships[0].Calls)
	})
	t.Run("names called with another transport are not methods", func(t *testing.T) {
		d := run(t, design("mcp", "lookup_order"))
		assert.Equal(t, []string{"lookup_order"}, d.Model.Systems[0].Containers[1].Relationships[0].Calls)
	})
}

// TestInvalidRelationshipDetails checks every way relationship details are
// refused.
func TestInvalidRelationshipDetails(t *testing.T) {
	cases := []struct {
		name    string
		details func()
		want    string
	}{
		{"empty transport", func() { Transport("") }, `protocol "" cannot be empty or contain spaces`},
		{"transport with a space", func() { Transport("json rpc") }, `protocol "json rpc" cannot be empty or contain spaces`},
		{"empty call", func() { Calls("") }, "name cannot be empty"},
		{"empty stream", func() { Publishes("") }, "stream name cannot be empty"},
		{"empty topic", func() { Subscribes("events", "") }, "topic cannot be empty"},
		{"empty pool", func() { Dispatches("") }, "pool name cannot be empty"},
		{"empty job", func() { Processes("jobs", "") }, "job name cannot be empty"},
		{"two transports", func() { Transport("grpc"); Transport("http") }, `protocol already set to "grpc"`},
		{"all topics then some", func() { Publishes("events"); Publishes("events", "placed") }, `stream "events" is given both with all its topics and with some of them`},
		{"some topics then all", func() { Subscribes("events", "placed"); Subscribes("events") }, `stream "events" is given both with all its topics and with some of them`},
		{"all jobs then some", func() { Dispatches("jobs"); Dispatches("jobs", "refund") }, `pool "jobs" is given both with all its jobs and with some of them`},
		{"some jobs then all", func() { Processes("jobs", "refund"); Processes("jobs") }, `pool "jobs" is given both with all its jobs and with some of them`},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := runInvalid(t, func() {
				SoftwareSystem("Shop", func() {
					Container("Orders")
					Container("Gateway", func() { Uses("Orders", "Uses", c.details) })
				})
			})
			assert.ErrorContains(t, err, c.want)
		})
	}
	t.Run("outside a relationship", func(t *testing.T) {
		err := runInvalid(t, func() { SoftwareSystem("Shop", func() { Transport("grpc") }) })
		assert.ErrorContains(t, err, "invalid use of")
		assert.ErrorContains(t, err, `in software system "Shop"`)
	})
}

// TestKeyedDesignKeepsViewsAndInstances checks that an existing design keeps
// evaluating once keys are added: dynamic and deployment views resolve their
// elements, and the relationships copied onto container instances stay
// distinct when the originals share a description.
func TestKeyedDesignKeepsViewsAndInstances(t *testing.T) {
	d := run(t, func() {
		var gateway, orders *expr.Container
		shop := SoftwareSystem("Shop", func() {
			Key("shop")
			orders = Container("Orders", func() { Key("orders") })
			gateway = Container("Gateway", func() {
				Key("gateway")
				Uses(orders, "Calls", func() { Key("read") })
				Uses(orders, "Calls", func() { Key("write") })
			})
		})
		DeploymentEnvironment("Live", func() {
			DeploymentNode("Cloud", func() {
				Key("cloud")
				ContainerInstance(gateway)
				ContainerInstance(orders)
			})
		})
		Views(func() {
			DynamicView(shop, "flow", func() { Link(gateway, orders, "Calls", func() { Key("read") }) })
			DeploymentView(shop, "Live", "deployment", func() { AddAll() })
		})
	})
	require.Len(t, d.Views.DynamicViews, 1)
	require.Len(t, d.Views.DeploymentViews, 1)
	gateway := d.Model.Systems[0].Containers[1]
	assert.Equal(t, gateway.ID, d.Views.DynamicViews[0].ElementViews[0].ID)

	instance := d.Model.DeploymentNodes[0].ContainerInstances[0]
	require.Len(t, instance.Relationships, 2, "one copy per keyed relationship")
	assert.NotEqual(t, instance.Relationships[0].ID, instance.Relationships[1].ID)
	assert.Empty(t, instance.Relationships[0].Key, "copies have no key of their own")
	assert.ElementsMatch(t,
		[]string{gateway.Relationships[0].ID, gateway.Relationships[1].ID},
		[]string{instance.Relationships[0].LinkedRelationshipID, instance.Relationships[1].LinkedRelationshipID})
}

// run evaluates the given design and returns its JSON model. It fails the
// test when the design is invalid.
func run(t *testing.T, design func()) *mdl.Design {
	t.Helper()
	reset(t)
	require.True(t, eval.Execute(func() { Design("test", design) }, nil), eval.Context.Error())
	d, err := mdl.RunDSL()
	require.NoError(t, err)
	return d
}

// runInvalid evaluates the given design and returns the error it produces.
// It fails the test when the design is valid.
func runInvalid(t *testing.T, design func()) error {
	t.Helper()
	reset(t)
	if !eval.Execute(func() { Design("test", design) }, nil) {
		return eval.Context.Errors
	}
	_, err := mdl.RunDSL()
	require.Error(t, err, "the design is valid")
	return err
}

// goaService adds a Goa service with the given methods to the Goa design
// being evaluated and returns it.
func goaService(name string, methods ...string) *goaexpr.ServiceExpr {
	svc := &goaexpr.ServiceExpr{Name: name}
	for _, m := range methods {
		svc.Methods = append(svc.Methods, &goaexpr.MethodExpr{Name: m, Service: svc})
	}
	goaexpr.Root.Services = append(goaexpr.Root.Services, svc)
	return svc
}

// reset discards the designs evaluated so far, so that each design runs
// against an empty model and registry.
func reset(t *testing.T) {
	t.Helper()
	goaexpr.ResetDSL(t)
	expr.Root = &expr.Design{Model: &expr.Model{}, Views: &expr.Views{}}
	expr.Registry = make(map[string]any)
	require.NoError(t, eval.Register(expr.Root))
}

// ids returns the ID of every element of the design by name.
func ids(d *mdl.Design) map[string]string {
	res := make(map[string]string)
	walk(d, func(name, id, _ string) { res[name] = id })
	return res
}

// keys returns the key of every keyed element of the design by name.
func keys(d *mdl.Design) map[string]string {
	res := make(map[string]string)
	walk(d, func(name, _, key string) {
		if key != "" {
			res[name] = key
		}
	})
	return res
}

// walk calls visit with the name, ID and key of every person, software
// system, container, component and deployment node of the design.
func walk(d *mdl.Design, visit func(name, id, key string)) {
	for _, p := range d.Model.People {
		visit(p.Name, p.ID, p.Key)
	}
	for _, s := range d.Model.Systems {
		visit(s.Name, s.ID, s.Key)
		for _, c := range s.Containers {
			visit(c.Name, c.ID, c.Key)
			for _, cmp := range c.Components {
				visit(cmp.Name, cmp.ID, cmp.Key)
			}
		}
	}
	var nodes func([]*mdl.DeploymentNode)
	nodes = func(dns []*mdl.DeploymentNode) {
		for _, dn := range dns {
			visit(dn.Name, dn.ID, dn.Key)
			nodes(dn.Children)
		}
	}
	nodes(d.Model.DeploymentNodes)
}

// TestElementKeyMayStartLikeALayoutEntry checks that only a real clash with
// the layout entry of a relationship is refused: "e-commerce" is a key like
// any other.
func TestElementKeyMayStartLikeALayoutEntry(t *testing.T) {
	d := run(t, func() {
		SoftwareSystem("Shop", func() { Key("e-commerce") })
		Person("Customer", func() { Uses("Shop", "Buys from", func() { Key("buy") }) })
	})
	assert.Equal(t, "e-commerce", d.Model.Systems[0].Key)
}

// TestGoaServiceContainerName checks that a container defined from a Goa
// service can show another name while it keeps the service name.
func TestGoaServiceContainerName(t *testing.T) {
	d := run(t, func() {
		intake := goaService("intake")
		SoftwareSystem("Incidents", func() {
			Container(intake, "Incident Intake", func() { Tag("edge") })
		})
	})
	c := d.Model.Systems[0].Containers[0]
	assert.Equal(t, "Incident Intake", c.Name)
	assert.Equal(t, "intake", c.ServiceName)
	assert.Contains(t, c.Tags, "edge")

	var missing *goaexpr.ServiceExpr
	err := runInvalid(t, func() { SoftwareSystem("Incidents", func() { Container(missing) }) })
	assert.ErrorContains(t, err, "Goa service is nil")
	err = runInvalid(t, func() {
		intake := goaService("intake")
		SoftwareSystem("Incidents", func() { Container(intake, "") })
	})
	assert.ErrorContains(t, err, "name cannot be empty")
}

// TestURLRefusesSchemesThatRunCode checks that the URL of an element, which
// diagrams turn into a link, cannot carry code.
func TestURLRefusesSchemesThatRunCode(t *testing.T) {
	for _, u := range []string{
		"javascript:alert(1)", "JavaScript:alert(1)", "data:text/html,<script>1</script>", "vbscript:x", "blob:https://example.com/1",
	} {
		err := runInvalid(t, func() { Person("Customer", func() { URL(u) }) })
		assert.ErrorContains(t, err, "is not allowed", u)
	}
	// An empty URL still means no URL, as it always has.
	none := run(t, func() { Person("Customer", func() { URL("") }) })
	assert.Empty(t, none.Model.People[0].URL)
	d := run(t, func() {
		Person("Customer", func() { URL("https://example.com/customers") })
		Person("Staff", func() { URL("mailto:staff@example.com") })
		Person("Auditor", func() { URL("docs/auditor.html") })
	})
	assert.Equal(t, "https://example.com/customers", d.Model.People[0].URL)
	assert.Equal(t, "mailto:staff@example.com", d.Model.People[1].URL)
	assert.Equal(t, "docs/auditor.html", d.Model.People[2].URL)
}

// TestRelationshipLegacyIDsFollowRenamedPath checks that a relationship
// whose destination is given as a path lists the IDs it had when the path
// named the destination, or its parent, by an earlier name.
func TestRelationshipLegacyIDsFollowRenamedPath(t *testing.T) {
	before := run(t, func() {
		SoftwareSystem("Store", func() {
			Container("Orders")
			Container("Gateway", func() { Uses("Orders", "Places orders") })
		})
		Person("Customer", func() { Uses("Store/Orders", "Tracks") })
	})
	after := run(t, func() {
		SoftwareSystem("Shop", func() {
			PreviousNames("Store")
			Container("Order Service", func() { PreviousNames("Orders") })
			Container("Gateway", func() { Uses("Order Service", "Places orders") })
		})
		Person("Customer", func() { Uses("Shop/Order Service", "Tracks") })
	})
	oldSibling := before.Model.Systems[0].Containers[1].Relationships[0]
	newSibling := after.Model.Systems[0].Containers[1].Relationships[0]
	assert.NotEqual(t, oldSibling.ID, newSibling.ID)
	assert.Contains(t, newSibling.LegacyIDs, oldSibling.ID, "sibling path under a renamed system")

	oldFull := before.Model.People[0].Relationships[0]
	newFull := after.Model.People[0].Relationships[0]
	assert.NotEqual(t, oldFull.ID, newFull.ID)
	assert.Contains(t, newFull.LegacyIDs, oldFull.ID, "full path with both segments renamed")
}

// TestLinkNamesARelationshipByKey checks that a dynamic view can show one of
// several relationships that share a description, and that leaving the
// choice open is reported.
func TestLinkNamesARelationshipByKey(t *testing.T) {
	design := func(link func()) func() {
		return func() {
			var gateway, orders *expr.Container
			shop := SoftwareSystem("Shop", func() {
				orders = Container("Orders")
				gateway = Container("Gateway", func() {
					Uses(orders, "Calls", func() { Key("read") })
					Uses(orders, "Calls", func() { Key("write") })
				})
			})
			Views(func() {
				DynamicView(shop, "flow", func() { Link(gateway, orders, "Calls", link) })
			})
		}
	}
	for _, key := range []string{"read", "write"} {
		d := run(t, design(func() { Key(key) }))
		var want string
		for _, r := range d.Model.Systems[0].Containers[1].Relationships {
			if r.Key == key {
				want = r.ID
			}
		}
		// The link comes first; views then add the other relationships
		// between the elements they show.
		require.NotEmpty(t, d.Views.DynamicViews[0].RelationshipViews)
		assert.Equal(t, want, d.Views.DynamicViews[0].RelationshipViews[0].ID, key)
	}
	err := runInvalid(t, design(func() {}))
	assert.ErrorContains(t, err, `multiple relationships between "Gateway" and "Orders" with description "Calls", specify the relationship key`)
	err = runInvalid(t, design(func() { Key("delete") }))
	assert.ErrorContains(t, err, `could not find relationship with key "delete" [Gateway -> Orders] to add to view "flow"`)
}

// TestLinkAcceptsARelationshipDeclaredTwice checks that a design which
// declares one relationship both by element and by path, as designs could
// before keys existed, can still show it in a view: the two declarations are
// the same relationship, there is nothing to choose.
func TestLinkAcceptsARelationshipDeclaredTwice(t *testing.T) {
	d := run(t, func() {
		var gateway, orders *expr.Container
		shop := SoftwareSystem("Shop", func() {
			orders = Container("Orders")
			gateway = Container("Gateway", func() {
				Uses(orders, "Calls")
				Uses("Shop/Orders", "Calls")
			})
		})
		Views(func() {
			DynamicView(shop, "flow", func() { Link(gateway, orders, "Calls") })
		})
	})
	require.NotEmpty(t, d.Views.DynamicViews[0].RelationshipViews)
}

// TestInstancesGetOneCopyOfARelationshipDeclaredTwice checks that a
// deployment view which links two container instances copies the
// relationship of their containers onto the instance once, even when the
// design declares that relationship both by element and by path.
func TestInstancesGetOneCopyOfARelationshipDeclaredTwice(t *testing.T) {
	d := run(t, func() {
		var gateway, orders *expr.Container
		var gatewayInstance, ordersInstance *expr.ContainerInstance
		shop := SoftwareSystem("Shop", func() {
			orders = Container("Orders")
			gateway = Container("Gateway", func() {
				Uses(orders, "Calls")
				Uses("Shop/Orders", "Calls")
			})
		})
		DeploymentEnvironment("Live", func() {
			DeploymentNode("Cloud", func() {
				gatewayInstance = ContainerInstance(gateway)
				ordersInstance = ContainerInstance(orders)
			})
		})
		Views(func() {
			DeploymentView(shop, "Live", "deployment", func() {
				AddAll()
				Link(gatewayInstance, ordersInstance, "Calls")
			})
		})
	})
	var copies []string
	for _, instance := range d.Model.DeploymentNodes[0].ContainerInstances {
		for _, r := range instance.Relationships {
			copies = append(copies, r.ID)
		}
	}
	assert.Len(t, copies, 1)
}

// TestImpliedRelationshipsKeepKeyedRelationshipsApart checks that each of
// two relationships that share a description gets its implied relationships.
func TestImpliedRelationshipsKeepKeyedRelationshipsApart(t *testing.T) {
	d := run(t, func() {
		AddImpliedRelationships()
		SoftwareSystem("Shop", func() { Container("Orders") })
		Person("Customer", func() {
			Uses("Shop/Orders", "Uses", func() { Key("read") })
			Uses("Shop/Orders", "Uses", func() { Key("write") })
		})
	})
	var toSystem []string
	for _, r := range d.Model.People[0].Relationships {
		if r.DestinationID == d.Model.Systems[0].ID {
			toSystem = append(toSystem, r.ID)
		}
	}
	require.Len(t, toSystem, 2, "one implied relationship to the system per keyed relationship")
	assert.NotEqual(t, toSystem[0], toSystem[1])
}

// TestImpliedRelationshipsNameTheirOrigins checks that each implied
// relationship lists every declared relationship it summarizes, and that a
// declared relationship lists none.
func TestImpliedRelationshipsNameTheirOrigins(t *testing.T) {
	d := run(t, func() {
		AddImpliedRelationships()
		SoftwareSystem("CRM", func() {
			Container("API", func() {
				Component("Customers")
				Component("Accounts")
			})
		})
		SoftwareSystem("Shop", func() {
			Uses("CRM", "Bills")
			Container("Orders", func() {
				Uses("CRM/API/Customers", "Reads")
				Uses("CRM/API/Accounts", "Reads")
				Uses("CRM/API", "Bills")
			})
		})
	})
	names := map[string]string{}
	relationships := map[string]*mdl.Relationship{}
	for _, s := range d.Model.Systems {
		names[s.ID] = s.Name
		for _, r := range s.Relationships {
			relationships[r.ID] = r
		}
		for _, c := range s.Containers {
			names[c.ID] = c.Name
			for _, r := range c.Relationships {
				relationships[r.ID] = r
			}
			for _, cmp := range c.Components {
				names[cmp.ID] = cmp.Name
			}
		}
	}
	call := func(r *mdl.Relationship) string {
		return names[r.SourceID] + " " + r.Description + " " + names[r.DestinationID]
	}
	got := map[string][]string{}
	for _, r := range relationships {
		assert.True(t, slices.IsSorted(r.ImpliedBy), call(r))
		origins := []string{}
		for _, id := range r.ImpliedBy {
			require.Contains(t, relationships, id)
			origins = append(origins, call(relationships[id]))
		}
		slices.Sort(origins)
		got[call(r)] = origins
	}
	both := []string{"Orders Reads Accounts", "Orders Reads Customers"}
	assert.Equal(t, map[string][]string{
		"Orders Reads Customers": {},
		"Orders Reads Accounts":  {},
		"Orders Bills API":       {},
		"Orders Bills CRM":       {"Orders Bills API"},
		"Orders Reads API":       both,
		"Orders Reads CRM":       both,
		"Shop Reads Customers":   {"Orders Reads Customers"},
		"Shop Reads Accounts":    {"Orders Reads Accounts"},
		"Shop Reads API":         both,
		"Shop Reads CRM":         both,
		"Shop Bills API":         {"Orders Bills API"},
		// The design declares this one itself.
		"Shop Bills CRM": {},
	}, got)
}
