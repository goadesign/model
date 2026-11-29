// This file defines the DSL that describes what a relationship carries: the
// methods one element calls on another, the events it publishes or consumes
// and the jobs it hands over or runs. Diagrams ignore these details; tools
// that document a design, generate code from it or check it against its
// implementation read them from the generated JSON.
//
// Publishes, Subscribes, Dispatches and Processes use the vocabulary of
// Pulse (https://github.com/goadesign/pulse), the Goa library for event
// streams and worker pools: a stream carries events under topics, and a pool
// hands jobs to workers. In all four the source of the
// relationship is the element that publishes, consumes, hands over or runs,
// and the destination is the element the events or jobs go to or come from.
package dsl

import (
	"slices"
	"strings"
	"unicode"

	"goa.design/goa/v3/eval"
	"goa.design/model/expr"
)

// Transport names the protocol the source of a relationship uses to call its
// destination, for tools that read the design: "grpc", "http", "mcp", "amqp"
// and so on. The technology given to Uses remains the text shown on
// diagrams.
//
// Transport must appear in Uses, InteractsWith or Delivers.
//
// Transport takes exactly one argument: the protocol name, which cannot be
// empty or contain spaces.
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
	if protocol == "" || strings.ContainsFunc(protocol, unicode.IsSpace) {
		eval.ReportError("Transport: protocol %q cannot be empty or contain spaces", protocol)
		return
	}
	if r.Transport != "" && r.Transport != protocol {
		eval.ReportError("Transport: protocol already set to %q", r.Transport)
		return
	}
	r.Transport = protocol
}

// Calls lists what the source of a relationship invokes on its destination:
// the names of its methods, or of whatever the transport calls (the tools of
// an MCP server for example).
//
// When the destination is a container defined from a Goa service and the
// relationship names no transport, or names "grpc" or "http", each name must
// be a method of that service. With any other transport the names are not
// checked.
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

// Publishes lists the topics of a Pulse event stream on which the source of
// a relationship publishes events for its destination.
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

// Subscribes lists the topics of a Pulse event stream on which the source
// of a relationship consumes events that come from its destination.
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

// Dispatches lists the jobs of a Pulse worker pool that the source of a
// relationship hands to its destination.
//
// Dispatches must appear in Uses, InteractsWith or Delivers.
//
// Dispatches takes the name of the pool followed by zero or more names for
// the kinds of jobs concerned; no name means all the jobs of the pool. The
// names are the design's own: Pulse itself knows a job by its key and
// payload. Dispatches may appear multiple times in the same expression: names
// given for the same pool accumulate.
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

// Processes lists the jobs of a Pulse worker pool that the source of a
// relationship runs, and that come from its destination.
//
// Processes must appear in Uses, InteractsWith or Delivers.
//
// Processes takes the name of the pool followed by zero or more names for
// the kinds of jobs concerned; no name means all the jobs of the pool. The
// names are the design's own: Pulse itself knows a job by its key and
// payload. Processes may appear multiple times in the same expression: names
// given for the same pool accumulate.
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
	return namedRelationship(fn, "pool", pool, "job name", jobs)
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
// pool if there is one already. Naming jobs for a pool that was given
// without any, or the reverse, is reported for the DSL function fn: no name
// means every job, so the two cannot both hold.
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
