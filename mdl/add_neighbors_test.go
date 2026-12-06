package mdl_test

import (
	"testing"

	"github.com/stretchr/testify/assert"

	. "goa.design/model/dsl"
	"goa.design/model/expr"
	"goa.design/model/mdl"
)

// TestAddNeighbors checks the elements and relationships Model emits after
// evaluating the view DSL.
func TestAddNeighbors(t *testing.T) {
	var (
		system                                *expr.SoftwareSystem
		user                                  *expr.Person
		application, database                 *expr.Container
		api, store                            *expr.Component
		server                                *expr.DeploymentNode
		applicationInstance, databaseInstance *expr.ContainerInstance
	)
	design := run(t, func() {
		reporting := SoftwareSystem("Reporting")
		system = SoftwareSystem("Software System", func() {
			database = Container("Database", func() {
				Uses(reporting, "Provides records to")
			})
			application = Container("Application", func() {
				Uses(database, "Reads records from")
				store = Component("Store")
				api = Component("API", func() {
					Uses(store, "Loads records through")
				})
			})
		})
		user = Person("User", func() { Uses(system, "Uses") })
		DeploymentEnvironment("Production", func() {
			server = DeploymentNode("Server", func() {
				applicationInstance = ContainerInstance(application)
				databaseInstance = ContainerInstance(database)
			})
		})

		Views(func() {
			SystemLandscapeView("landscape", func() {
				Add(system)
				AddNeighbors(system)
			})
			SystemContextView(system, "context", func() {
				Add(system)
				AddNeighbors(system)
			})
			ContainerView(system, "containers", func() {
				Add(application)
				AddNeighbors(application)
			})
			ContainerView(system, "application-only", func() {
				Add(application)
			})
			ComponentView(application, "components", func() {
				Add(api)
				AddNeighbors(api)
			})
			DeploymentView(system, "Production", "deployment", func() {
				Add(applicationInstance)
				AddNeighbors(applicationInstance)
			})
		})
	})

	for _, test := range []struct {
		view          *mdl.ViewProps
		elements      []string
		relationships []string
	}{
		{
			view:          design.Views.LandscapeViews[0].ViewProps,
			elements:      []string{system.ID, user.ID},
			relationships: []string{user.Relationships[0].ID},
		},
		{
			view:          design.Views.ContextViews[0].ViewProps,
			elements:      []string{system.ID, user.ID},
			relationships: []string{user.Relationships[0].ID},
		},
		{
			view:          design.Views.ContainerViews[0].ViewProps,
			elements:      []string{application.ID, database.ID},
			relationships: []string{application.Relationships[0].ID},
		},
		{
			view:     design.Views.ContainerViews[1].ViewProps,
			elements: []string{application.ID},
		},
		{
			view:          design.Views.ComponentViews[0].ViewProps,
			elements:      []string{api.ID, store.ID},
			relationships: []string{api.Relationships[0].ID},
		},
		{
			view:          design.Views.DeploymentViews[0].ViewProps,
			elements:      []string{server.ID, applicationInstance.ID, databaseInstance.ID},
			relationships: []string{applicationInstance.Relationships[0].ID},
		},
	} {
		t.Run(test.view.Key, func(t *testing.T) {
			elements := make([]string, 0, len(test.view.ElementViews))
			for _, element := range test.view.ElementViews {
				elements = append(elements, element.ID)
			}
			assert.ElementsMatch(t, test.elements, elements)
			relationships := make([]string, 0, len(test.view.RelationshipViews))
			for _, relationship := range test.view.RelationshipViews {
				relationships = append(relationships, relationship.ID)
			}
			assert.ElementsMatch(t, test.relationships, relationships)
		})
	}
}
