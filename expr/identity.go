// This file holds the rules that give elements and relationships their
// identifiers: the ID computed from names, the stable key set in the design,
// and the IDs an element or relationship used to have before it was renamed
// or given a key.
package expr

import (
	"fmt"
	"slices"
	"strings"
	"unicode"

	"goa.design/goa/v3/eval"
	goaexpr "goa.design/goa/v3/expr"
)

const (
	// keySeparator separates the key from the endpoints in the text hashed
	// into the ID of a keyed relationship. It cannot appear in a
	// description, so a keyed relationship never gets the ID of an unkeyed
	// one.
	keySeparator = "\x00"

	// layoutEdgePrefix starts the name of the entry that holds the bend
	// points of a relationship in a saved diagram layout. The name of a node
	// entry is the key of the node, or its ID when it has no key.
	layoutEdgePrefix = "e-"

	// layoutDeletedSuffix ends the name of the entry that records that the
	// bend points of a relationship were removed, after the relationship's
	// own entry name.
	layoutDeletedSuffix = "-deleted"
)

// KeyFormatError tells why the given text cannot be a key, the empty string
// if it can. A key cannot be empty, start or end with a space, or contain
// control characters: it is shown to people and used as a name in saved
// files.
func KeyFormatError(key string) string {
	switch {
	case key == "":
		return "key cannot be empty"
	case strings.TrimSpace(key) != key:
		return fmt.Sprintf("key %q cannot start or end with a space", key)
	case strings.ContainsFunc(key, unicode.IsControl):
		return fmt.Sprintf("key %q cannot contain control characters", key)
	}
	return ""
}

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
	names := namesOf(e)
	ids := make([]string, len(names))
	for i, name := range names {
		ids[i] = idify(prefix + name)
	}
	return ids
}

// namesOf returns the current name of the element followed by its previous
// names.
func namesOf(e *Element) []string {
	return append([]string{e.Name}, e.PreviousNames...)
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
// known ID of its source and each known form of its destination, computed
// with its key and, when it has a key, also with its description as it was
// before the key was set.
func relationshipIDs(r *Relationship) []string {
	sources := []string{r.Source.ID}
	if src, ok := Registry[r.Source.ID]; ok {
		sources = knownIDs(src)
	}
	destinations := relationshipDestinations(r)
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

// relationshipDestinations returns the texts that stand or stood for the
// destination in the text hashed into the ID of the relationship, the
// current one first. A relationship whose destination was given as an
// element is hashed with the ID of that element; one whose destination was
// given as a path is hashed with the path as written (see Identify), so its
// earlier forms are the same path with the earlier names of the destination
// and of the parents the path names.
func relationshipDestinations(r *Relationship) []string {
	var dest ElementHolder
	if r.Destination != nil {
		dest, _ = Registry[r.Destination.ID].(ElementHolder)
	}
	if r.DestinationPath == "" {
		switch {
		case dest != nil:
			return knownIDs(dest)
		case r.Destination != nil:
			return []string{r.Destination.ID}
		}
		return []string{""}
	}
	if dest == nil {
		return []string{r.DestinationPath}
	}
	// Walk the path from its last segment, the destination itself, up
	// through as many parents as the path has segments.
	segments := strings.Count(r.DestinationPath, "/") + 1
	paths := []string{""}
	for holder := dest; holder != nil && segments > 0; holder, segments = Parent(holder), segments-1 {
		var next []string
		for _, name := range namesOf(holder.GetElement()) {
			for _, rest := range paths {
				if rest == "" {
					next = append(next, name)
				} else {
					next = append(next, name+"/"+rest)
				}
			}
		}
		paths = next
	}
	// The path as written comes first even if it differs from the names
	// above, which only happens for a path that could not be resolved.
	return append([]string{r.DestinationPath}, paths...)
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

// validateCalls makes sure the methods a relationship calls exist when its
// destination is a container defined from a Goa service. The names are
// methods when the relationship names no transport or one Goa serves
// methods with, gRPC or HTTP. With any other transport they are whatever
// that transport calls, which the Goa design does not list, and they are
// not checked. validateCalls must run after the destinations of all
// relationships have been resolved.
func validateCalls(verr *eval.ValidationErrors) {
	IterateRelationships(func(r *Relationship) {
		if len(r.Calls) == 0 || r.Destination == nil {
			return
		}
		if !callsMethods(r.Transport) {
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

// callsMethods reports whether the names a relationship with the given
// transport calls are methods of its destination: they are when it names no
// transport, or one a Goa service serves its methods with, whatever the
// letter case.
func callsMethods(transport string) bool {
	return transport == "" || strings.EqualFold(transport, "grpc") || strings.EqualFold(transport, "http")
}

// validateKeys makes sure each key identifies exactly one element or
// relationship of the model, and names exactly one entry of a saved layout.
// A key is reported in verr when it is already in use, when it equals the ID
// of another element or relationship, or when the layout entry it names is
// also the entry of a relationship.
func (m *Model) validateKeys(verr *eval.ValidationErrors) {
	type keyed struct {
		expr eval.Expression
		key  string
	}
	var all []keyed
	add := func(e eval.Expression, el *Element) {
		if el.Key != "" {
			all = append(all, keyed{expr: e, key: el.Key})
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
			for _, inf := range n.InfrastructureNodes {
				add(inf, inf.Element)
			}
			walk(n.Children)
		}
	}
	walk(m.DeploymentNodes)
	// edgeEntries holds, by name, the relationship each layout entry of a
	// relationship belongs to.
	edgeEntries := make(map[string]*Relationship)
	IterateRelationships(func(r *Relationship) {
		if r.Key != "" {
			all = append(all, keyed{expr: r, key: r.Key})
		}
		token := r.Key
		if token == "" {
			token = r.ID
		}
		for _, name := range []string{layoutEdgePrefix + token, layoutEdgePrefix + token + layoutDeletedSuffix} {
			if other, ok := edgeEntries[name]; ok && other != r {
				verr.Add(r, "key %q is ambiguous in saved layouts with %s, whose entries have the same names", r.Key, other.EvalName())
				continue
			}
			edgeEntries[name] = r
		}
	})

	owners := make(map[string]eval.Expression)
	for _, k := range all {
		if owner, ok := owners[k.key]; ok {
			verr.Add(k.expr, "key %q is already used by %s", k.key, owner.EvalName())
			continue
		}
		// Tools address an element by its key, or by its ID when it has no
		// key: a key equal to the ID of something else would be ambiguous.
		if other, ok := Registry[k.key].(eval.Expression); ok && other != k.expr {
			verr.Add(k.expr, "key %q is the ID of %s", k.key, other.EvalName())
			continue
		}
		if _, isRelationship := k.expr.(*Relationship); !isRelationship {
			if r, ok := edgeEntries[k.key]; ok {
				verr.Add(k.expr, "key %q is ambiguous in saved layouts with the entry of %s", k.key, r.EvalName())
				continue
			}
		}
		owners[k.key] = k.expr
	}
}
