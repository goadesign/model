package main

import (
	"bytes"
	"context"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"sync/atomic"
	"testing"
	"time"

	"github.com/chromedp/cdproto/input"
	cdruntime "github.com/chromedp/cdproto/runtime"
	"github.com/chromedp/chromedp"
	"github.com/jaschaephraim/lrserver"

	"goa.design/model/mdl"
)

type (
	nodeOverflow struct {
		Name   string  `json:"name"`
		Top    float64 `json:"top"`
		Right  float64 `json:"right"`
		Bottom float64 `json:"bottom"`
		Left   float64 `json:"left"`
	}

	verticalEdgeLabelOverlap struct {
		Source      string  `json:"source"`
		Destination string  `json:"destination"`
		LineX       float64 `json:"lineX"`
		LabelLeft   float64 `json:"labelLeft"`
		LabelRight  float64 `json:"labelRight"`
	}

	exportDimensions struct {
		Width          float64 `json:"width"`
		Height         float64 `json:"height"`
		ExpectedWidth  float64 `json:"expectedWidth"`
		ExpectedHeight float64 `json:"expectedHeight"`
	}

	// nodeArrangement measures the first two nodes in an exported diagram.
	nodeArrangement struct {
		Orientation string  `json:"orientation"`
		Gap         float64 `json:"gap"`
	}

	// pagePoint is a position in page (CSS pixel) coordinates.
	pagePoint struct {
		X float64 `json:"x"`
		Y float64 `json:"y"`
	}

	// previewDotStyle compares the relationship-point preview dot's computed
	// colors with the colors the editor style sheet's "circle.prj" rule sets.
	previewDotStyle struct {
		Fill       string `json:"fill"`
		Stroke     string `json:"stroke"`
		RuleFill   string `json:"ruleFill"`
		RuleStroke string `json:"ruleStroke"`
	}
)

const (
	// editorNodeSelector matches the nodes the editor page has drawn.
	editorNodeSelector = "#root > div.graph svg g.nodes > g.node"
	// autoLayoutButton is the editor toolbar button that lays out the view.
	autoLayoutButton = "button.auto-arrange"
	// saveButton is the editor toolbar button that saves the view's SVG file.
	saveButton = `button[data-tooltip^="Save"]`
	// editorGraphScript evaluates to the graph object the editor page draws, or
	// null before it draws one. The page exposes no handle, so this test-only
	// driver reads the Graph component's data prop from React's fiber.
	editorGraphScript = `(() => {
		const host = document.querySelector("#root > div.graph");
		const key = host && Object.keys(host).find(name => name.startsWith("__reactFiber$"));
		for (let fiber = key && host[key]; fiber; fiber = fiber.return) {
			if (fiber.memoizedProps?.data) return fiber.memoizedProps.data;
		}
		return null;
	})()`
	// editorDrawnScript is true once every node of the editor's graph is in the page.
	editorDrawnScript = editorGraphScript + `?.nodes().every(node => node.ref?.isConnected)`
)

func hasChrome() bool {
	if os.Getenv("CHROME_BIN") != "" {
		return true
	}
	names := []string{"google-chrome", "chromium", "chromium-browser"}
	for _, n := range names {
		if _, err := exec.LookPath(n); err == nil {
			return true
		}
	}
	return false
}

// This test runs the full svg command against the basic example.
// Requires headless Chrome available in environment.
func TestSVGEndToEnd(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}

	outDir := t.TempDir()
	cfg := config{
		dir:     outDir,
		port:    0,
		timeout: 30_000_000_000, // 30s
		all:     true,
	}
	if err := runSVG("goa.design/model/examples/basic/model", cfg); err != nil {
		t.Fatalf("runSVG failed: %v", err)
	}
	// basic example defines SystemContext view
	p := filepath.Join(outDir, "SystemContext.svg")
	if _, err := os.Stat(p); err != nil {
		t.Fatalf("missing generated svg: %v", err)
	}
	target := filepath.Join(outDir, "Container View.svg")
	if _, err := os.Stat(target); err != nil {
		t.Fatalf("missing linked container svg: %v", err)
	}
	links := svgLinks(t, p)
	if len(links) != 1 || links[0] != "Container%20View.svg" {
		t.Fatalf("expected one container-view link, got %v", links)
	}
	arrangement := inspectNodeArrangement(t, p)
	if arrangement.Orientation != "horizontal" || arrangement.Gap < 299 {
		t.Fatalf("expected view-defined left-to-right layout with 300px rank separation, got %+v", arrangement)
	}
	if issues := inspectArrowMarkerIssues(t, p); len(issues) > 0 {
		t.Fatalf("relationship arrow markers are not paintable: %v", issues)
	}
	if overlaps := inspectVerticalEdgeLabelOverlaps(t, p); len(overlaps) > 0 {
		t.Fatalf("vertical relationship labels overlap their lines: %+v", overlaps)
	}

	overrideDir := t.TempDir()
	overrideConfig := config{
		dir:       overrideDir,
		port:      0,
		views:     SliceFlag{"SystemContext"},
		direction: "DOWN",
		compact:   true,
		timeout:   30 * time.Second,
	}
	if err := runSVG("goa.design/model/examples/basic/model", overrideConfig); err != nil {
		t.Fatalf("runSVG with direction override failed: %v", err)
	}
	overridePath := filepath.Join(overrideDir, "SystemContext.svg")
	compact := inspectNodeArrangement(t, overridePath)
	if compact.Orientation != "vertical" || compact.Gap >= arrangement.Gap {
		t.Fatalf("expected explicit compact top-to-bottom override, got %+v", compact)
	}

	// Cleanup generated files explicitly (t.TempDir will be removed automatically).
	for _, path := range []string{p, target} {
		if err := os.Remove(path); err != nil {
			t.Fatalf("cleanup %s: %v", path, err)
		}
	}
}

