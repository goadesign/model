package stz

import (
	"encoding/json"
	"sort"

	"goa.design/model/mdl"
)

type (
	// WorkspaceLayout describes the view layouts of a workspace. The layout
	// information includes element positions and relationship styles and
	// vertices and is indexed by view keys.
	WorkspaceLayout map[string]*ViewLayout

	// ViewLayout contains the layout information for a given view.
	ViewLayout struct {
		Elements      []*mdl.ElementView      `json:"elements,omitempty"`
		Relationships []*mdl.RelationshipView `json:"relationships,omitempty"`
	}

	// for json.Marshal, see ViewLayout.MarshalJSON
	_layout ViewLayout
)

// Layout returns the workspace layout. It makes sure to only return relevant
// data. That is the entries in the layout all have at least one non-default
// field value (X or Y not 0 for elements, position not 0 or routing not
// undefined or vertices exist for relationships).
func (w *Workspace) Layout() WorkspaceLayout {
	if w.Views == nil {
		return nil
	}
	layout := make(map[string]*ViewLayout)
	for _, v := range allViews(w.Views) {
		var evs []*mdl.ElementView
		for _, ev := range v.ElementViews {
			if ev.X != nil && *ev.X != 0 || ev.Y != nil && *ev.Y != 0 {
				evs = append(evs, ev)
			}
		}
		var rvs []*mdl.RelationshipView
		for _, rv := range v.RelationshipViews {
			if rv.Position != nil || rv.Routing != mdl.RoutingUndefined || len(rv.Vertices) > 0 {
				rvs = append(rvs, rv)
			}
		}
		if len(evs) > 0 || len(rvs) > 0 {
			layout[v.Key] = &ViewLayout{
				Elements:      evs,
				Relationships: rvs,
			}
		}
	}
	return layout
}

// ApplyLayout merges the layout into the views of w. A relationship use
// matches by ID and order. A single saved bend can follow a renumbered
// relationship when the view shows it once.
func (w *Workspace) ApplyLayout(layout WorkspaceLayout) {
	for _, v := range allViews(w.Views) {
		if vl, ok := layout[v.Key]; ok {
			for _, el := range v.ElementViews {
				for _, vle := range vl.Elements {
					if el.ID == vle.ID {
						el.X = vle.X
						el.Y = vle.Y
						break
					}
				}
			}
			applyRelationshipLayout(v.RelationshipViews, vl.Relationships)
		}
	}
}

// applyRelationshipLayout prefers the unique match for the current order.
// When both the view and layout contain one use, the ID alone can match it
// across renumbering. Structurizr cannot name different uses at the same order.
func applyRelationshipLayout(current, saved []*mdl.RelationshipView) {
	type use struct{ id, order string }
	byID := make(map[string]int)
	byOrder := make(map[use]int)
	for _, link := range current {
		byID[link.ID]++
		byOrder[use{link.ID, link.Order}]++
	}
	savedByID := make(map[string][]*mdl.RelationshipView)
	savedByOrder := make(map[use][]*mdl.RelationshipView)
	for _, link := range saved {
		slot := use{link.ID, link.Order}
		savedByID[link.ID] = append(savedByID[link.ID], link)
		savedByOrder[slot] = append(savedByOrder[slot], link)
	}
	for _, link := range current {
		slot := use{link.ID, link.Order}
		if byOrder[slot] != 1 || (slot.order == "" && byID[link.ID] != 1) {
			continue
		}
		matches := savedByOrder[slot]
		if len(matches) != 1 && byID[link.ID] == 1 {
			matches = savedByID[link.ID]
		}
		if len(matches) == 1 {
			layout := matches[0]
			link.Vertices = layout.Vertices
			link.Routing = layout.Routing
			link.Position = layout.Position
		}
	}
}

// MergeLayout merges the layout of elements and relationships in the views of
// remote into the views of w. The merge algorithm matches elements by name and
// relationships by matching source, destination and description (i.e. IDs don't
// have to be identical).
func (w *Workspace) MergeLayout(remote *Workspace) {
	if remote.Views == nil {
		return
	}
	if w.Views == nil {
		w.Views = remote.Views
		return
	}
	wl := remote.Layout()
	idmap := buildIDMap(remote, w)
	for _, m := range wl {
		for _, el := range m.Elements {
			if mapped, ok := idmap[el.ID]; ok {
				el.ID = mapped
			}
		}
		for _, rl := range m.Relationships {
			if mapped, ok := idmap[rl.ID]; ok {
				rl.ID = mapped
			}
		}
	}
	w.ApplyLayout(wl)
}

