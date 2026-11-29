// This file defines the DSL that describes what a relationship carries: the
// methods one element calls on another, the events it publishes or consumes
// and the jobs it hands over or runs. Diagrams ignore these details; tools
// that generate code or check a design against its implementation read them
// from the generated JSON.
package dsl

import (
	"go/token"
	"slices"

	"goa.design/goa/v3/eval"
	"goa.design/model/expr"
)

// Transport sets the protocol the source of a relationship uses to call its
// destination.
//
// Transport must appear in Uses, InteractsWith or Delivers.
//
// Transport takes exactly one argument: "grpc", "http" or "mcp".
//
// Example:
//
//	var _ = Design(func() {
//	    SoftwareSystem("Shop", func() {
//	        Container("Gateway", func() {
//	            Uses("Orders", "Places orders", func() {
//	                Transport("grpc")
//	                Calls("create_order", "get_order")
//	            })
//	        })
//	    })
//	})
func Transport(protocol string) {
	r, ok := eval.Current().(*expr.Relationship)
	if !ok {
		eval.IncompatibleDSL()
		return
	}
	switch protocol {
	case expr.TransportGRPC, expr.TransportHTTP, expr.TransportMCP:
		if r.Transport != "" && r.Transport != protocol {
			eval.ReportError("Transport: protocol already set to %q", r.Transport)
			return
		}
		r.Transport = protocol
	default:
		eval.ReportError("Transport: invalid protocol %q, must be %q, %q or %q",
			protocol, expr.TransportGRPC, expr.TransportHTTP, expr.TransportMCP)
	}
}

// Calls lists the methods of the destination that the source of a
// relationship invokes. With the "mcp" transport the names are tool names.
//
// A relationship that lists calls must set its Transport. When the
// destination is a container defined from a Goa service and the transport
// is not "mcp", each name must be a method of that service.
//
// Calls must appear in Uses, InteractsWith or Delivers.
//
// Calls accepts one or more names. It may appear multiple times in the same
// expression in which case the names accumulate.
//
// Example:
//
//	Uses(OrdersContainer, "Places orders", func() {
//	    Transport("grpc")
//	    Calls("create_order", "get_order")
//	})
func Calls(first string, names ...string) {
	r, ok := eval.Current().(*expr.Relationship)
	if !ok {
		eval.IncompatibleDSL()
		return
	}
	for _, name := range append([]string{first}, names...) {
		if name == "" {
			eval.ReportError("Calls: name cannot be empty")
			continue
		}
		if !slices.Contains(r.Calls, name) {
			r.Calls = append(r.Calls, name)
		}
	}
}

// Publishes lists the topics of an event stream owned by the destination of
// a relationship that the source publishes to.
//
// Publishes must appear in Uses, InteractsWith or Delivers.
//
// Publishes takes the name of the stream followed by zero or more topics; no
// topic means all the topics of the stream. It may appear multiple times in
// the same expression: topics given for the same stream accumulate.
//
// Example:
//
//	Uses(EventBus, "Announces placed orders", func() {
//	    Publishes("order_events", "order.placed")
//	})
func Publishes(stream string, topics ...string) {
	if r := streamRelationship("Publishes", stream, topics); r != nil {
		r.Publishes = mergeStreamTopics("Publishes", r.Publishes, stream, topics)
	}
}

// Subscribes lists the topics of an event stream owned by the destination of
// a relationship that the source consumes.
//
// Subscribes must appear in Uses, InteractsWith or Delivers.
//
// Subscribes takes the name of the stream followed by zero or more topics;
// no topic means all the topics of the stream. It may appear multiple times
// in the same expression: topics given for the same stream accumulate.
//
// Example:
//
//	Uses(OrdersContainer, "Reacts to placed orders", func() {
//	    Subscribes("order_events", "order.placed")
//	})
func Subscribes(stream string, topics ...string) {
	if r := streamRelationship("Subscribes", stream, topics); r != nil {
		r.Subscribes = mergeStreamTopics("Subscribes", r.Subscribes, stream, topics)
	}
}

// Dispatches lists the jobs of a worker pool that the source of a
// relationship hands to its destination.
//
// Dispatches must appear in Uses, InteractsWith or Delivers.
//
// Dispatches takes the name of the pool followed by zero or more job types;
// no job type means all the jobs of the pool. It may appear multiple times
// in the same expression: job types given for the same pool accumulate.
//
// Example:
//
//	Uses(RefundsContainer, "Queues refunds", func() {
//	    Dispatches("refund_jobs", "issue_refund")
//	})
func Dispatches(pool string, jobs ...string) {
	if r := poolRelationship("Dispatches", pool, jobs); r != nil {
		r.Dispatches = mergePoolJobs("Dispatches", r.Dispatches, pool, jobs)
	}
}