// TestManualEditAfterAutoLayout proves editor changes enter the complete manual
// contract instead of mixing changed nodes with stale automatic geometry. It
// first checks that drawing the view, which measures its text, gives the page
// no room to scroll down: a page that embeds the viewer shares that code. It
// ends with a finger moving a node, which only a real browser can prove: the
// style sheet must keep the browser from taking the touch over to scroll.
func TestManualEditAfterAutoLayout(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}
	design, err := loadDesign("goa.design/model/examples/basic/model", false)
	if err != nil {
		t.Fatalf("load design: %v", err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	server := NewServer(design)
	httpServer := &http.Server{ReadHeaderTimeout: 3 * time.Second}
	outDir := t.TempDir()
	serverDone := make(chan error, 1)
	go func() {
		serverDone <- server.ServeOnListener(
			outDir,
			"",
			httpServer,
			http.NewServeMux(),
			listener,
		)
	}()
	t.Cleanup(func() {
		if err := httpServer.Close(); err != nil {
			t.Errorf("close editor server: %v", err)
		}
		if err := <-serverDone; err != nil && err != http.ErrServerClosed {
			t.Errorf("editor server: %v", err)
		}
	})

	testContext, cleanup := newChromeContext(t)
	defer cleanup()
	pageURL := fmt.Sprintf(
		"http://%s/?id=%s",
		listener.Addr().String(),
		url.QueryEscape("SystemContext"),
	)
	const script = `(async () => {
		const graph = ` + editorGraphScript + `;
		await graph.autoLayout();
		const node = graph.nodes()[0];
		graph.moveNode(node, node.x + 20, node.y, true);
		const markup = graph.exportSVG();
		const exported = new DOMParser().parseFromString(markup, "image/svg+xml").documentElement;
		return {
			width: Number(exported.getAttribute("width")),
			height: Number(exported.getAttribute("height")),
			expectedWidth: graph.validatedLayout.bounds.width + 100,
			expectedHeight: graph.validatedLayout.bounds.height + 100,
		};
	})()`
	// The editor's toolbar alone is wider than the default window, so only
	// the vertical scroll range belongs to the drawn view.
	const scrollRangeScript = `document.scrollingElement.scrollHeight - document.scrollingElement.clientHeight`
	var scrollRange float64
	var dimensions exportDimensions
	if err := chromedp.Run(
		testContext,
		chromedp.Navigate(pageURL),
		chromedp.Poll(editorDrawnScript, nil),
		chromedp.Evaluate(scrollRangeScript, &scrollRange),
		chromedp.Evaluate(
			script,
			&dimensions,
			func(params *cdruntime.EvaluateParams) *cdruntime.EvaluateParams {
				return params.WithAwaitPromise(true)
			},
		),
	); err != nil {
		t.Fatalf("auto layout, edit, and export: %v", err)
	}
	if scrollRange != 0 {
		t.Errorf("drawing the view let the page scroll %.0f px down", scrollRange)
	}
	if dimensions.Width != dimensions.ExpectedWidth || dimensions.Height != dimensions.ExpectedHeight {
		t.Fatalf(
			"exported dimensions %.1fx%.1f do not match validated dimensions %.1fx%.1f",
			dimensions.Width,
			dimensions.Height,
			dimensions.ExpectedWidth,
			dimensions.ExpectedHeight,
		)
	}

	const nodeMiddleScript = `(() => {
		const box = ` + editorGraphScript + `.nodes()[0].ref.getBoundingClientRect();
		return {x: box.x + box.width / 2, y: box.y + box.height / 2};
	})()`
	const dragged = 100.0
	var pressed, dropped pagePoint
	if err := chromedp.Run(testContext, chromedp.Evaluate(nodeMiddleScript, &pressed)); err != nil {
		t.Fatalf("find node: %v", err)
	}
	finger := func(kind input.TouchType, down float64) chromedp.Action {
		return input.DispatchTouchEvent(kind, []*input.TouchPoint{{X: pressed.X, Y: pressed.Y + down}})
	}
	drag := chromedp.Tasks{finger(input.TouchStart, 0)}
	for down := 10.0; down <= dragged; down += 10 {
		drag = append(drag, finger(input.TouchMove, down))
	}
	drag = append(drag,
		input.DispatchTouchEvent(input.TouchEnd, []*input.TouchPoint{}),
		chromedp.Evaluate(nodeMiddleScript, &dropped),
	)
	if err := chromedp.Run(testContext, drag); err != nil {
		t.Fatalf("drag node with a finger: %v", err)
	}
	// The node lands on the closest line of the editor's 25px grid.
	if moved := dropped.Y - pressed.Y; math.Abs(moved-dragged) > 25 {
		t.Errorf("a finger dragging the node %.0f px down moved it %.0f px", dragged, moved)
	}
}

// TestEdgePointPreviewStyle moves the mouse over a relationship with Alt held,
// as an editor user does before adding a relationship point, and checks that
// the preview dot gets the colors of the editor style sheet's preview rule.
func TestEdgePointPreviewStyle(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}
	design, err := loadDesign("goa.design/model/examples/basic/model", false)
	if err != nil {
		t.Fatalf("load design: %v", err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	server := NewServer(design)
	httpServer := &http.Server{ReadHeaderTimeout: 3 * time.Second}
	serverDone := make(chan error, 1)
	outDir := t.TempDir()
	go func() {
		serverDone <- server.ServeOnListener(outDir, "", httpServer, http.NewServeMux(), listener)
	}()
	t.Cleanup(func() {
		if err := httpServer.Close(); err != nil {
			t.Errorf("close editor server: %v", err)
		}
		if err := <-serverDone; err != nil && err != http.ErrServerClosed {
			t.Errorf("editor server: %v", err)
		}
	})
	testContext, cleanup := newChromeContext(t)
	defer cleanup()

	const previewDot = "#root > div.graph svg g.edges > circle"
	// The middle of the drawn relationship line, in page coordinates.
	const edgeMiddleScript = `(() => {
		const path = document.querySelector("#root > div.graph svg g.edge > path.edge");
		const middle = path.getPointAtLength(path.getTotalLength() / 2);
		const point = new DOMPoint(middle.x, middle.y).matrixTransform(path.getScreenCTM());
		return {x: point.x, y: point.y};
	})()`
	const styleScript = `(() => {
		const style = getComputedStyle(document.querySelector("` + previewDot + `"));
		const rule = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
			.find(rule => rule.selectorText === "circle.prj");
		return {
			fill: style.fill,
			stroke: style.stroke,
			ruleFill: rule?.style.fill ?? "",
			ruleStroke: rule?.style.stroke ?? "",
		};
	})()`
	var middle pagePoint
	if err := chromedp.Run(testContext,
		chromedp.Navigate(fmt.Sprintf("http://%s/?id=SystemContext", listener.Addr().String())),
		chromedp.WaitVisible(editorNodeSelector, chromedp.ByQuery),
		clickEditorButton(autoLayoutButton),
		chromedp.Evaluate(edgeMiddleScript, &middle),
	); err != nil {
		t.Fatalf("lay out view and find relationship: %v", err)
	}
	var style previewDotStyle
	if err := chromedp.Run(testContext,
		chromedp.MouseEvent(input.MouseMoved, middle.X, middle.Y, chromedp.ButtonModifiers(input.ModifierAlt)),
		chromedp.Poll(`document.querySelector("`+previewDot+`") !== null`, nil,
			chromedp.WithPollingTimeout(5*time.Second)),
		chromedp.Evaluate(styleScript, &style),
	); err != nil {
		t.Fatalf("show relationship point preview: %v", err)
	}
	if style.RuleFill == "" || style.Fill != style.RuleFill || style.Stroke != style.RuleStroke {
		t.Fatalf("preview dot fill %q stroke %q, want circle.prj rule fill %q stroke %q",
			style.Fill, style.Stroke, style.RuleFill, style.RuleStroke)
	}
}

// TestSVGSequencePreservesSpatialExport verifies that exporting a dynamic
// view in both forms leaves two complete drawings in the output directory.
func TestSVGSequencePreservesSpatialExport(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}

	const pkg = "goa.design/model/examples/big_bank_plc/model"
	cfg := config{dir: t.TempDir(), views: SliceFlag{"SignIn"}, timeout: 30 * time.Second}
	if err := runSVG(pkg, cfg); err != nil {
		t.Fatalf("export spatial view: %v", err)
	}
	spatialPath := filepath.Join(cfg.dir, "SignIn.svg")
	before, err := os.ReadFile(spatialPath)
	if err != nil {
		t.Fatalf("read spatial export: %v", err)
	}

	cfg.sequence = true
	if err := runSVG(pkg, cfg); err != nil {
		t.Fatalf("export sequence view: %v", err)
	}
	after, err := os.ReadFile(spatialPath)
	if err != nil {
		t.Fatalf("read spatial export after exporting sequence: %v", err)
	}
	if string(before) != string(after) {
		t.Fatal("exporting the sequence changed the spatial export")
	}
	sequencePath := filepath.Join(cfg.dir, "sequence", "SignIn.svg")
	drawn, err := os.ReadFile(sequencePath)
	if err != nil {
		t.Fatalf("read sequence export: %v", err)
	}
	if !bytes.Contains(drawn, []byte("sequence-lifeline")) {
		t.Fatal("sequence export does not include participant lifelines")
	}
}

// TestSVGFromModelJSON renders a sequence view whose only saved name is in
// the evaluated JSON passed to the CLI.
func TestSVGFromModelJSON(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}
	design, err := loadDesign("goa.design/model/examples/big_bank_plc/model", false)
	if err != nil {
		t.Fatal(err)
	}
	if len(design.Views.DynamicViews) == 0 {
		t.Fatal("the example must declare a dynamic view")
	}
	const view = "ReviewedSignIn"
	design.Views.DynamicViews[0].Key = view
	modelBytes, err := json.Marshal(design)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	source := filepath.Join(dir, "design.json")
	if err := os.WriteFile(source, modelBytes, 0600); err != nil {
		t.Fatal(err)
	}
	cfg := config{
		dir: dir, modelJSON: source, views: SliceFlag{view}, sequence: true, timeout: 30 * time.Second,
	}
	if err := runSVG("", cfg); err != nil {
		t.Fatalf("export the evaluated view: %v", err)
	}
	svg, err := os.ReadFile(filepath.Join(dir, "sequence", view+".svg"))
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(svg, []byte("sequence-lifeline")) || !bytes.Contains(svg, []byte(view)) {
		t.Fatal("exported SVG does not show the selected sequence view")
	}
}

