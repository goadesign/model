package main

import (
	"fmt"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/chromedp/chromedp"
)

type componentRendering struct {
	Groups []string `json:"groups"`
	Nodes  []string `json:"nodes"`
	Edges  []string `json:"edges"`
}

// TestComponentBoundariesRendered proves the editor and CLI use the same real
// component owners, preserve neighboring containers as separate elements, and
// end a relationship with a system on the boundary drawn around its containers.
func TestComponentBoundariesRendered(t *testing.T) {
	if !hasChrome() {
		t.Skip("skipping: Chrome/Chromium not available in PATH")
	}
	const pkg = "goa.design/model/examples/component_boundaries/model"
	outDir := t.TempDir()
	if err := runSVG(pkg, config{dir: outDir, port: 0, timeout: 30 * time.Second, all: true}); err != nil {
		t.Fatalf("render component views: %v", err)
	}
	design, err := loadDesign(pkg, false)
	if err != nil {
		t.Fatalf("load component views: %v", err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen: %v", err)
	}
	server := NewServer(design)
	httpServer := &http.Server{ReadHeaderTimeout: 3 * time.Second}
	mux := http.NewServeMux()
	mux.Handle("/exports/", http.StripPrefix("/exports/", http.FileServer(http.Dir(outDir))))
	// The editor saves into its own directory so it keeps the CLI files intact.
	editorDir := t.TempDir()
	serverDone := make(chan error, 1)
	go func() {
		serverDone <- server.ServeOnListener(editorDir, "", httpServer, mux, listener)
	}()
	t.Cleanup(func() {
		if err := httpServer.Close(); err != nil {
			t.Errorf("close editor server: %v", err)
		}
		if err := <-serverDone; err != nil && err != http.ErrServerClosed {
			t.Errorf("editor server: %v", err)
		}
	})
	for _, test := range []struct {
		view   string
		groups []string
		nodes  []string
		edges  []string
	}{
		{"Owner Boundary", []string{"Application: Handler,Store"},
			[]string{"Database", "Handler", "Store", "Web Client", "Worker"},
			[]string{"Handler -> Worker", "Store -> Database"}},
		{"External Boundaries", []string{"Application: Handler,Store", "Jobs: Worker"},
			[]string{"Database", "Handler", "Store", "Web Client", "Worker"},
			[]string{"Handler -> Worker", "Store -> Database"}},
		{"Container Node", []string{"Application: Handler,Store"},
			[]string{"Database", "Handler", "Jobs", "Store", "Worker"},
			[]string{"Handler -> Jobs", "Handler -> Worker", "Store -> Database"}},
		{"System Boundary", []string{"Product: Application,Database,Web Client"},
			[]string{"Application", "Database", "Support Engineer", "Web Client"},
			[]string{"Support Engineer -> Product", "Support Engineer -> Web Client"}},
	} {
		t.Run(test.view, func(t *testing.T) {
			ctx, cleanup := newChromeContext(t)
			defer cleanup()
			pageURL := fmt.Sprintf("http://%s/?id=%s", listener.Addr().String(), url.QueryEscape(test.view))
			// The editor's toolbar lays out the view and saves its SVG into editorDir.
			if err := chromedp.Run(ctx,
				chromedp.Navigate(pageURL),
				chromedp.WaitVisible(editorNodeSelector, chromedp.ByQuery),
				clickEditorButton(autoLayoutButton),
				clickEditorButton(saveButton),
			); err != nil {
				t.Fatalf("render editor component view: %v", err)
			}
			exported, err := os.ReadFile(filepath.Join(editorDir, test.view+".svg"))
			if err != nil {
				t.Fatalf("read editor export: %v", err)
			}
			editorPath := filepath.Join(outDir, "editor-"+test.view+".svg")
			if err := os.WriteFile(editorPath, exported, 0600); err != nil {
				t.Fatalf("save editor export: %v", err)
			}
			// Inspect real SVG rectangles after export. A missing boundary or a
			// neighboring element inside the wrong boundary changes these groups.
			// A relationship with a boundary is listed only if it stops at its outline.
			const inspectScript = `(() => {
				const nodes = [...document.querySelectorAll("g.node")].map(node => ({
					id: node.id,
					name: node.querySelector('[data-field="name"]').textContent.trim(),
					box: node.querySelector(".nodeBorder").getBoundingClientRect(),
				}));
				const names = new Map(nodes.map(node => [node.id, node.name]));
				const outlines = new Map();
				const groups = [...document.querySelectorAll("g.group")].map(group => {
					const box = group.querySelector("rect").getBoundingClientRect();
					names.set(group.id, group.querySelector("text").textContent.trim());
					outlines.set(group.id, box);
					const members = nodes.filter(node => node.box.left >= box.left - 0.5 &&
						node.box.right <= box.right + 0.5 && node.box.top >= box.top - 0.5 &&
						node.box.bottom <= box.bottom + 0.5).map(node => node.name).sort();
					return group.querySelector("text").textContent.trim() + ": " + members.join(",");
				}).sort();
				const meets = (edge, id, at) => {
					const box = outlines.get(id);
					if (!box) return true;
					const path = edge.querySelector("path.edge");
					const {x, y} = path.getPointAtLength(at * path.getTotalLength()).matrixTransform(path.getScreenCTM());
					return Math.abs(Math.max(box.left - x, x - box.right, box.top - y, y - box.bottom)) < 1;
				};
				const edges = [...document.querySelectorAll("g.edge")]
					.filter(edge => meets(edge, edge.dataset.from, 0) && meets(edge, edge.dataset.to, 1))
					.map(edge => names.get(edge.dataset.from) + " -> " + names.get(edge.dataset.to)).sort();
				return {groups, nodes: nodes.map(node => node.name).sort(), edges};
			})()`
			want := componentRendering{Groups: test.groups, Nodes: test.nodes, Edges: test.edges}
			// Export inspection uses another browser so the editor can retain its
			// unsaved-layout navigation protection.
			exportContext, cleanupExports := newChromeContext(t)
			defer cleanupExports()
			for _, svgPath := range []string{filepath.Join(outDir, test.view+".svg"), editorPath} {
				var got componentRendering
				fileURL := fmt.Sprintf("http://%s/exports/%s", listener.Addr().String(), url.PathEscape(filepath.Base(svgPath)))
				if err := chromedp.Run(exportContext,
					chromedp.Navigate(fileURL),

					chromedp.Evaluate(inspectScript, &got),
				); err != nil {
					t.Fatalf("inspect component SVG: %v", err)
				}
				if !reflect.DeepEqual(got, want) {
					t.Errorf("%s: got %+v, want %+v", filepath.Base(svgPath), got, want)
				}
			}
		})
	}
}
