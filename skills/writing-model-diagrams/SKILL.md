---
name: writing-model-diagrams
description: Authors and reviews C4 diagrams using goa.design/model and the mdl CLI. Use when editing model.go, views.go, landscape, context, container, component, dynamic, sequence, or deployment views, relationships, boundaries, automatic layout, and generated SVG diagrams. For positions, routes, or saved layouts in the visual editor, use arranging-model-diagrams.
---

# Writing Model diagrams

Produce diagrams whose source model is architecturally true and whose rendered
views communicate that model without ambiguous ownership. Use
`arranging-model-diagrams` when a reviewed view needs an intentional saved
arrangement.

## Prioritize truth, readability, then polish

Use this order when design goals conflict:

1. Represent the real ownership, dependencies, directions, and runtime
   behavior.
2. Make that reality readable through the right abstraction level, focused
   views, deliberate layout, and clear labels.
3. Improve visual balance and polish without changing or hiding architectural
   meaning.

Never omit, reverse, reparent, or relabel architecture merely to make a diagram
look cleaner. When a truthful view is hard to read, check its scope and try the
layout controls. Split it into focused views when one drawing cannot answer
the whole question clearly. Keep the main view representative of the system.

## Workflow

1. Read the model definitions, the affected view, and imported model packages.
2. State the one question the view answers and the expected elements,
   relationships, and boundaries.
3. Identify the owner of every element and the source-model relationship for
   every intended edge.
4. Choose the C4 view level that answers the question.
5. Preserve published view keys unless the requested change intentionally
   renames or removes an output.
6. Edit Model DSL source. Do not edit generated SVG or JSON output directly.
7. Regenerate every affected view.
8. Inspect the rendered diagram, not only the compiling DSL.

## Preserve ownership

- A `SoftwareSystem` owns the `Container` elements declared inside it.
- A `Container` owns the `Component` elements declared inside it.
- `Add`, `AddDefault`, `AddAll`, and imported packages change view membership;
  they do not change element ownership.
- A deployment node may contain infrastructure nodes, child deployment nodes,
  and container instances. A container instance represents deployment of its
  referenced container; it does not transfer software ownership.
- Do not redefine or reparent an element to make a layout easier. Correct the
  model first, then select and arrange the view.
- A view cannot create a relationship absent from the source model. Do not
  invent or reverse an edge to complete a desired narrative; report or correct
  the model contract when evidence supports that change.
- When a repository inventory reports a missing service or element, verify its
  ownership and typed callers before adding it. Model the real container and
  relationships; do not add a name-only placeholder merely to satisfy a check.

## Verify Goa service coverage

For repositories whose services are defined by a Goa system design, use the
Goa model validator as the service-inventory contract:

- Verify the system design calls
  `goa.design/plugins/v3/model/dsl.Model(<model package>, <system name>)`.
  A `goa.design/model` dependency or an MDL model package alone does not enable
  this validation.
- Map every Goa service to its owned model container. Use `ModelContainer` when
  a human-readable container name does not exactly match the plugin's naming
  format; do not rename model elements or rely on fuzzy string matching.
- Use `ModelNone` only when the Goa service is deliberately outside the
  architecture model's scope, and document why. Never use it merely to make
  generation pass.
- Use `ModelComplete` only when every in-scope model container must correspond
  to a Goa service. Omit it when the model intentionally includes workers,
  infrastructure, data stores, or other containers that are not Goa services.
- Run the repository's Goa generation or model-validation command after model
  changes. MDL rendering does not execute the Goa service-to-container check.
- Treat plugin failures as architecture drift. Verify the service's ownership
  and behavior, add or correct the real container, and then add the explicit
  service mapping.

Service coverage and view membership are separate. Every owned service must be
present in the source model, and the published view set should make each
architecturally relevant service visible in at least one purposeful view. Do
not force every service into every view or create an inventory-only diagram;
split the architecture into focused views and use documentation or a generated
catalog for exhaustive inventory.

## Enforce truthful boundaries

Treat a rendered boundary as an ownership statement.

- System boundaries must not overlap other system boundaries.
- A system boundary may contain only containers and descendants owned by that
  software system.
- Container boundaries must not overlap other container boundaries.
- A container boundary may contain only components owned by that container.
- A sibling container stays outside another container's boundary, even when
  both belong to the same software system.
- A person, external software system, external container, infrastructure node,
  or any other element not owned by a boundary stays outside that boundary.
- Nested boundaries must follow the model hierarchy: container inside its
  owning system and component inside its owning container.
- Relationships may cross boundaries; their endpoints may not be moved across
  boundaries to shorten lines.
- Boundary labels must remain visible and unambiguous.

If automatic or saved layout violates these rules, first verify ownership and
view membership. Correct the model or split the view before arranging it.
Never accept false containment as a visual compromise.