// TestSVGLandscapeWithoutEnterprise exports a system landscape view of a
// design that declares no enterprise: its people and systems are drawn as
// elements, with no enterprise boundary around them.
func TestSVGLandscapeWithoutEnterprise(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}
	design := &mdl.Design{
		Name: "Dispatch",
		Model: &mdl.Model{
			People: []*mdl.Person{{ID: "technician", Name: "Technician", Tags: "Element,Person"}},
			Systems: []*mdl.SoftwareSystem{
				{ID: "dispatch", Name: "Dispatch", Tags: "Element,Software System"},
				{ID: "supplier", Name: "Parts Supplier", Tags: "Element,Software System", Location: mdl.LocationExternal},
			},
		},
		Views: &mdl.Views{LandscapeViews: []*mdl.LandscapeView{{ViewProps: &mdl.ViewProps{
			Key:          "landscape",
			ElementViews: []*mdl.ElementView{{ID: "technician"}, {ID: "dispatch"}, {ID: "supplier"}},
		}}}},
	}
	modelBytes, err := json.Marshal(design)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	source := filepath.Join(dir, "design.json")
	if err := os.WriteFile(source, modelBytes, 0600); err != nil {
		t.Fatal(err)
	}
	cfg := config{dir: dir, modelJSON: source, views: SliceFlag{"landscape"}, timeout: 30 * time.Second}
	if err := runSVG("", cfg); err != nil {
		t.Fatalf("export the landscape view: %v", err)
	}
	svg, err := os.ReadFile(filepath.Join(dir, "landscape.svg"))
	if err != nil {
		t.Fatal(err)
	}
	nodes := bytes.Count(svg, []byte(`class="node"`))
	groups := bytes.Count(svg, []byte(`class="group"`))
	if nodes != 3 || groups != 0 {
		t.Fatalf("expected 3 elements and no boundary, got %d elements and %d boundaries", nodes, groups)
	}
}

