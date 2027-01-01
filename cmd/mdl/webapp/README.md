# Model Diagram Layout (MDL) Webapp

This webapp provides an interactive interface for viewing and editing model diagrams with automatic layout capabilities.

## Features

### Interactive Diagram Editing

The webapp provides intuitive mouse interactions for navigating and editing diagrams:

#### Mouse Interactions

- **Pan View**: Drag on empty space to pan around the diagram; the selection stays
- **Zoom**: Use scroll wheel to zoom in/out at cursor position
- **Select Elements**: Click a node or a bend of a relationship to select it; click empty space to clear the selection
- **Multi-Selection**: Shift+click to add/remove elements from selection
- **Box Selection**: Shift+drag on empty space to select multiple elements
- **Move Elements**: Drag selected elements to reposition them
- **Open Links**: Click an element that has a link to open it, or press Enter while the keyboard is on the link
- **Undo/Redo**: All changes are tracked for easy reversal

On a touch screen, one finger does what the mouse does and two fingers zoom
the page. A second finger during a drag, or the browser taking the touch over,
puts back what the drag had moved and leaves nothing to undo.

#### Toolbar Features

- **Alignment Tools**: Align selected elements horizontally or vertically
- **Distribution Tools**: Evenly distribute selected elements with equal spacing
- **Auto Layout**: Apply automatic layout algorithms to organize the entire diagram
- **Connection Routing**: Change how connections are drawn (orthogonal, straight, curved)
- **Zoom Controls**: Zoom in/out, fit to screen, or reset to 100%
- **Save**: Save the current layout and positions

### Auto Layout Engine

The webapp now uses **ELK.js** (Eclipse Layout Kernel) for automatic diagram layout, providing significant improvements over the previous Dagre.js implementation:

#### Available Layout Algorithms

1. **Layered (Hierarchical)** - Default algorithm, ideal for directed graphs with clear hierarchy
   - Optimized for node-link diagrams with inherent direction
   - Excellent edge routing with minimal crossings
   - Supports grouping and nested structures

2. **Stress (Force-directed)** - Physics-based layout for general graphs
   - Good for understanding overall graph structure
   - Minimizes edge lengths and overlaps

3. **Tree** - Specialized for tree structures
   - Optimized spacing for hierarchical data
   - Clean, readable layouts for tree-like diagrams

4. **Force** - Alternative force-directed algorithm
   - Different physics simulation approach
   - Good for dense graphs

5. **Radial** - Circular layout with central focus
   - Places important nodes at the center
   - Good for showing relationships radiating from key elements

6. **Disco** - Disconnected components layout
   - Handles graphs with multiple disconnected parts
   - Optimizes space usage for complex diagrams

#### Layout Features

- **Improved Space Optimization**: Better node spacing and edge routing
- **Orthogonal Edge Routing**: Cleaner, more readable edge paths
- **Group Support**: Proper handling of nested diagram elements
- **Configurable Options**: Adjustable spacing, direction, and algorithm-specific parameters
- **Fallback Handling**: Graceful degradation if layout fails

#### Usage

1. Select your preferred layout algorithm from the dropdown menu
2. Click "Auto Layout" to apply the selected algorithm
3. The system will automatically optimize node positions and edge routing
4. Use "Fit" to zoom and center the resulting layout

### Keyboard Shortcuts

#### Navigation & Zoom
- **Scroll Wheel**: Zoom in/out
- **Ctrl + =**: Zoom in
- **Ctrl + -**: Zoom out
- **Ctrl + 9**: Fit diagram to screen
- **Ctrl + 0**: Reset zoom to 100%

#### Selection & Editing
- **Ctrl + A**: Select all elements
- **Esc**: Deselect all elements
- **Delete/Backspace**: Remove selected edge vertices
- **Arrow Keys**: Move selected elements (1px)
- **Shift + Arrow Keys**: Move selected elements (10px)

#### File Operations
- **Ctrl + S**: Save current layout
- **Ctrl + Z**: Undo last change
- **Ctrl + Shift + Z** or **Ctrl + Y**: Redo last undone change

#### Help
- **Shift + ?** or **Shift + F1**: Show/hide keyboard shortcuts help

#### Advanced Editing
- **Alt + Click**: Add vertex to relationship edge (Option + Click on Mac)
- **Alt + Shift + Click**: Add label anchor to relationship edge (Option + Shift + Click on Mac)

## Technical Implementation

- **ELK.js v0.10.0**: Modern layout algorithms with TypeScript support
- **Async Layout**: Non-blocking layout calculation with progress indication
- **Error Handling**: Robust fallback mechanisms for layout failures
- **Performance**: Optimized for both small and large diagrams