// MarshalJSON guarantees the order of elements in generated JSON arrays that
// correspond to sets.
func (l *ViewLayout) MarshalJSON() ([]byte, error) {
	sort.Slice(l.Elements, func(i, j int) bool { return l.Elements[i].ID < l.Elements[j].ID })
	sort.SliceStable(l.Relationships, func(i, j int) bool { return l.Relationships[i].ID < l.Relationships[j].ID })
	ll := _layout(*l)
	return json.Marshal(&ll)
}

// buildIDMap returns a map that indexes the IDs of elements and relationships
// of remote with the IDs of matching elements and relationships of local. Two
// elements match if they have the same name in their scope (model for software
// systems, software system for containers and container for components). Two
// relationships match if they have matching source and destination and
// identical description.
func buildIDMap(remote, local *Workspace) map[string]string {
	if remote.Model == nil || local.Model == nil {
		return nil
	}
	idmap := make(map[string]string)
	rm, lm := remote.Model, local.Model

	// Compute element ID mappings.
	for _, rp := range rm.People {
		for _, lp := range lm.People {
			if rp.Name == lp.Name {
				idmap[lp.ID] = rp.ID
				break
			}
		}
	}
	for _, rs := range rm.Systems {
		for _, ls := range lm.Systems {
			if rs.Name != ls.Name {
				continue
			}
			idmap[ls.ID] = rs.ID
			for _, rc := range rs.Containers {
				for _, lc := range ls.Containers {
					if rc.Name != lc.Name {
						continue
					}
					idmap[lc.ID] = rc.ID
					for _, rcmp := range rc.Components {
						for _, lcmp := range lc.Components {
							if rcmp.Name != lcmp.Name {
								continue
							}
							idmap[lcmp.ID] = rcmp.ID
							break
						}
					}
					break
				}
			}
			break
		}
	}

	// Now compute relationship ID mappings using element mappings.
	for _, rp := range rm.People {
		for _, lp := range lm.People {
			if rp.Name == lp.Name {
				buildRelationshipIDMap(rp.Relationships, lp.Relationships, idmap)
				break
			}
		}
	}
	for _, rs := range rm.Systems {
		for _, ls := range lm.Systems {
			if rs.Name != ls.Name {
				continue
			}
			buildRelationshipIDMap(rs.Relationships, ls.Relationships, idmap)
			for _, rc := range rs.Containers {
				for _, lc := range ls.Containers {
					if rc.Name != lc.Name {
						continue
					}
					buildRelationshipIDMap(rc.Relationships, lc.Relationships, idmap)
					for _, rcmp := range rc.Components {
						for _, lcmp := range lc.Components {
							if rcmp.Name != lcmp.Name {
								continue
							}
							buildRelationshipIDMap(rcmp.Relationships, lcmp.Relationships, idmap)
							break
						}
					}
					break
				}
			}
			break
		}
	}
	return idmap
}

func buildRelationshipIDMap(remote, local []*mdl.Relationship, idmap map[string]string) {
	for _, lrel := range local {
		srcID := lrel.SourceID
		if mapped, ok := idmap[srcID]; ok {
			srcID = mapped
		}
		destID := lrel.DestinationID
		if mapped, ok := idmap[destID]; ok {
			destID = mapped
		}
		for _, rrel := range remote {
			if rrel.SourceID == srcID && rrel.DestinationID == destID && rrel.Description == lrel.Description {
				idmap[lrel.ID] = rrel.ID
				break
			}
		}
	}
}

// allViews returns all the views in a single slice.
func allViews(vs *Views) (vps []*mdl.ViewProps) {
	for _, lv := range vs.LandscapeViews {
		vps = append(vps, lv.ViewProps)
	}
	for _, cv := range vs.ContextViews {
		vps = append(vps, cv.ViewProps)
	}
	for _, cv := range vs.ContainerViews {
		vps = append(vps, cv.ViewProps)
	}
	for _, cv := range vs.ComponentViews {
		vps = append(vps, cv.ViewProps)
	}
	for _, dv := range vs.DynamicViews {
		vps = append(vps, dv.ViewProps)
	}
	for _, dv := range vs.DeploymentViews {
		vps = append(vps, dv.ViewProps)
	}
	return
}