// TestSVGUsesSavedLayout reads a moved node, a bent route, and a newly placed
// node back from the SVG produced by the CLI.
func TestSVGUsesSavedLayout(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}
	const (
		pkg  = "goa.design/model/cmd/mdl/testdata/savedlayout"
		view = "Store"
		edge = "e-charge"
	)
	movedPosition := map[string]float64{"x": 500, "y": 600}
	neighborPosition := map[string]float64{"x": 2500, "y": 600}
	bend := map[string]float64{"x": 1500, "y": 200}
	layout := map[string]Layout{
		view: {"orders": movedPosition, "billing": neighborPosition, edge: []map[string]float64{bend}},
	}
	raw, err := json.Marshal(layout)
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	layoutPath := filepath.Join(dir, "saved.json")
	if err := os.WriteFile(layoutPath, raw, 0600); err != nil {
		t.Fatal(err)
	}
	cfg := config{dir: dir, views: SliceFlag{view}, layout: layoutPath, timeout: 30 * time.Second}
	if err := runSVG(pkg, cfg); err != nil {
		t.Fatalf("export saved arrangement: %v", err)
	}
	saved := make(map[string]Layout)
	if err := (&Server{outDir: dir}).loadLayoutFromSVG(view+".svg", saved); err != nil {
		t.Fatalf("read arrangement from exported SVG: %v", err)
	}
	drawn := saved[view]
	for id, want := range map[string]map[string]float64{"orders": movedPosition, "billing": neighborPosition} {
		position, ok := drawn[id].(map[string]any)
		if !ok || position["x"] != want["x"] || position["y"] != want["y"] {
			t.Errorf("node %s was drawn at %v instead of %v", id, position, want)
		}
	}
	if _, ok := drawn["reports"].(map[string]any); !ok {
		t.Errorf("the node added after saving the layout has no position: %v", drawn["reports"])
	}
	route, ok := drawn[edge].([]any)
	if !ok || len(route) == 0 {
		t.Fatalf("relationship %s has no bend in the SVG", edge)
	}
	point, ok := route[0].(map[string]any)
	if !ok || point["x"] != bend["x"] || point["y"] != bend["y"] {
		t.Errorf("relationship %s has bend %v instead of %v", edge, point, bend)
	}
}