## Choose the right view

- Use a system landscape view for people and software systems across the
  enterprise or domain.
- Use a system context view for one software system, its users, and external
  systems it directly interacts with.
- Use a container view for the containers owned by one software system plus
  directly related people and external systems or containers.
- Use a component view for the components owned by one container plus directly
  related external elements.
- Use a dynamic view for an ordered runtime interaction. Render it as a
  sequence when the reader needs to follow the messages between participants
  and the work each participant does in order.
- Use a deployment view for runtime placement in environments and nodes.

Prefer a small view with one clear question over one diagram that exposes every
known element and relationship.

Every view must communicate architecture or behavior through meaningful
relationships, boundaries, dependencies, lifecycle, or runtime flow. Do not
create a view whose sole purpose is listing elements. When readers need an
element inventory, use documentation or a generated catalog; keep diagrams
focused on how the elements work together.

Use separate views when readers need different flows or levels of detail. Each
view must still answer its own architectural question.

Split a view when it combines independent ownership or runtime questions and
its canonical relationship labels cannot be routed without collisions. Move
each complete question into a purposefully titled view; do not shorten,
disconnect, or hide the relationships merely to retain one output.

### Make the main view a system summary

When a published diagram set has multiple views, designate one stable main or
overview view:

- The main view must summarize the entire system: its entry points, major
  capabilities, owning services, shared runtime or data services, and key
  external dependencies or execution paths.
- Prefer showing every owned service when their relationships remain readable
  and meaningful.
- If all services make the overview unreadable, show representative owners
  from every major subsystem and the relationships that connect those
  subsystems. Put omitted service-level detail in focused secondary views.
- Do not let the main view describe only one feature, runtime path, subsystem,
  or user journey. A reader who sees only the main view should still understand
  the system's complete architectural shape and how its major parts work
  together.
- Preserve the main view's published key and filename. Refine its scope rather
  than replacing it with a narrowly focused view.

## Make the notation self-explanatory