// Processes lists the jobs of a worker pool that the source of a
// relationship runs.
//
// Processes must appear in Uses, InteractsWith or Delivers.
//
// Processes takes the name of the pool followed by zero or more job types;
// no job type means all the jobs of the pool. It may appear multiple times
// in the same expression: job types given for the same pool accumulate.
//
// Example:
//
//	Uses(JobQueue, "Issues queued refunds", func() {
//	    Processes("refund_jobs", "issue_refund")
//	})
func Processes(pool string, jobs ...string) {
	if r := poolRelationship("Processes", pool, jobs); r != nil {
		r.Processes = mergePoolJobs("Processes", r.Processes, pool, jobs)
	}
}

// ClientPackage names the package that holds the code the source of a
// relationship uses to reach its destination. Code generators that produce
// one client package per relationship use it in place of their default name,
// for example to tell apart two clients of the same destination.
//
// ClientPackage must appear in Uses, InteractsWith or Delivers.
//
// ClientPackage takes exactly one argument: the package name, which must be
// a valid Go package name.
//
// Example:
//
//	Uses(OrdersContainer, "Places orders", func() {
//	    Transport("http")
//	    ClientPackage("ordershttp")
//	})
func ClientPackage(name string) {
	r, ok := eval.Current().(*expr.Relationship)
	if !ok {
		eval.IncompatibleDSL()
		return
	}
	if !token.IsIdentifier(name) || name == "_" {
		eval.ReportError("ClientPackage: %q is not a valid Go package name", name)
		return
	}
	if r.ClientPackage != "" && r.ClientPackage != name {
		eval.ReportError("ClientPackage: name already set to %q", r.ClientPackage)
		return
	}
	r.ClientPackage = name
}

// streamRelationship returns the relationship being defined when the given
// stream and topics are valid arguments for the DSL function fn, and reports
// the problem and returns nil otherwise.
func streamRelationship(fn, stream string, topics []string) *expr.Relationship {
	return namedRelationship(fn, "stream", stream, "topic", topics)
}

// poolRelationship returns the relationship being defined when the given
// pool and jobs are valid arguments for the DSL function fn, and reports the
// problem and returns nil otherwise.
func poolRelationship(fn, pool string, jobs []string) *expr.Relationship {
	return namedRelationship(fn, "pool", pool, "job type", jobs)
}

// namedRelationship returns the relationship being defined when name and
// items are not empty, and reports the problem and returns nil otherwise.
func namedRelationship(fn, what, name, item string, items []string) *expr.Relationship {
	r, ok := eval.Current().(*expr.Relationship)
	if !ok {
		eval.IncompatibleDSL()
		return nil
	}
	if name == "" {
		eval.ReportError("%s: %s name cannot be empty", fn, what)
		return nil
	}
	if slices.Contains(items, "") {
		eval.ReportError("%s: %s cannot be empty", fn, item)
		return nil
	}
	return r
}

// mergeStreamTopics adds the topics of the stream to the list, in the entry
// of that stream if there is one already. Naming topics for a stream that
// was given without any, or the reverse, is reported for the DSL function
// fn: no topic means every topic, so the two cannot both hold.
func mergeStreamTopics(fn string, list []*expr.StreamTopics, stream string, topics []string) []*expr.StreamTopics {
	for _, st := range list {
		if st.Stream == stream {
			if (len(st.Topics) == 0) != (len(topics) == 0) {
				eval.ReportError("%s: stream %q is given both with all its topics and with some of them", fn, stream)
				return list
			}
			st.Topics = mergeNames(st.Topics, topics)
			return list
		}
	}
	return append(list, &expr.StreamTopics{Stream: stream, Topics: mergeNames(nil, topics)})
}

// mergePoolJobs adds the jobs of the pool to the list, in the entry of that
// pool if there is one already. Naming job types for a pool that was given
// without any, or the reverse, is reported for the DSL function fn: no job
// type means every job, so the two cannot both hold.
func mergePoolJobs(fn string, list []*expr.PoolJobs, pool string, jobs []string) []*expr.PoolJobs {
	for _, pj := range list {
		if pj.Pool == pool {
			if (len(pj.Jobs) == 0) != (len(jobs) == 0) {
				eval.ReportError("%s: pool %q is given both with all its jobs and with some of them", fn, pool)
				return list
			}
			pj.Jobs = mergeNames(pj.Jobs, jobs)
			return list
		}
	}
	return append(list, &expr.PoolJobs{Pool: pool, Jobs: mergeNames(nil, jobs)})
}

// mergeNames appends to existing the names it does not already contain.
func mergeNames(existing, names []string) []string {
	for _, name := range names {
		if !slices.Contains(existing, name) {
			existing = append(existing, name)
		}
	}
	return existing
}