// TestSVGImpliedRelationshipRoutes exports a view that shows two calls of a
// container and the relationships Model implied from them for its system, which
// the view draws as an outline. The one the design routes is drawn that way
// beside the saved positions. The other repeats a call: it is not drawn, and
// the bend it was saved with stays in the exported layout.
func TestSVGImpliedRelationshipRoutes(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}
	const (
		view   = "Order Containers"
		layout = `{"Order Containers": {
			"api": {"x": 0, "y": 0}, "billing": {"x": 1200, "y": 0},
			"e-charge-api": [{"x": 600, "y": -400}], "e-refund": [{"x": 700, "y": -150}]
		}}`
	)
	call := func(id, source string, impliedBy ...string) *mdl.Relationship {
		return &mdl.Relationship{
			ID: id, SourceID: source, DestinationID: "billing", Description: "Sends orders",
			Tags: "Relationship", ImpliedBy: impliedBy,
		}
	}
	design, err := json.Marshal(&mdl.Design{
		Name: "Store",
		Model: &mdl.Model{Systems: []*mdl.SoftwareSystem{
			{ID: "billing", Name: "Billing", Tags: "Software System"},
			{
				ID: "orders", Name: "Orders", Tags: "Software System",
				Relationships: []*mdl.Relationship{
					call("charge", "orders", "charge-api"), call("refund", "orders", "refund-api"),
				},
				Containers: []*mdl.Container{{
					ID: "api", Name: "API", Tags: "Container",
					Relationships: []*mdl.Relationship{call("charge-api", "api"), call("refund-api", "api")},
				}},
			},
		}},
		Views: &mdl.Views{Styles: &mdl.Styles{}, ContainerViews: []*mdl.ContainerView{{SoftwareSystemID: "orders", ViewProps: &mdl.ViewProps{
			Key: view, ElementViews: []*mdl.ElementView{{ID: "orders"}, {ID: "api"}, {ID: "billing"}},
			RelationshipViews: []*mdl.RelationshipView{
				{ID: "charge", Vertices: []*mdl.Vertex{{X: 700, Y: 140}}}, {ID: "charge-api"}, {ID: "refund"}, {ID: "refund-api"},
			},
		}}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	designPath, layoutPath := filepath.Join(dir, "design.json"), filepath.Join(dir, "saved.json")
	for path, content := range map[string][]byte{designPath: design, layoutPath: []byte(layout)} {
		if err := os.WriteFile(path, content, 0600); err != nil {
			t.Fatal(err)
		}
	}
	cfg := config{
		dir: dir, modelJSON: designPath, views: SliceFlag{view}, layout: layoutPath, timeout: 30 * time.Second,
	}
	if err := runSVG("", cfg); err != nil {
		t.Fatalf("export saved arrangement: %v", err)
	}
	saved := make(map[string]Layout)
	if err := (&Server{outDir: dir}).loadLayoutFromSVG(view+".svg", saved); err != nil {
		t.Fatalf("read arrangement from exported SVG: %v", err)
	}
	for entry, want := range map[string]any{
		"e-charge": []any{map[string]any{"x": 700.0, "y": 140.0}},
		"e-refund": []any{map[string]any{"x": 700.0, "y": -150.0}},
	} {
		if got := saved[view][entry]; !reflect.DeepEqual(got, want) {
			t.Errorf("the layout entry %s is %v instead of %v", entry, got, want)
		}
	}
	svg, err := os.ReadFile(filepath.Join(dir, view+".svg"))
	if err != nil {
		t.Fatal(err)
	}
	for id, drawn := range map[string]bool{"charge": true, "charge-api": true, "refund": false, "refund-api": true} {
		if got := bytes.Contains(svg, []byte(`id="`+id+`"`)); got != drawn {
			t.Errorf("the relationship %s is drawn: %t instead of %t", id, got, drawn)
		}
	}
}

// TestSVGAuthoredPresentation checks the shared renderer and its standalone
// export with explicit shapes, an image icon, content choices, and boundary colors.
func TestSVGAuthoredPresentation(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}
	width, height, labelWidth, hidden := 420, 300, 120, false
	design := &mdl.Design{
		Name: "Authored presentation",
		Model: &mdl.Model{DeploymentNodes: []*mdl.DeploymentNode{{
			ID: "service", Name: "Orders", Tags: "Deployment Node",
			InfrastructureNodes: []*mdl.InfrastructureNode{
				{ID: "store", Name: "Order store", Tags: "Infrastructure Node,store", Technology: "PostgreSQL", Description: "Private order records"},
				{ID: "worker", Name: "Worker", Tags: "Infrastructure Node,worker", Description: "Hidden description", Relationships: []*mdl.Relationship{{
					ID: "save", SourceID: "worker", DestinationID: "store", Description: "Saves orders through authenticated service", Technology: "HTTPS", Tags: "Relationship",
				}}},
			},
		}}},
		Views: &mdl.Views{
			DeploymentViews: []*mdl.DeploymentView{{ViewProps: &mdl.ViewProps{
				Key: "Authored", ElementViews: []*mdl.ElementView{{ID: "store"}, {ID: "worker"}},
				RelationshipViews: []*mdl.RelationshipView{{ID: "save"}},
			}}},
			Styles: &mdl.Styles{
				Elements: []*mdl.ElementStyle{
					{Tag: "store", Shape: mdl.ShapeCylinder, Width: &width, Height: &height, Background: "#f0f7ff", Color: "#123456", Stroke: "#456789"},
					{Tag: "worker", Shape: mdl.ShapeBox, Metadata: &hidden, Description: &hidden,
						Icon: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII="},
					{Tag: "Deployment Node", Background: "#fefce8", Stroke: "#a16207", Color: "#713f12"},
				},
				Relationships: []*mdl.RelationshipStyle{{Tag: "Relationship", Width: &labelWidth}},
			},
		},
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	server := NewServer(design)
	httpServer := &http.Server{ReadHeaderTimeout: 3 * time.Second}
	serverDone := make(chan error, 1)
	outDir := t.TempDir()
	go func() {
		serverDone <- server.ServeOnListener(outDir, "", httpServer, http.NewServeMux(), listener)
	}()
	t.Cleanup(func() {
		if err := httpServer.Close(); err != nil {
			t.Errorf("close editor server: %v", err)
		}
		if err := <-serverDone; err != nil && err != http.ErrServerClosed {
			t.Errorf("editor server: %v", err)
		}
	})
	testContext, cleanup := newChromeContext(t)
	defer cleanup()
	pageURL := fmt.Sprintf("http://%s/?id=Authored", listener.Addr().String())
	// The editor's toolbar lays out the view and saves its SVG into outDir.
	if err := chromedp.Run(testContext,
		chromedp.Navigate(pageURL),
		chromedp.WaitVisible(editorNodeSelector, chromedp.ByQuery),
		clickEditorButton(autoLayoutButton),
		clickEditorButton(saveButton),
	); err != nil {
		t.Fatalf("draw authored styles: %v", err)
	}
	file := filepath.Join(outDir, "Authored.svg")
	// Another browser proves the exported file carries its own font faces.
	exportContext, cleanupExport := newChromeContext(t)
	defer cleanupExport()
	const inspectScript = `(async () => {
		await document.fonts.ready;
		const issues = [];
		const check = (condition, issue) => {if (!condition) issues.push(issue);};
		const store = document.getElementById("store");
		const worker = document.getElementById("worker");
		const border = store.querySelector(".nodeBorder");
		check(border.tagName === "path", "explicit Cylinder shape was replaced");
		check(border.getBBox().width === 420 && border.getBBox().height === 300, "explicit dimensions changed");
		check(getComputedStyle(border).fill === "rgb(240, 247, 255)", "explicit fill changed");
		check(getComputedStyle(border).stroke === "rgb(69, 103, 137)", "explicit stroke changed");
		check(getComputedStyle(store.querySelector("text")).fill === "rgb(18, 52, 86)", "explicit text color changed");
		check(getComputedStyle(border).filter === "none", "default shadow remains");
		check(worker.querySelectorAll("text").length === 1, "hidden content remains");
		const icon = worker.querySelector("image.nodeIcon");
		check(icon?.getAttribute("href").startsWith("data:image/png;base64,"), "authored image icon missing");
		check(icon?.getBBox().width === 32 && icon?.getBBox().height === 32, "icon has no content space");
		const decodedIcon = new Image();
		decodedIcon.src = icon.getAttribute("href");
		await decodedIcon.decode();
		const boundary = document.querySelector("g.group rect");
		check(getComputedStyle(boundary).fill === "rgb(254, 252, 232)", "authored boundary fill overridden");
		check(getComputedStyle(boundary).stroke === "rgb(161, 98, 7)", "authored boundary stroke overridden");
		check(getComputedStyle(document.querySelector("g.group text")).fill === "rgb(113, 63, 18)", "authored boundary text overridden");
		check([...document.fonts].some(font => font.family === "Inter" && font.status === "loaded"), "standalone Inter font not loaded");
		check(document.getElementById("inter-font-license")?.textContent.includes("SIL OPEN FONT LICENSE Version 1.1"), "embedded font license missing");
		for (const text of document.querySelectorAll("text")) {
			check(getComputedStyle(text).fontFamily.startsWith("Inter"), "mixed diagram font");
		}
		check(document.querySelector("g.edge text").textContent.includes("[HTTPS]"), "relationship technology missing");
		const labelLines = [...document.querySelectorAll("g.edge text tspan")];
		check(labelLines.length > 2 && labelLines.every(line => line.getComputedTextLength() <= 120), "authored relationship Width ignored");
		return issues;
	})()`
	var issues []string
	if err := chromedp.Run(exportContext,
		chromedp.Navigate((&url.URL{Scheme: "file", Path: file}).String()),
		chromedp.Evaluate(inspectScript, &issues, func(params *cdruntime.EvaluateParams) *cdruntime.EvaluateParams {
			return params.WithAwaitPromise(true)
		}),
	); err != nil {
		t.Fatalf("inspect authored SVG: %v", err)
	}
	if len(issues) > 0 {
		t.Fatalf("authored presentation changed: %v", issues)
	}
}

// TestSVGHeadlessDoesNotConnectToLiveReload verifies automated rendering is
// isolated from interactive editor reloads sent on the process-wide port.
func TestSVGHeadlessDoesNotConnectToLiveReload(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}

	reloadServer := lrserver.New(lrserver.DefaultName, lrserver.DefaultPort)
	serverDone := make(chan error, 1)
	go func() {
		serverDone <- reloadServer.ListenAndServe()
	}()
	if err := waitForTCP("127.0.0.1:35729", 5*time.Second); err != nil {
		select {
		case serverErr := <-serverDone:
			t.Skipf("live-reload port unavailable: %v", serverErr)
		default:
			t.Fatalf("start live-reload server: %v", err)
		}
	}
	t.Cleanup(func() {
		if err := reloadServer.Close(); err != nil {
			t.Errorf("close live-reload server: %v", err)
		}
	})

	var connected atomic.Bool
	stopObserving := make(chan struct{})
	observerDone := make(chan struct{})
	go func() {
		defer close(observerDone)
		ticker := time.NewTicker(time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				if reloadServer.IsConnected() {
					connected.Store(true)
				}
			case <-stopObserving:
				return
			}
		}
	}()

	outDir := t.TempDir()
	cfg := config{
		dir:     outDir,
		port:    0,
		timeout: 30 * time.Second,
		views:   SliceFlag{"SystemContext"},
	}
	err := runSVG("goa.design/model/examples/basic/model", cfg)
	close(stopObserving)
	<-observerDone
	if err != nil {
		t.Fatalf("runSVG failed: %v", err)
	}
	if connected.Load() {
		t.Fatal("headless renderer connected to the interactive LiveReload server")
	}
}

func TestSVGNodeTextFits(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}

	outDir := t.TempDir()
	cfg := config{
		dir:       outDir,
		port:      0,
		direction: "DOWN",
		timeout:   30 * time.Second,
		all:       true,
	}
	if err := runSVG("goa.design/model/examples/text_fit/model", cfg); err != nil {
		t.Fatalf("runSVG failed: %v", err)
	}

	path := filepath.Join(outDir, "Text Fit.svg")
	overflows, height, boundaryIntersections, groupCount := inspectNodeTextFit(t, path)
	if len(overflows) > 0 {
		t.Fatalf("node text exceeds its border: %+v", overflows)
	}
	if height <= 180 {
		t.Fatalf("expected long-content node to grow beyond 180px, got %.1f", height)
	}
	if groupCount < 2 {
		t.Fatalf("expected at least two system boundaries, got %d", groupCount)
	}
	if len(boundaryIntersections) > 0 {
		t.Fatalf("system boundaries intersect: %v", boundaryIntersections)
	}
}

func TestSVGEdgeLabelsAvoidElements(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}

	outDir := t.TempDir()
	cfg := config{
		dir:       outDir,
		port:      0,
		direction: "DOWN",
		timeout:   30 * time.Second,
		all:       true,
	}
	if err := runSVG("goa.design/model/examples/label_collision/model", cfg); err != nil {
		t.Fatalf("runSVG failed: %v", err)
	}

	path := filepath.Join(outDir, "Label Collision.svg")
	if collisions := inspectEdgeLabelCollisions(t, path); len(collisions) > 0 {
		t.Fatalf("relationship labels overlap diagram elements: %v", collisions)
	}
	if overflows := inspectEdgeLabelCanvasOverflows(t, path); len(overflows) > 0 {
		t.Fatalf("relationship labels exceed the exported SVG canvas: %v", overflows)
	}
}

