// This file holds the rules that give elements and relationships their
// identifiers: the ID computed from names, the stable key set in the design,
// and the IDs an element or relationship used to have before it was renamed
// or given a key.
package expr

import (
	"fmt"
	"slices"

	"goa.design/goa/v3/eval"
	goaexpr "goa.design/goa/v3/expr"
)

// keySeparator separates the key from the endpoints in the text hashed into
// the ID of a keyed relationship. It cannot appear in a description, so a
// keyed relationship never gets the ID of an unkeyed one.
const keySeparator = "\x00"

// LegacyIDs returns the IDs the given element or relationship had in earlier
// versions of the design, in a stable order and without its current ID:
//
//   - the IDs computed from the names listed with PreviousNames,
//   - the IDs computed from the legacy IDs of its parents (or, for a
//     relationship, of its source and destination),
//   - for a relationship with a key, the ID it had before the key was set.
//
// Tools that save data by ID (diagram layouts for example) use them to find
// the data saved under an older ID. LegacyIDs must be called after the DSL
// has run. It returns nil for values that are not elements or relationships.
func LegacyIDs(element any) []string {
	var current string
	switch e := element.(type) {
	case *Relationship:
		current = e.ID
	case ElementHolder:
		current = e.GetElement().ID
	default:
		return nil
	}
	var legacy []string
	for _, id := range knownIDs(element) {
		if id != current && !slices.Contains(legacy, id) {
			legacy = append(legacy, id)
		}
	}
	return legacy
}

// knownIDs returns every ID the element or relationship has or had: the
// current ID first, then the IDs obtained by replacing its name with each
// previous name and the IDs of its parents with each of their known IDs.
// The result may contain duplicates.
func knownIDs(element any) []string {
	switch e := element.(type) {
	case *Person:
		return idsOf("", e.Element)
	case *SoftwareSystem:
		return idsOf("", e.Element)
	case *Container:
		var ids []string
		for _, sys := range knownIDs(e.System) {
			ids = append(ids, idsOf(sys+":", e.Element)...)
		}
		return ids
	case *Component:
		var ids []string
		for _, c := range knownIDs(e.Container) {
			ids = append(ids, idsOf(c+":", e.Element)...)
		}
		return ids
	case *DeploymentNode:
		var ids []string
		for _, prefix := range deploymentPrefixes(e) {
			ids = append(ids, idsOf(prefix, e.Element)...)
		}
		return ids
	case *InfrastructureNode:
		var ids []string
		for _, parent := range knownIDs(e.Parent) {
			ids = append(ids, idsOf(e.Environment+":"+parent+":", e.Element)...)
		}
		return ids
	case *ContainerInstance:
		containers := []string{e.ContainerID}
		if c, ok := Registry[e.ContainerID].(*Container); ok {
			containers = knownIDs(c)
		}
		var ids []string
		for _, parent := range knownIDs(e.Parent) {
			for _, c := range containers {
				ids = append(ids, idify(e.Environment+":"+parent+":"+c))
			}
		}
		return ids
	case *Relationship:
		return relationshipIDs(e)
	}
	return nil
}

// idsOf returns the IDs of an element whose ID is the hash of prefix followed
// by its name: the one for its current name, then one for each previous name.
func idsOf(prefix string, e *Element) []string {
	ids := make([]string, 0, 1+len(e.PreviousNames))
	ids = append(ids, idify(prefix+e.Name))
	for _, name := range e.PreviousNames {
		ids = append(ids, idify(prefix+name))
	}
	return ids
}

// deploymentPrefixes returns the texts that can precede the name of the given
// deployment node in the text hashed into its ID: the environment followed by
// the IDs of its ancestors from the closest to the root, using for each
// ancestor every ID it has or had.
func deploymentPrefixes(d *DeploymentNode) []string {
	prefixes := []string{"dn:" + d.Environment + ":"}
	for parent := d.Parent; parent != nil; parent = parent.Parent {
		var next []string
		for _, prefix := range prefixes {
			for _, id := range knownIDs(parent) {
				next = append(next, prefix+id+":")
			}
		}
		prefixes = next
	}
	return prefixes
}