## Development

```bash
npm install
npm start    # Development server
npm run build # Production build
```

## Migration from Dagre.js

The migration from Dagre.js to ELK.js provides:
- **Better algorithms**: More sophisticated layout techniques
- **Improved edge routing**: Cleaner, more readable connections
- **Enhanced grouping**: Better support for nested elements
- **Modern codebase**: Active development and TypeScript support
- **Multiple algorithms**: Choose the best layout for your diagram type

## Editor webapp

The mdl editor is a web application that runs in the browser.
It is embedded in the go executable, so it can be served
as static files. `mdl` runs an HTTP server that serves the
editor as static files. `mdl` also serves the model and layout data
dynamically, for the editor to load. The editor then renders the
selected view as an SVG, allowing the user to edit positions of elements
and shapes of relationships.

### Development setup

To develop the mdl and the editor, start the TypeScript compiler in watch mode and run mdl go program in devmode.

`mdl` can be instructed to serve the editor files from disk instead
of the embedded copies, to allow for easy development.
```
DEVMODE=1 go run ./cmd/mdl ... mdl params
``` 

Compile and run the TypeScript application in watch mode
```
yarn install
yarn watch
```

`yarn watch` will watch for changes in the webapp files and recompile. 
Simply refresh the browser to see the changes.

## Embeddable viewer

Other pages can show a view of a model with the `ModelViewer` React
component. It draws the view with the editor's code, lets the user pan, zoom,
select and move nodes, and tells the page what happened.

`mdl viewer-bundle` writes the component out of the `mdl` binary:

```
mdl viewer-bundle -out vendor/model-viewer
```

| File | Content |
| --- | --- |
| `model-viewer.js` | One ES module exporting `ModelViewer`. It imports `react` and `react/jsx-runtime` from the page. |
| `model-viewer.d.ts` | Type declarations of the component, its props and its ref. |
| `model-viewer-font.js`, `model-viewer-font.d.ts` | Optional. The Inter font for the diagrams, and the type of the function that turns it on (see "Font" below). |
| `LICENSE.elk.txt` | License of the ELK layout engine `model-viewer.js` contains. |
| `manifest.json` | `modelVersion`, the `goa.design/model` version the viewer was built from, and `sha256` and `fontSha256`, the digests of `model-viewer.js` and `model-viewer-font.js`. |

Run the `mdl` of the `goa.design/model` version your project depends on (for
example `go run goa.design/model/cmd/mdl viewer-bundle -out DIR`) so that the
viewer reads the JSON that version produces. The version and digests let
a build check that the copy it keeps is the one that version wrote.

Regenerate the model JSON to apply a view's `RankSeparation`,
`NodeSeparation`, and `EdgeSeparation` settings. Automatic layout uses
Model's usual spacing on axes the design leaves unspecified.

```tsx
import {ModelViewer} from "./vendor/model-viewer/model-viewer.js";

<ModelViewer
    modelJson={modelJson}       // JSON written by "mdl gen" or mdl.RunDSL
    viewKey="containers"
    layoutJson={layoutJson}     // {"containers": {"orders": {"x": 0, "y": 380}}}
    badges={{orders: {label: "Checked", tone: "success"}}}
    diffMarks={{gateway: "changed"}}
    highlightedKeys={new Set(["orders"])}
    selectedKey={selected}
    onSelect={setSelected}
    onSaveLayout={(viewKey, layout) => save(viewKey, layout)}
/>
```

Every prop that names an element or relationship uses its key (see `Key` in
the DSL), or its ID when it has no key.

The viewer is made to sit among other content. A click selects: it never
follows the link of an element. It handles the keyboard only while the
keyboard is on it, and leaves every key it has no use for to the page.
On a touch screen, one finger scrolls the page over the viewer and a tap
selects, so a diagram never traps the page. While the page passes
`onSaveLayout`, one finger on the diagram moves nodes and pans it as the
mouse does instead, and the page scrolls from outside the diagram. That needs
a layout to save, so one finger still scrolls the page over a sequence or a
view of names only. Two fingers zoom the page either way, and a pen always
does what the mouse does. A second finger during a drag, or the browser
taking the touch over, puts back what the drag had moved and reports nothing.