func inspectNodeTextFit(t *testing.T, path string) ([]nodeOverflow, float64, []string, int) {
	t.Helper()

	testContext, cleanup := newChromeContext(t)
	defer cleanup()

	var overflows []nodeOverflow
	var height float64
	var boundaryIntersections []string
	var groupCount int
	fileURL := (&url.URL{Scheme: "file", Path: path}).String()
	const overflowScript = `(() => {
		const tolerance = 0.5;
		return [...document.querySelectorAll("g.node")].flatMap((node) => {
			const border = node.querySelector(".nodeBorder");
			const texts = [...node.querySelectorAll("text")];
			if (!border || texts.length === 0) return [];
			const rect = border.getBoundingClientRect();
			const boxes = texts.map((text) => text.getBoundingClientRect());
			const left = Math.min(...boxes.map((box) => box.left));
			const top = Math.min(...boxes.map((box) => box.top));
			const right = Math.max(...boxes.map((box) => box.right));
			const bottom = Math.max(...boxes.map((box) => box.bottom));
			const overflow = {
				name: texts[0].textContent.trim(),
				top: Math.max(0, rect.top - top),
				right: Math.max(0, right - rect.right),
				bottom: Math.max(0, bottom - rect.bottom),
				left: Math.max(0, rect.left - left),
			};
			return overflow.top > tolerance || overflow.right > tolerance ||
				overflow.bottom > tolerance || overflow.left > tolerance
				? [overflow]
				: [];
		});
	})()`
	const boundaryScript = `(() => {
		const groups = [...document.querySelectorAll("g.group")].map((group) => ({
			name: group.querySelector("text")?.textContent.trim() || group.id || "group",
			rect: group.querySelector("rect").getBoundingClientRect(),
		}));
		const intersections = [];
		for (let i = 0; i < groups.length; i++) {
			for (let j = i + 1; j < groups.length; j++) {
				const width = Math.max(0,
					Math.min(groups[i].rect.right, groups[j].rect.right) -
					Math.max(groups[i].rect.left, groups[j].rect.left));
				const height = Math.max(0,
					Math.min(groups[i].rect.bottom, groups[j].rect.bottom) -
					Math.max(groups[i].rect.top, groups[j].rect.top));
				if (width > 0.5 && height > 0.5) {
					intersections.push(groups[i].name + " / " + groups[j].name);
				}
			}
		}
		return intersections;
	})()`

	if err := chromedp.Run(testContext,
		chromedp.Navigate(fileURL),
		chromedp.WaitVisible("g.node", chromedp.ByQuery),
		chromedp.Evaluate(overflowScript, &overflows),
		chromedp.Evaluate(`document.querySelector("g.node .nodeBorder").getBBox().height`, &height),
		chromedp.Evaluate(boundaryScript, &boundaryIntersections),
		chromedp.Evaluate(`document.querySelectorAll("g.group").length`, &groupCount),
	); err != nil {
		t.Fatalf("inspect generated SVG: %v", err)
	}

	return overflows, height, boundaryIntersections, groupCount
}

