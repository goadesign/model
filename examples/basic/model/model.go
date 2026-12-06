package design

import . "goa.design/model/dsl"

var _ = Design("Getting Started", "This is a model of my software system.", func() {
	var System = SoftwareSystem("Software System", "My software system.", func() {
		Tag("system")
		Container("Application", "Implements the software system.", "Go")
	})

	Person("User", "A user of my software system.", func() {
		Uses(System, "Uses")
		Tag("person")
	})

	Views(func() {
		SystemContextView(System, "SystemContext", "An example of a System Context diagram.", func() {
			AddAll()
			AutoLayout(RankLeftRight, func() {
				RankSeparation(300)
			})
		})
		ContainerView(System, "Container View", "The software system's containers.", func() {
			AddAll()
			AutoLayout(RankLeftRight)
		})
		Styles(func() {
			ElementStyle("system", func() {
				Background("#1168bd")
				Color("#ffffff")
			})
			ElementStyle("person", func() {
				Background("#08427b")
				Color("#ffffff")
				Shape(ShapePerson)
			})
		})
	})
})