A reader should understand the diagram without a separate explanation. Use the
[C4 notation guidance](https://c4model.com/diagrams/notation) and
[review checklist](https://c4model.com/diagrams/checklist) when checking the
rendered result.

- Give every view a `Title` that states its type and scope, such as
  “Container diagram for the Research Library”. Say what the view answers in
  its description.
- Give every element a name and a short description of what it does. For
  example, describe a Catalog as “Finds archived editions by title.” Make the
  element kind clear in the rendered view. Model shows a metadata line by
  default, such as `[Container: Go]`. Use `ShowMetadata()` in an
  `ElementStyle` to enable the line explicitly, or explain the visual
  distinction in the key.
- Name the technology of every container and component once the design
  establishes it, including stores and workers. For example, declare
  `Container("Catalog", "Finds archived editions by title.", "Go")`.
- Give each relationship one direction and a domain verb phrase that reads
  from source to destination. Include the established protocol or mechanism
  for communication between containers. For example,
  `Uses(Catalog, "Finds archived editions", "gRPC")` supplies both the label
  and its displayed technology. Leave unknown protocols unspecified.
- Include a diagram key beside the drawing or in the page that presents it.
  Explain what the shapes, colours, borders, lines, and arrowheads actually
  mean. Spell out unfamiliar abbreviations in the diagram or its key.

## Author the DSL

- Use variables or stable element paths for references; do not select elements
  by incidental rendered text.
- Preserve stable view keys and output filenames used by documentation or
  publishing. When intentionally removing a key, update references and remove
  its stale generated output because regeneration does not prove stale files
  disappeared.
- Use `AddDefault`, `Add`, and `Remove` deliberately. Avoid `AddAll` when it
  obscures the view's question.
- `SelectRelationships` is available only in a `SystemLandscapeView`. In other
  view types, curate membership and use `Unlink` for relationships that do not
  answer the view's question.
- `Unlink` hides a real source-model relationship from one view; it does not
  mean the relationship is absent. Never unlink solely to improve layout.
- Before every `Unlink`, ask whether a reader seeing both endpoints without the
  edge could reasonably infer that no relationship exists. If so, keep and
  arrange the edge, remove an out-of-scope endpoint, or split the view.
- A narrowly titled dynamic flow may omit relationships that are outside that
  exact runtime interaction. Make the scope explicit in the title and
  description, and ensure another purposeful view or authoritative
  documentation communicates any omitted relationship that matters to system
  understanding.
- Main and overview views must retain the key architecturally significant
  relationships among their visible elements. Do not make an overview look
  simpler by disconnecting services that materially depend on one another.
- `NoRelationship` removes every relationship to and from that element after
  view finalization, including explicitly linked relationships. Use it only
  when one element is intentionally isolated within an otherwise meaningful
  view, not to turn the whole view into a listing or as a general edge filter.
- Supply the exact canonical description to `Unlink`, even when only one
  relationship exists between the source and destination.
- Coalesce duplicate relationships only when one label truthfully represents
  them.
- Preserve the canonical description of each element and relationship while
  adjusting layout. A label such as “Uses” obscures what the call does.
- Use `AutoLayout` as the default complete placement. It measures rendered
  content, places nodes, boundaries, routes, and labels together, and rejects
  invalid geometry instead of saving a partial result.
- Treat an `mdl svg` geometry failure as a real model, view-scope, saved-layout,
  or MDL defect. Do not work around it by unlinking relationships, shortening
  truthful text, retrying with guessed spacing, or accepting a partly rendered
  file.

### Describe an ordered interaction

In a `DynamicView`, `Link` selects an existing directed relationship. When
more than one relationship connects the same source and destination, pass
its exact description. If those relationships share a description, also
select the relationship key in the link options. For example,
`Link(Gateway, Orders, "Calls", func() { Key("read") })` selects the
relationship with key `read`. Set `Description` in the link options to
give the selected relationship a display label in this view.

Use another `Link` to show the same relationship again at a different step.
`Order(n)` inside a `Link` or `Note` assigns a positive step number. Steps with
the same number appear together in a sequence. Steps with no explicit number
take the next number after the highest so far. Use `Note` for work a participant
performs locally, such as checking its own state. The note appears on that
participant's lifeline without an arrow.

For example, after defining `Uses(Catalog, "Finds archived editions", "gRPC")`
on `Requests`, describe one lookup and the local decision that follows it:

```go
DynamicView(Library, "request_archived_edition", "Shows how a reader request is filled.", func() {
    Title("Sequence for an archived-edition request")
    Link(Requests, Catalog, "Finds archived editions", func() { Order(1) })
    Note(Requests, "Records whether an edition is available", func() { Order(2) })
})
```

Check that a sequence shows the intended order, repeats, and notes. In the
ordinary spatial rendering of a dynamic view, other relationships between the
visible elements may appear too. Compare the edges with the view's purpose and
use `Unlink` when an incidental relationship is outside that purpose.

### Fit the complete view

Keep the automatic result when its hierarchy, spacing, labels, and edge routing
communicate the view's question clearly. If a valid drawing is too wide or tall
at its intended size, choose an `AutoLayout` direction that fits the flow. Set
`RankSeparation`, `NodeSeparation`, and `EdgeSeparation` inside `AutoLayout`
when the ranks, neighbouring boxes, or lines need different spacing. Use
`Width` inside `RelationshipStyle` to wrap a wide label without changing its
words. Re-render and check that the whole drawing, arrows, and labels fit. Use
one consistent policy for views with the same needs.

## Regenerate and inspect

Render all affected views from the repository root, using the repository's
pinned `go tool mdl` invocation when available:

```bash
mdl svg <model-package> -all -dir <output-directory>
# or: go tool mdl svg <model-package> -all -dir <output-directory>
```

To render the ordered interactions as sequences, use the same model package
and output directory. Model writes those SVGs in its `sequence` subdirectory.

```bash
mdl svg <model-package> -sequence -all -dir <output-directory>
```

Use `-view <key>` in place of `-all` to render a single dynamic view. Inspect
both forms when both are published.

For MDL renderer or layout changes, render the full repository view set at
least three times and compare the SVG files byte for byte. Also run independent
model packages concurrently. Any changed bytes between identical runs, port
collision, timeout, partial file, or cross-view result is a tool defect.

Look at every rendered view at fitted viewport scale. Verify:

- Every expected element appears once.
- Across the published view set, every architecturally relevant owned service
  appears in at least one purposeful view or has an explicit documented reason
  to remain model-only.
- The main view represents every major subsystem and capability, even when
  detailed services are delegated to secondary views.
- Rendered node, edge, and boundary counts match the view's stated scope.
- Every `Unlink` has been reviewed against the source relationship, the view's
  stated scope, and the inference a reader may draw from its omission.
- The C4 abstraction level is consistent.
- All boundaries satisfy the ownership and non-overlap rules.
- External elements are outside internal boundaries.
- The title and key explain the drawing. Element kinds, responsibilities, and
  technology are clear. Relationships have readable labels that match their
  direction, with protocols or mechanisms identified where established.
- Nodes, labels, arrows, and boundary titles do not overlap.
- Text stays inside its node or boundary.
- The complete structure is visible at common viewport sizes. Labels in an
  honestly dense overview may require zoom, but focused secondary views must
  make its major flows readable without hiding real relationships.
- Generated files match the DSL and are included when the repository publishes
  rendered artifacts.

Run the repository's architecture-drift checks, tests, and formatting commands
after changing Go DSL.