func inspectEdgeLabelCollisions(t *testing.T, path string) []string {
	t.Helper()
	testContext, cleanup := newChromeContext(t)
	defer cleanup()

	var collisions []string
	fileURL := (&url.URL{Scheme: "file", Path: path}).String()
	const collisionScript = `(() => {
		const tolerance = 1;
		const overlaps = (first, second) =>
			Math.min(first.right, second.right) - Math.max(first.left, second.left) > tolerance &&
			Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top) > tolerance;
		const nodes = [...document.querySelectorAll("g.node")].map((node) => ({
			name: node.querySelector("[data-field=name]")?.textContent.trim() || node.id,
			rect: node.querySelector(".nodeBorder")?.getBoundingClientRect(),
		})).filter((node) => node.rect);
		const labels = [...document.querySelectorAll("g.edge")].map((edge) => ({
			name: edge.querySelector(":scope > text")?.textContent.trim() || edge.id,
			rect: edge.querySelector(":scope > rect")?.getBoundingClientRect(),
		})).filter((label) => label.rect);
		const collisions = labels.flatMap((label) =>
			nodes.filter((node) => overlaps(label.rect, node.rect))
				.map((node) => label.name + " / node: " + node.name));
		for (let first = 0; first < labels.length; first++) {
			for (let second = first + 1; second < labels.length; second++) {
				if (overlaps(labels[first].rect, labels[second].rect)) {
					collisions.push(labels[first].name + " / label: " + labels[second].name);
				}
			}
		}
		return collisions;
	})()`
	if err := chromedp.Run(testContext,
		chromedp.Navigate(fileURL),
		chromedp.WaitVisible("g.edge", chromedp.ByQuery),
		chromedp.Evaluate(collisionScript, &collisions),
	); err != nil {
		t.Fatalf("inspect relationship label collisions: %v", err)
	}
	return collisions
}

// inspectEdgeLabelCanvasOverflows returns labels clipped by the exported SVG.
func inspectEdgeLabelCanvasOverflows(t *testing.T, path string) []string {
	t.Helper()
	testContext, cleanup := newChromeContext(t)
	defer cleanup()

	var overflows []string
	fileURL := (&url.URL{Scheme: "file", Path: path}).String()
	const overflowScript = `(() => {
		const tolerance = 0.5;
		const canvas = document.querySelector("svg#graph").getBoundingClientRect();
		return [...document.querySelectorAll("g.edge")].flatMap((edge) => {
			const label = edge.querySelector(":scope > rect");
			if (!label) return [];
			const rect = label.getBoundingClientRect();
			if (rect.left >= canvas.left - tolerance &&
				rect.top >= canvas.top - tolerance &&
				rect.right <= canvas.right + tolerance &&
				rect.bottom <= canvas.bottom + tolerance) {
				return [];
			}
			return [edge.querySelector(":scope > text")?.textContent.trim() || edge.id];
		});
	})()`
	if err := chromedp.Run(testContext,
		chromedp.Navigate(fileURL),
		chromedp.WaitVisible("g.edge", chromedp.ByQuery),
		chromedp.Evaluate(overflowScript, &overflows),
	); err != nil {
		t.Fatalf("inspect relationship label canvas bounds: %v", err)
	}
	return overflows
}

// inspectNodeArrangement measures orientation and separation in the SVG's layout units.
func inspectNodeArrangement(t *testing.T, path string) nodeArrangement {
	t.Helper()
	testContext, cleanup := newChromeContext(t)
	defer cleanup()

	var arrangement nodeArrangement
	fileURL := (&url.URL{Scheme: "file", Path: path}).String()
	const arrangementScript = `(() => {
		const nodes = [...document.querySelectorAll("g.node")];
		if (nodes.length < 2) throw new Error("at least two nodes are needed");
		const first = nodes[0].getBoundingClientRect();
		const second = nodes[1].getBoundingClientRect();
		const deltaX = Math.abs(
			(first.left + first.right) / 2 - (second.left + second.right) / 2);
		const deltaY = Math.abs(
			(first.top + first.bottom) / 2 - (second.top + second.bottom) / 2);
		const scale = nodes[0].getScreenCTM().a;
		return deltaX > deltaY ? {
			orientation: "horizontal",
			gap: Math.max(first.left - second.right, second.left - first.right) / scale,
		} : {
			orientation: "vertical",
			gap: Math.max(first.top - second.bottom, second.top - first.bottom) / scale,
		};
	})()`
	if err := chromedp.Run(testContext,
		chromedp.Navigate(fileURL),
		chromedp.WaitVisible("g.node", chromedp.ByQuery),
		chromedp.Evaluate(arrangementScript, &arrangement),
	); err != nil {
		t.Fatalf("inspect node arrangement: %v", err)
	}
	return arrangement
}

