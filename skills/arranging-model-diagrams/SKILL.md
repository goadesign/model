---
name: arranging-model-diagrams
description: Arranges and saves Model diagrams with mdl serve and the visual editor. Use to move shapes or labels, set positions and relationship routes, reload SVG, or repair saved layouts after the model changes. For Model DSL and headless SVG generation, use writing-model-diagrams.
---

# Arranging Model diagrams

Start with a reviewed view whose model and scope are correct. Keep the
automatic result when the layout already makes the main flow clear. Arrange
it by hand when this helps a reader follow that flow, for example when two
important paths cross or a boundary label is hard to find. Use
`writing-model-diagrams` when the elements, relationships, or view composition
need to change.

## Arrange and save a view

Start the editor with the model package and the directory where it should save
SVGs.

```bash
mdl serve <model-package> -dir <output-directory>
```

1. Select the affected view. If the running editor still shows the previous
   model after a DSL change, restart it and confirm the intended nodes and
   relationships are present.
2. Position the nodes and groups so the main path is visible before the reader
   has to read every label. Keep the model's ownership boundaries while moving
   elements. Check that external and sibling elements stay outside a boundary
   they do not belong to.
3. Move or reset edge bends and label positions after changing node or group
   positions. Check that routes still meet their endpoints and labels sit
   beside the arrows they describe.
4. Save through the editor. Wait for the SVG to change, then reload the view
   from disk. Confirm that the node positions and relationship bends persisted.
   Check the saved view at fitted scale for cropped titles and detached labels.

## Recover a stale arrangement

A saved arrangement must cover the current nodes and groups, complete
relationship routes, and label positions. When the model changes, old
coordinates can leave a node outside its group or a route pointing to an old
position. If Model refuses a stale or partial layout, reset and arrange that
view as a whole, or revise all affected positions and routes together in the
editor. Save and reload it using the same steps above.