- **Layout.** `layoutJson` holds the saved layout of each view by view key:
  the position of each node and the routes of relationships, shaped by the
  user or computed when the layout was reset.
  Nodes with a saved position are drawn there and never move by themselves;
  nodes without one are placed just outside them; with no saved position the
  whole view is laid out automatically. Relationships between the same two
  elements are bent apart, and so is one that stops at a boundary from those
  that continue to a member of it; these bend points follow the nodes and are
  not saved until the user moves them. `onSaveLayout` receives the layout of
  the view each time the user changes it or it is reset: store it as given and
  hand it back under the view key. Moving an item or resetting the layout
  keeps the last positions and routes of items absent from this view.
  For example, an element missing on another branch returns to its saved
  position when you switch back. A layout from the page is drawn when it
  differs from the one the page gave before and from what the viewer shows. A
  drag in progress does not count, so a page can take its time to store a move
  and hand it back while the user makes the next one. Once the user has finished
  that one, hand back the newer layout: the older one would be drawn in its
  place. It is the layout the `mdl` editor
  keeps in the SVG files it saves, which `mdl serve` also answers at
  `/data/layout.json`, so a layout made in the editor can be given to the
  viewer. A standalone SVG contains the separated relationship paths. The
  v1.17.5 `mdl serve` editor can draw them on top of one another when it
  reopens the layout for editing. The current editor derives them from the
  saved node positions. Saving under an element key preserves its position
  when it is renamed. Positions saved under IDs also survive renames declared with
  `PreviousNames`.
- **Implied relationships.** A design with `AddImpliedRelationships` also
  relates the parents of two related elements. When a view draws such a parent
  as a boundary, the calls of its members already cross the outline, so the
  relationship of the parent is left out if every relationship in its
  `impliedBy` is drawn. It stays when one of them is not in the view, when the
  parent is a box, or when the view itself gives it a route, a routing, a label
  position or an order. The saved layout decides where relationships run, never
  which ones are drawn: the bends of one that is left out are saved unchanged
  for when it is drawn again, until the layout is reset. Every relationship is
  drawn for a model written before `impliedBy` existed.
- **Overlays.** `badges` draws a short label on an element, `diffMarks` marks
  elements and relationships as added, changed or removed, `highlightedKeys`
  emphasizes them, and `dimUnhighlighted` fades the surrounding diagram while
  there is a highlight in the view. Selecting or hovering over a faded item
  brings it into focus. `proposed` draws elements and relationships that are
  not in the model as dashed proposals. A proposed element that names a
  `parentKey` belongs inside that element's boundary when the view shows it.
  Automatic layout and `resetLayout` draw it there. Once the user has moved
  something, it stays where it is as they move other things and as the model
  changes. It is placed again when an element now covers it, when its boundary
  is no longer drawn, or when the page gives another layout. **Known
  limitation:** a proposal placed again this way, or given over a layout that
  was saved or that the user changed, goes past the other elements. That is
  usually outside its boundary, when the boundary also shows elements of the
  model. Its shape is then clear of the outlines of other boundaries. A later
  change to the model or the arrangement can stretch one over it. Switching
  the view or its presentation and back has the same effect once the page has
  saved the layout. A relationship with it can then run behind another
  element, and its description can be hidden there: dragging that element
  aside shows it. `resetLayout` replaces the saved arrangement and draws the
  proposal inside again.
  A container view draws a software system as a box until it shows one of its
  containers. The containers proposed in such a system are drawn together
  inside it, one above another over a saved layout, and the system becomes the
  boundary around them: a new Notifier in Orders is drawn inside Orders, where
  Orders was. The outline has room for the name of Orders and for the whole
  shape of everything proposed in it, so it is larger than the box. When it
  would reach another element or boundary there, all of it goes past the others
  instead. The outline of Orders keeps the badge, mark, emphasis and selection
  of the box, and a click on its name selects Orders. Other boundaries cannot
  be selected. Moving what is proposed in Orders does not change where the
  saved layout has Orders: the box is back there when the proposal is gone,
  over anything the user put there meanwhile. A bend saved for a relationship
  of Orders also stays where it is. `resetLayout` saves the middle of what is
  proposed in Orders as the place of Orders, so Notifier is still there when
  the saved layout is opened again. Several elements are one above another
  there. When the name of Orders is longer than Notifier is wide, the saved
  place can be further to one side, so that the outline fits where it was. Once
  the design has a container of Orders in the view, Orders is a boundary like
  any other: over a saved layout, some shapes, such as a circle, are drawn past
  its outline and over its name.
  A proposed relationship can name an element that the view draws as a
  boundary. It then ends on the outline.
  Proposed elements use the model's `Element` style, the style for their
  `kind`, and any additional `tags` in order; proposed relationships use the
  model's `Relationship` style. A proposal with
  `kind: "Container", tags: ["Database"]` can combine the Container colors
  with the Database shape. With tags alone, the last tag is the subtitle.
  Proposals are not part of the saved layout or of the exported SVG.