// inspectArrowMarkerIssues checks that standalone SVG relationships resolve
// their marker references to one visible arrowhead definition.
func inspectArrowMarkerIssues(t *testing.T, path string) []string {
	t.Helper()
	testContext, cleanup := newChromeContext(t)
	defer cleanup()

	var issues []string
	fileURL := (&url.URL{Scheme: "file", Path: path}).String()
	const markerScript = `(() => {
		const markerPath = document.querySelector("defs marker#arrow path");
		if (!markerPath) return ["missing arrow marker definition"];
		const markerFill = getComputedStyle(markerPath).fill;
		const issues = markerFill && markerFill !== "none"
			? []
			: ["arrow marker has no visible fill"];
		for (const path of document.querySelectorAll("g.edge > path")) {
			if (!getComputedStyle(path).markerEnd.includes("#arrow")) {
				issues.push("edge " + (path.parentElement?.id || "unknown") + " does not resolve #arrow");
			}
		}
		return issues;
	})()`
	if err := chromedp.Run(testContext,
		chromedp.Navigate(fileURL),
		chromedp.WaitVisible("g.edge", chromedp.ByQuery),
		chromedp.Evaluate(markerScript, &issues),
	); err != nil {
		t.Fatalf("inspect relationship arrow markers: %v", err)
	}
	return issues
}

func inspectVerticalEdgeLabelOverlaps(t *testing.T, path string) []verticalEdgeLabelOverlap {
	t.Helper()

	testContext, cleanup := newChromeContext(t)
	defer cleanup()

	var overlaps []verticalEdgeLabelOverlap
	fileURL := (&url.URL{Scheme: "file", Path: path}).String()
	const overlapScript = `(() => {
		const minimumGap = 4;
		return [...document.querySelectorAll("g.edge[data-from][data-to]")].flatMap((edge) => {
			const source = document.getElementById(edge.dataset.from);
			const destination = document.getElementById(edge.dataset.to);
			const label = edge.querySelector(":scope > rect");
			if (!source || !destination || !label) return [];

			const sourceRect = source.getBoundingClientRect();
			const destinationRect = destination.getBoundingClientRect();
			const sourceX = (sourceRect.left + sourceRect.right) / 2;
			const destinationX = (destinationRect.left + destinationRect.right) / 2;
			const sourceY = (sourceRect.top + sourceRect.bottom) / 2;
			const destinationY = (destinationRect.top + destinationRect.bottom) / 2;
			if (Math.abs(sourceX - destinationX) > 0.5 ||
				Math.abs(sourceY - destinationY) <= 0.5) {
				return [];
			}

			const labelRect = label.getBoundingClientRect();
			if (labelRect.left - sourceX >= minimumGap ||
				sourceX - labelRect.right >= minimumGap) {
				return [];
			}
			return [{
				source: edge.dataset.from,
				destination: edge.dataset.to,
				lineX: sourceX,
				labelLeft: labelRect.left,
				labelRight: labelRect.right,
			}];
		});
	})()`
	if err := chromedp.Run(testContext,
		chromedp.Navigate(fileURL),
		chromedp.WaitVisible("g.edge", chromedp.ByQuery),
		chromedp.Evaluate(overlapScript, &overlaps),
	); err != nil {
		t.Fatalf("inspect vertical relationship labels: %v", err)
	}
	return overlaps
}

// waitForTCP waits until a local test server accepts connections.
func waitForTCP(address string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		connection, err := net.DialTimeout("tcp", address, 100*time.Millisecond)
		if err == nil {
			if closeErr := connection.Close(); closeErr != nil {
				return closeErr
			}
			return nil
		}
		time.Sleep(10 * time.Millisecond)
	}
	return fmt.Errorf("timeout waiting for %s", address)
}

func newChromeContext(t *testing.T) (context.Context, func()) {
	t.Helper()

	options := append(chromedp.DefaultExecAllocatorOptions[:],
		chromedp.DisableGPU,
		chromedp.Flag("no-sandbox", true),
		chromedp.Flag("disable-setuid-sandbox", true),
	)
	if chromeBin := os.Getenv("CHROME_BIN"); chromeBin != "" {
		options = append(options, chromedp.ExecPath(chromeBin))
	}
	allocatorContext, cancelAllocator := chromedp.NewExecAllocator(context.Background(), options...)
	browserContext, cancelBrowser := chromedp.NewContext(allocatorContext)
	testContext, cancelTest := context.WithTimeout(browserContext, 30*time.Second)
	cleanup := func() {
		cancelTest()
		cancelBrowser()
		cancelAllocator()
	}
	return testContext, cleanup
}

// clickEditorButton clicks one editor toolbar button and waits until the editor
// enables it again, which happens once the layout or save it started finishes.
// It fails, naming the selector, when the button is missing or stays disabled
// for 15 seconds.
func clickEditorButton(selector string) chromedp.Action {
	var finished bool
	script := fmt.Sprintf(`new Promise((resolve, reject) => {
		const selector = %q;
		const button = document.querySelector(selector);
		if (!button) {
			reject(new Error("no editor button matches " + selector));
			return;
		}
		const observer = new MutationObserver(records => {
			if (records.some(record => record.oldValue !== null)) {
				observer.disconnect();
				clearTimeout(timer);
				resolve(true);
			}
		});
		const timer = setTimeout(() => {
			observer.disconnect();
			reject(new Error("editor button " + selector + " was not enabled again within 15 seconds"));
		}, 15000);
		observer.observe(button, {attributeFilter: ["disabled"], attributeOldValue: true});
		button.click();
	})`, selector)
	return chromedp.Evaluate(script, &finished, func(params *cdruntime.EvaluateParams) *cdruntime.EvaluateParams {
		return params.WithAwaitPromise(true)
	})
}

func svgLinks(t *testing.T, path string) []string {
	t.Helper()
	file, err := os.Open(path)
	if err != nil {
		t.Fatalf("open svg: %v", err)
	}
	defer func() {
		if err := file.Close(); err != nil {
			t.Errorf("close svg: %v", err)
		}
	}()

	var links []string
	decoder := xml.NewDecoder(file)
	for {
		token, err := decoder.Token()
		if err == io.EOF {
			return links
		}
		if err != nil {
			t.Fatalf("decode svg: %v", err)
		}
		start, ok := token.(xml.StartElement)
		if !ok || start.Name.Local != "a" {
			continue
		}
		for _, attr := range start.Attr {
			if attr.Name.Local == "href" {
				links = append(links, attr.Value)
			}
		}
	}
}
