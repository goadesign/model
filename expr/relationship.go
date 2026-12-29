package expr

import (
	"fmt"
	"reflect"
	"strings"
)

type (
	// Relationship describes a uni-directional relationship between two elements.
	Relationship struct {
		// ID identifies the relationship within one evaluation of the
		// design. It is derived from the IDs of the source and destination
		// and from Key when set, from the description otherwise.
		ID string
		// Key is the stable identifier of the relationship set with the Key
		// DSL function, empty if none. Two relationships between the same
		// elements with the same description are distinct when their keys
		// differ.
		Key              string
		Source           *Element
		Description      string
		Technology       string
		InteractionStyle InteractionStyleKind
		Tags             string
		URL              string

		// Properties holds arbitrary name-value pairs set with the Prop DSL
		// function.
		Properties map[string]string

		// Transport is the name of the protocol the source uses to call the
		// destination, for example "grpc" or "http". It is empty when not
		// specified.
		Transport string
		// Calls lists the names of what the source invokes on the
		// destination: its methods, or whatever the transport calls.
		Calls []string
		// Publishes lists the Pulse stream topics on which the source
		// publishes events for the destination.
		Publishes []*StreamTopics
		// Subscribes lists the Pulse stream topics on which the source
		// consumes events that come from the destination.
		Subscribes []*StreamTopics
		// Dispatches lists the Pulse worker pool jobs the source hands to
		// the destination.
		Dispatches []*PoolJobs
		// Processes lists the Pulse worker pool jobs the source runs, which
		// come from the destination.
		Processes []*PoolJobs

		// DestinationPath is used to compute the destination after all DSL has
		// completed execution.
		DestinationPath string

		// Destination is only guaranteed to be initialized after the DSL has
		// been executed. It can be used in validations and finalizers.
		Destination *Element

		// LinkedRelationshipID is the ID of the relationship pointing to the
		// container corresponding to the container instance with this
		// relationship.
		LinkedRelationshipID string

		// ImpliedBy lists the IDs of the relationships of the design that
		// this one summarizes, sorted and each one once. It is set only on
		// the relationships AddImpliedRelationships creates, and never names
		// another one of them. It is empty for a relationship the design
		// declares, also when it is the one that would have been created.
		ImpliedBy []string

		// derivedKey is the key of the relationship this one was duplicated
		// from. It only takes part in computing ID, so that the copies of
		// two keyed relationships with the same description stay distinct.
		derivedKey string
	}

	// StreamTopics names topics of a Pulse event stream.
	StreamTopics struct {
		// Stream is the name of the event stream.
		Stream string
		// Topics lists the topics of the stream, empty means all of them.
		Topics []string
	}

	// PoolJobs names jobs of a Pulse worker pool.
	PoolJobs struct {
		// Pool is the name of the worker pool.
		Pool string
		// Jobs names the kinds of jobs concerned, as the design calls them;
		// empty means all the jobs of the pool.
		Jobs []string
	}

	// InteractionStyleKind is the enum for possible interaction styles.
	InteractionStyleKind int
)

const (
	// InteractionUndefined means no interaction style specified in design.
	InteractionUndefined InteractionStyleKind = iota
	// InteractionSynchronous describes a synchronous interaction.
	InteractionSynchronous
	// InteractionAsynchronous describes an asynchronous interaction.
	InteractionAsynchronous
)

// RelationshipTags lists the tags that are added to all relationships.
var RelationshipTags = []string{"Relationship", "Asynchronous", "Synchronous"}

// EvalName is the qualified name of the expression.
func (r *Relationship) EvalName() string {
	var src, dest = "<unknown source>", "<unknown destination>"
	if r.Source != nil {
		src = r.Source.Name
	}
	if r.Destination != nil {
		dest = r.Destination.Name
	}
	return fmt.Sprintf("relationship %q [%s -> %s]", r.Description, src, dest)
}

// EvalDestination returns the name of the destination for error messages:
// the name of the element when the relationship was given one, the path it
// was given otherwise.
func (r *Relationship) EvalDestination() string {
	if r.Destination != nil {
		return r.Destination.Name
	}
	return r.DestinationPath
}

// Finalize computes the destination and adds the "Relationship" tag.
func (r *Relationship) Finalize() {
	// prefix tags
	if r.InteractionStyle == InteractionAsynchronous {
		r.Tags = mergeTags("Asynchronous", strings.Split(r.Tags, ","))
	}
	r.Tags = mergeTags(RelationshipTags[0], strings.Split(r.Tags, ","))
}

// Dup creates a new relationship with identical description, tags, URL,
// technology and interaction style as r. Dup also creates a new ID for the
// result. The copy has no key of its own: the key of r only keeps the ID of
// the copy distinct from the copies of other relationships between the same
// elements.
func (r *Relationship) Dup(newSrc, newDest *Element) *Relationship {
	dup := &Relationship{
		Source:           newSrc,
		InteractionStyle: r.InteractionStyle,
		Tags:             r.Tags,
		URL:              r.URL,
		Destination:      newDest,
		Description:      r.Description,
		Technology:       r.Technology,
		derivedKey:       r.identityKey(),
	}
	Identify(dup)
	return dup
}

// MergeTags adds the given tags. It skips tags already present in e.Tags.
func (r *Relationship) MergeTags(tags ...string) {
	r.Tags = mergeTags(r.Tags, tags)
}

// Conflict tells how r and other differ when the design declares both and
// they have the same ID, that is the same source, destination and key (or
// description without a key). It returns the empty string when they describe
// the same relationship, which is valid: the same design may be evaluated
// through several packages. A relationship declared a second time with
// another description, or with other properties, calls, events or jobs, is
// a mistake: one of the two would be dropped silently.
//
// Technology, interaction style, tags and URL are not compared: a second
// declaration that differs only by them has always been ignored.
func (r *Relationship) Conflict(other *Relationship) string {
	switch {
	case r.Key != other.Key:
		// Same ID with different keys cannot happen; guard anyway.
		return fmt.Sprintf("it has the ID of the relationship with key %q", r.Key)
	case r.Description != other.Description:
		return fmt.Sprintf("key %q is already used by the relationship with description %q", r.Key, r.Description)
	case r.Transport != other.Transport,
		!reflect.DeepEqual(r.Properties, other.Properties),
		!reflect.DeepEqual(r.Calls, other.Calls),
		!reflect.DeepEqual(r.Publishes, other.Publishes),
		!reflect.DeepEqual(r.Subscribes, other.Subscribes),
		!reflect.DeepEqual(r.Dispatches, other.Dispatches),
		!reflect.DeepEqual(r.Processes, other.Processes):
		return "the same relationship is already declared with different properties, transport, calls, events or jobs: give each a different key"
	}
	return ""
}

// identityKey returns the key that takes part in the relationship ID: the
// relationship's own key, or the key of the relationship it was duplicated
// from.
func (r *Relationship) identityKey() string {
	if r.Key != "" {
		return r.Key
	}
	return r.derivedKey
}