- **Drawn items.** Use `onDrawnItems` to build a diagram key or check whether
  a requested item appears. The callback gives the page a read-only list of
  drawn nodes, boundaries, relationship uses and notes with their keys, style
  tags and applied marks. The page can store the list as given. To check for
  a requested call, look for a relationship with its key. A call may already
  be drawn from the model with `proposed` set to `false`. A proposed call can
  reach a system drawn as an outline even when the view lists only its
  children. The viewer passes `null` when it removes a reported drawing.
- **Menu.** `contextActions` returns the entries of the menu opened with the
  secondary button on an element or relationship, or with Enter, the Menu
  key or Shift+F10 on the selection.
- **Zoom.** A view is shown whole when it is first drawn, when it gains,
  loses or moves nodes and when its layout is reset, unless that takes a
  zoom below 60%, where element titles and relationship labels become too
  small to read. Such a view is shown at 60%, from its top or left edge
  where it does not fit, and the user pans or zooms to see the rest. Until
  the user zooms or pans, a change of the viewer's size fits the view again
  the same way. Three buttons at the bottom right of the viewer zoom in,
  zoom out and show the whole diagram however small. They are drawn when
  the view has something to show, and are part of neither the exported SVG
  nor the layout.
- **Small text.** Set `minimumTextSize={6}` to hide labels and text-only
  badges rendered below 6 CSS pixels. Change outlines stay visible when
  the Added and Changed pills hide. Choose the size that suits the page, or
  omit the option to show labels at every zoom. With the option enabled,
  element names are available to screen readers and as native tooltips at
  every zoom. SVG exports include the drawing's labels at their original size.
- **Small outlines.** Set `minimumMarkedStrokeWidth={1.5}` to keep marks
  visible when the viewer fits a large diagram. Added, changed and removed
  elements and relationships have a 1.5 CSS pixel minimum. Highlighted
  outlines use five-sixths of the supplied minimum (1.25 px here). The
  selected element or relationship gets an outline with five-thirds of the
  minimum (2.5 px here), solid unless it is a proposal, which stays dashed.
  Dash gaps grow with the painted stroke, and the
  usual widths take over as they grow above these minimums. Arrowheads, the
  areas that respond to pointer input, the layout and SVG exports keep their
  original sizes. Omit the option to use the usual outlines at every zoom.
  These rules require native CSS nesting, which the viewer already uses.
- **Name-only view.** Pass `nameOnly` to size each shape to its title and
  draw relationships as paths without labels. The viewer lays out this form
  automatically. Omit the saved layout for the selected view. A move on
  this diagram lasts until it is redrawn, and only the detailed form can
  save an arrangement. A name-only SVG contains the compact drawing with
  no saved arrangement. The editor and `mdl svg` continue to draw detailed views.
- **Sequence view.** Pass `presentation="sequence"` with a dynamic
  `viewKey` to follow numbered messages and local work from top to bottom.
  Every participant in a step has a lifeline, including participants shown
  only in notes. Equal orders share an “At the same time” band. Asynchronous messages use dashes, and an explicit response in
  imported model data uses a quieter dashed arrow in the reverse direction.
  The viewer starts by fitting the whole sequence. It uses compact participant
  headings and places the arrows and notes in step order. Sequence views ignore
  `nameOnly`, `layoutJson` and `proposed`, and never call `onSaveLayout`.
  Remove `presentation` to return to your saved arrangement. `resetLayout()`
  fits the whole sequence again, and `exportSVG()` includes the complete
  sequence without saved positions.
- **Sequence notes.** A note describes work one participant does. The viewer
  reports the selected note as `note:<participant>:<order>:<index>`, with the
  participant key (or ID) and order percent-encoded. The index starts at 1
  within notes for that participant at the same order. Use the note key with
  `selectedKey`, `highlightedKeys` or `diffMarks`. Context menus are available
  for model elements and relationships.
- **Repeated steps.** A dynamic view can show the same relationship in
  steps 1 and 3 with separate labels, routes and selection. The viewer
  reports the selected use as `step:<relationship>:<order>:<index>`, with
  the model relationship key (or ID) and order percent-encoded. The index
  starts at 1 within uses of that relationship at the same order. If
  two uses share an order, their declaration order determines the index.
  For a relationship keyed `place`, `step:place:3:1` addresses one use.
  Pass a use key to `selectedKey`, `highlightedKeys` or `diffMarks` to act
  on that use. A model relationship key acts on all its uses. A mark for
  one use takes precedence over a mark for the relationship.

  A repeated relationship saves each bend under its use key. A bend saved
  before a relationship gained a second use becomes stale, as does a bend
  whose order or index disappears. The editor reports the stale layout
  entry. The embedded viewer keeps matching positions and discards stale
  entries.
