package stz

import (
	"goa.design/goa/v3/eval"
	"goa.design/model/expr"
	"goa.design/model/mdl"
)

// RunDSL runs the DSL defined in a global variable and returns the corresponding
// Structurize workspace.
func RunDSL() (*Workspace, error) {
	if err := eval.RunDSL(); err != nil {
		return nil, err
	}
	return WorkspaceFromDesign(expr.Root), nil
}

// WorkspaceFromDesign returns a Structurizr workspace initialized from the
// given design. The workspace holds what the Structurizr JSON schema defines:
// the fields model adds to its own JSON (keys, earlier IDs, Goa service names
// and what relationships call and carry) are left out.
func WorkspaceFromDesign(d *expr.Design) *Workspace {
	design := mdl.ModelizeDesign(d)
	structurizrOnly(design.Model)
	v := design.Views
	// Structurizr dynamic views contain ordered relationship uses. The
	// notes in Model sequences have no corresponding workspace field.
	for _, dynamic := range v.DynamicViews {
		dynamic.Notes = nil
	}

	return &Workspace{
		Name:        d.Name,
		Description: d.Description,
		Version:     d.Version,
		Model:       design.Model,
		Views: &Views{
			LandscapeViews:  v.LandscapeViews,
			ContextViews:    v.ContextViews,
			ContainerViews:  v.ContainerViews,
			ComponentViews:  v.ComponentViews,
			DynamicViews:    v.DynamicViews,
			DeploymentViews: v.DeploymentViews,
			FilteredViews:   v.FilteredViews,
			Configuration:   &Configuration{Styles: v.Styles},
		},
	}
}

// structurizrOnly clears the fields of the model that the Structurizr JSON
// schema does not define, so that they are not written.
func structurizrOnly(m *mdl.Model) {
	relationships := func(rels []*mdl.Relationship) {
		for _, r := range rels {
			r.Key, r.LegacyIDs, r.ImpliedBy = "", nil, nil
			r.Transport, r.Calls = "", nil
			r.Publishes, r.Subscribes, r.Dispatches, r.Processes = nil, nil, nil, nil
		}
	}
	for _, p := range m.People {
		p.Key, p.LegacyIDs = "", nil
		relationships(p.Relationships)
	}
	for _, s := range m.Systems {
		s.Key, s.LegacyIDs = "", nil
		relationships(s.Relationships)
		for _, c := range s.Containers {
			c.Key, c.LegacyIDs, c.ServiceName = "", nil, ""
			relationships(c.Relationships)
			for _, cmp := range c.Components {
				cmp.Key, cmp.LegacyIDs = "", nil
				relationships(cmp.Relationships)
			}
		}
	}
	var nodes func(ns []*mdl.DeploymentNode)
	nodes = func(ns []*mdl.DeploymentNode) {
		for _, n := range ns {
			n.Key, n.LegacyIDs = "", nil
			relationships(n.Relationships)
			for _, inf := range n.InfrastructureNodes {
				inf.Key, inf.LegacyIDs = "", nil
				relationships(inf.Relationships)
			}
			for _, ci := range n.ContainerInstances {
				ci.LegacyIDs = nil
				relationships(ci.Relationships)
			}
			nodes(n.Children)
		}
	}
	nodes(m.DeploymentNodes)
}
