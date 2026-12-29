package mdl

import (
	"bytes"
	"encoding/json"
)

type (
	// Relationship describes a uni-directional relationship between two elements.
	Relationship struct {
		// ID of relationship.
		ID string `json:"id"`
		// Description of relationship if any.
		Description string `json:"description"`
		// Tags attached to relationship as comma separated list if any.
		Tags string `json:"tags,omitempty"`
		// URL where more information can be found.
		URL string `json:"url,omitempty"`
		// SourceID is the ID of the source element.
		SourceID string `json:"sourceId"`
		// DestinationID is ID the destination element.
		DestinationID string `json:"destinationId"`
		// Technology associated with relationship.
		Technology string `json:"technology,omitempty"`
		// InteractionStyle describes whether the interaction is synchronous or
		// asynchronous
		InteractionStyle InteractionStyleKind `json:"interactionStyle"`
		// ID of container-container relationship upon which this container
		// instance-container instance relationship is based.
		LinkedRelationshipID string `json:"linkedRelationshipId,omitempty"`
		// ImpliedBy lists the IDs of the declared relationships this one
		// summarizes, sorted. Only the relationships AddImpliedRelationships
		// creates have it.
		ImpliedBy []string `json:"impliedBy,omitempty"`
		// Key is the stable identifier of the relationship set in the
		// design, if any. It does not change when the description or the
		// names of the source and destination change.
		Key string `json:"key,omitempty"`
		// LegacyIDs lists the IDs the relationship had in earlier versions
		// of the design, if known.
		LegacyIDs []string `json:"legacyIds,omitempty"`
		// Set of arbitrary name-value properties.
		Properties map[string]string `json:"properties,omitempty"`
		// Transport is the name of the protocol the source uses to call the
		// destination, for example "grpc" or "http".
		Transport string `json:"transport,omitempty"`
		// Calls lists what the source invokes on the destination: its
		// methods, or whatever the transport calls.
		Calls []string `json:"calls,omitempty"`
		// Publishes lists the Pulse stream topics on which the source
		// publishes events for the destination.
		Publishes []*StreamTopics `json:"publishes,omitempty"`
		// Subscribes lists the Pulse stream topics on which the source
		// consumes events that come from the destination.
		Subscribes []*StreamTopics `json:"subscribes,omitempty"`
		// Dispatches lists the Pulse worker pool jobs the source hands to
		// the destination.
		Dispatches []*PoolJobs `json:"dispatches,omitempty"`
		// Processes lists the Pulse worker pool jobs the source runs, which
		// come from the destination.
		Processes []*PoolJobs `json:"processes,omitempty"`
	}

	// StreamTopics names topics of a Pulse event stream.
	StreamTopics struct {
		// Stream is the name of the event stream.
		Stream string `json:"stream"`
		// Topics lists the topics of the stream, all of them when empty.
		Topics []string `json:"topics,omitempty"`
	}

	// PoolJobs names jobs of a Pulse worker pool.
	PoolJobs struct {
		// Pool is the name of the worker pool.
		Pool string `json:"pool"`
		// Jobs names the kinds of jobs concerned, as the design calls them;
		// all the jobs of the pool when empty.
		Jobs []string `json:"jobs,omitempty"`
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

// MarshalJSON replaces the constant value with the proper string value.
func (i InteractionStyleKind) MarshalJSON() ([]byte, error) {
	buf := bytes.NewBufferString(`"`)
	switch i {
	case InteractionSynchronous:
		buf.WriteString("Synchronous")
	case InteractionAsynchronous:
		buf.WriteString("Asynchronous")
	case InteractionUndefined:
		buf.WriteString("Undefined")
	}
	buf.WriteString(`"`)
	return buf.Bytes(), nil
}

// UnmarshalJSON sets the constant from its JSON representation.
func (i *InteractionStyleKind) UnmarshalJSON(data []byte) error {
	var val string
	if err := json.Unmarshal(data, &val); err != nil {
		return err
	}
	switch val {
	case "Synchronous":
		*i = InteractionSynchronous
	case "Asynchronous":
		*i = InteractionAsynchronous
	case "Undefined":
		*i = InteractionUndefined
	}
	return nil
}