- **Keyboard.** The arrow keys move the selection from one element or
  relationship to the next, Escape clears it, and `+`, `-` and `0` zoom in,
  zoom out and show the whole diagram, like the buttons, which Tab reaches.
- **Ref.** `exportSVG()` returns the diagram as an SVG document (and fails,
  like saving in the editor, when the layout breaks the rules a saved diagram
  must follow), `resetLayout()` lays the view out again, and `fit()` shows
  the whole diagram, however small.

What the viewer needs from the page:

- **React.** The module imports `react` and `react/jsx-runtime`; the page
  provides them.
- **Styles and markup.** The viewer adds one `<style>` element to the
  document head: a content security policy must allow inline styles for it
  to apply. It builds part of its drawing by assigning markup to an
  element, which a page that enforces Trusted Types must allow.
- **Images.** The icons of element styles are images at the URLs the design
  gives. A page that must not load images from other sites passes
  `icons={false}`; the viewer then loads nothing from outside the page.
- **Font.** Diagram text asks for Inter and falls back to the system
  sans-serif font. `model-viewer.js` does not carry Inter. For diagrams that
  look like the ones `mdl` writes, turn on the font in `model-viewer-font.js`
  once, before the page shows its first diagram:

  ```ts
  import {enableBundledFont} from "./vendor/model-viewer/model-viewer-font.js";

  enableBundledFont();
  ```

  Every diagram of the page then waits for the font, uses it, and embeds it
  with its license in the SVG `exportSVG()` returns. The page makes no
  request for the font, and its security policy needs no font source. The
  font is named "Model Inter" in the page, so the page's own text does not
  change. It has the Latin characters; the system sans-serif font draws the
  others. A second call, or a call after a diagram has started drawing,
  throws. If the font cannot be loaded, each diagram shows an error.

  With the font on, diagram text ignores these styles it would inherit from
  the page, because they change the width or position of text:
  `letter-spacing`, `word-spacing`, `text-transform`, `font-style`,
  `font-weight`, `font-variant`, `font-kerning`, `font-feature-settings`,
  `font-size-adjust`, `text-anchor`, and `dominant-baseline`. A style rule of the page that selects the diagram's
  text still applies, and so does the page's writing direction.

  Without that call, the size of a text is measured once per page, so a font
  that arrives after the first diagram is drawn changes the size of nothing,
  in that diagram or in later ones. The SVG `exportSVG()` returns names Inter
  without embedding it.
- **Links.** The viewer does not follow the URL of an element. The page
  learns what was selected from `onSelect` and can open the URL it finds in
  the model, or offer it in the menu through `contextActions`.

Colors come from CSS custom properties (`--mdl-accent`, `--mdl-success`,
`--mdl-warning`, `--mdl-neutral`, `--mdl-danger`, `--mdl-selection`,
`--mdl-surface`, `--mdl-text`) that a page may set on or above the viewer,
for example on the element that holds it to give it a dark theme. The
viewer never sets them itself; each one the page leaves unset takes the
viewer's own light color. Badges and difference marks write their label in
the surface color on their tone, so a page that darkens the surface picks
light tones. A relationship whose styles set no color is drawn in the
neutral tone, so a page that darkens the surface lightens it too.

For diagram colors, set `--mdl-<tag>-bg`, `--mdl-<tag>-stroke`, or
`--mdl-<tag>-color` for elements and `--mdl-rel-<tag>-color` for
relationships. Write the tag in lowercase and replace each character outside
`a-z`, `0-9`, and `-` with a hyphen. For example, set
`--mdl-software-system-bg` when the `Software System` style supplies a
background. Each color follows the tag that supplies it, so a tag that only
sets a shape inherits colors from the earlier styles. A tag that supplies a
background or a text color supplies both: the one it leaves out keeps the
earlier color as its fallback under this tag's property. A page that themes a
tag's background and text color together therefore never draws that text on
another tag's background. The editor, embedded viewer, and exported SVG use
the same properties with the design's colors as fallbacks.

Build the viewer with `pnpm run build:viewer`; `make build-ui` builds it with
the editor. The output in `dist-viewer/` is committed, like `dist/`, because
the `mdl` binary embeds it.