// relationshipIDs returns every ID the relationship has or had: one for each
// known ID of its source and destination, computed with its key and, when it
// has a key, also with its description as it was before the key was set.
func relationshipIDs(r *Relationship) []string {
	sources := []string{r.Source.ID}
	if src, ok := Registry[r.Source.ID]; ok {
		sources = knownIDs(src)
	}
	// The ID of a relationship whose destination was given as a path is
	// computed from that path, see Identify.
	destinations := []string{r.DestinationPath}
	if r.DestinationPath == "" && r.Destination != nil {
		destinations = []string{r.Destination.ID}
		if dest, ok := Registry[r.Destination.ID]; ok {
			destinations = knownIDs(dest)
		}
	}
	key := r.identityKey()
	var ids []string
	for _, src := range sources {
		for _, dest := range destinations {
			ids = append(ids, relationshipID(src, dest, r.Description, key))
		}
	}
	if key != "" {
		for _, src := range sources {
			for _, dest := range destinations {
				ids = append(ids, relationshipID(src, dest, r.Description, ""))
			}
		}
	}
	return ids
}

// relationshipID computes the ID of a relationship between the elements with
// the given source ID and destination (an ID or a path). The ID depends on
// the key when there is one, so that the description can change and several
// relationships can share a description, and on the description otherwise.
func relationshipID(source, destination, description, key string) string {
	if key != "" {
		return idify(source + ":" + destination + keySeparator + key)
	}
	return idify(source + ":" + destination + ":" + description)
}

// validateKeys makes sure each key identifies exactly one element or
// relationship of the model. A key set in the design that is already in use,
// or that equals the ID of another element or relationship, is reported in
// verr. A derived key that is already in use is removed instead: its element
// simply has no key, as before keys existed.
func (m *Model) validateKeys(verr *eval.ValidationErrors) {
	type keyed struct {
		expr     eval.Expression
		key      *string
		implicit *bool
	}
	var all []keyed
	add := func(e eval.Expression, el *Element) {
		if el.Key != "" {
			all = append(all, keyed{expr: e, key: &el.Key, implicit: &el.KeyImplicit})
		}
	}
	for _, p := range m.People {
		add(p, p.Element)
	}
	for _, s := range m.Systems {
		add(s, s.Element)
		for _, c := range s.Containers {
			add(c, c.Element)
			for _, cmp := range c.Components {
				add(cmp, cmp.Element)
			}
		}
	}
	var walk func(nodes []*DeploymentNode)
	walk = func(nodes []*DeploymentNode) {
		for _, n := range nodes {
			add(n, n.Element)
			walk(n.Children)
		}
	}
	walk(m.DeploymentNodes)
	explicit := false
	IterateRelationships(func(r *Relationship) {
		if r.Key != "" {
			all = append(all, keyed{expr: r, key: &r.Key, implicit: &explicit})
		}
	})

	owners := make(map[string]eval.Expression)
	for _, k := range all {
		if *k.implicit {
			continue
		}
		if owner, ok := owners[*k.key]; ok {
			verr.Add(k.expr, "key %q is already used by %s", *k.key, owner.EvalName())
			continue
		}
		// Tools address an element by its key, or by its ID when it has no
		// key: a key equal to the ID of something else would be ambiguous.
		if other, ok := Registry[*k.key].(eval.Expression); ok && other != k.expr {
			verr.Add(k.expr, "key %q is the ID of %s", *k.key, other.EvalName())
			continue
		}
		owners[*k.key] = k.expr
	}
	implicit := make(map[string]int)
	for _, k := range all {
		if *k.implicit {
			implicit[*k.key]++
		}
	}
	for _, k := range all {
		if !*k.implicit {
			continue
		}
		_, taken := owners[*k.key]
		other, isID := Registry[*k.key].(eval.Expression)
		if taken || implicit[*k.key] > 1 || isID && other != k.expr {
			*k.key = ""
			*k.implicit = false
		}
	}
}

// validateCalls makes sure the methods a relationship calls exist when its
// destination is a container defined from a Goa service and the calls are
// made with gRPC or HTTP. Tools called with MCP are not checked because the
// Goa design does not list them. validateCalls must run after the
// destinations of all relationships have been resolved.
func validateCalls(verr *eval.ValidationErrors) {
	IterateRelationships(func(r *Relationship) {
		if len(r.Calls) == 0 || r.Transport == TransportMCP || r.Destination == nil {
			return
		}
		c, ok := Registry[r.Destination.ID].(*Container)
		if !ok || c.ServiceName == "" {
			return
		}
		svc := goaexpr.Root.Service(c.ServiceName)
		if svc == nil {
			return
		}
		for _, name := range r.Calls {
			if svc.Method(name) == nil {
				verr.AddError(r, fmt.Errorf("calls method %q which service %q does not define", name, svc.Name))
			}
		}
	})
}
