package svg

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"goa.design/model/codegen"
	"goa.design/model/mdl"
)

// observedAssets signals when the browser opens the test render page.
type observedAssets struct {
	fs.FS
	opened chan struct{}
}

// TestRenderRejectsInvalidInput checks refusals before any browser starts.
func TestRenderRejectsInvalidInput(t *testing.T) {
	const valid = `{"model":{},"views":{"systemContextViews":[{"key":"Context"}]}}`
	tests := []struct {
		name    string
		model   string
		options Options
		want    string
	}{
		{name: "malformed JSON", model: `{"model":`, want: "decode Model JSON"},
		{name: "missing model", model: `{"views":{}}`, want: "must contain a model and its views"},
		{name: "missing views", model: `{"model":{}}`, want: "must contain a model and its views"},
		{name: "unknown view", model: valid, options: Options{Views: []string{"Missing"}}, want: `unknown view "Missing"`},
		{name: "layout not object", model: valid, options: Options{LayoutJSON: `[]`}, want: "decode saved SVG layout"},
		{name: "layout view null", model: valid, options: Options{LayoutJSON: `{"Context":null}`}, want: "must be an object"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			result, err := Render(t.Context(), test.model, test.options)
			if len(result) != 0 || err == nil || !strings.Contains(err.Error(), test.want) {
				t.Fatalf("want %q, got %d diagrams and %v", test.want, len(result), err)
			}
		})
	}
}

// TestRenderConcurrentLayouts selects the same view twice with different
// arrangements and checks the positions in each returned SVG.
func TestRenderConcurrentLayouts(t *testing.T) {
	chrome := testBrowser(t)
	data, err := codegen.JSON("goa.design/model/cmd/mdl/testdata/savedlayout", false)
	if err != nil {
		t.Fatal(err)
	}
	const view = "Store"
	for _, x := range []int{500, 900} {
		t.Run(fmt.Sprint(x), func(t *testing.T) {
			t.Parallel()
			ctx, cancel := context.WithTimeout(t.Context(), 40*time.Second)
			defer cancel()
			diagrams, err := Render(ctx, string(data), Options{
				Views: []string{view}, BrowserPath: chrome,
				LayoutJSON: fmt.Sprintf(`{"Store":{"orders":{"x":%d,"y":600},"billing":{"x":2500,"y":600}}}`, x),
			})
			if err != nil || len(diagrams) != 1 || diagrams[0].View != view {
				t.Fatalf("render %q: got %d diagrams and %v", view, len(diagrams), err)
			}
			_, tail, found := strings.Cut(string(diagrams[0].SVG), `<script type="application/json"><![CDATA[`)
			raw, _, closed := strings.Cut(tail, "]]></script>")
			if !found || !closed {
				t.Fatal("the returned SVG has no arrangement")
			}
			var result struct {
				Layout map[string]json.RawMessage `json:"layout"`
			}
			if err := json.Unmarshal([]byte(raw), &result); err != nil {
				t.Fatal(err)
			}
			var position struct{ X, Y int }
			if err := json.Unmarshal(result.Layout["orders"], &position); err != nil {
				t.Fatal(err)
			}
			if position.X != x || position.Y != 600 {
				t.Fatalf("want orders at (%d, 600), got %+v", x, position)
			}
		})
	}
}

// TestRenderCancellationStopsWaiting cancels a render after Chrome requests
// the page and before the renderer has received an SVG result.
func TestRenderCancellationStopsWaiting(t *testing.T) {
	const model = `{"model":{},"views":{"systemContextViews":[{"key":"Context"}]}}`
	chrome := testBrowser(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	assets := observedAssets{
		FS:     fstest.MapFS{"headless.html": {Data: []byte("<!doctype html><title>Waiting to render</title>")}},
		opened: make(chan struct{}, 1),
	}
	done := make(chan error, 1)
	go func() {
		_, err := Render(ctx, model, Options{
			BrowserPath: chrome, Assets: assets, Timeout: time.Minute,
		})
		done <- err
	}()
	select {
	case <-assets.opened:
	case err := <-done:
		t.Fatalf("render ended before navigating: %v", err)
	case <-time.After(20 * time.Second):
		t.Fatal("the browser did not request the render page")
	}
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("want context cancellation, got %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("render did not return after cancellation")
	}
}

// Open signals when Chrome requests the headless entry page.
func (assets observedAssets) Open(name string) (fs.File, error) {
	if name == "headless.html" {
		select {
		case assets.opened <- struct{}{}:
		default:
		}
	}
	return assets.FS.Open(name)
}

func TestCollectViewKeys(t *testing.T) {
	d := &mdl.Design{
		Views: &mdl.Views{
			LandscapeViews: []*mdl.LandscapeView{
				{ViewProps: &mdl.ViewProps{Key: "L1"}},
			},
			ContextViews: []*mdl.ContextView{
				{ViewProps: &mdl.ViewProps{Key: "C1"}},
			},
			ContainerViews: []*mdl.ContainerView{
				{ViewProps: &mdl.ViewProps{Key: "Ct1"}},
			},
			ComponentViews: []*mdl.ComponentView{
				{ViewProps: &mdl.ViewProps{Key: "Cm1"}},
			},
			DynamicViews: []*mdl.DynamicView{
				{ViewProps: &mdl.ViewProps{Key: "D1"}},
			},
			DeploymentViews: []*mdl.DeploymentView{
				{ViewProps: &mdl.ViewProps{Key: "Dp1"}},
			},
			FilteredViews: []*mdl.FilteredView{
				{Key: "F1"},
			},
		},
	}

	keys := collectViewKeys(d, false)
	if len(keys) != 7 {
		t.Fatalf("expected 7 keys, got %d: %v", len(keys), keys)
	}

	want := map[string]bool{"L1": true, "C1": true, "Ct1": true, "Cm1": true, "D1": true, "Dp1": true, "F1": true}
	for _, k := range keys {
		if !want[k] {
			t.Fatalf("unexpected key %q in %v", k, keys)
		}
		delete(want, k)
	}
	if len(want) != 0 {
		t.Fatalf("missing keys: %v", want)
	}

	keys = collectViewKeys(d, true)
	if len(keys) != 1 || keys[0] != "D1" {
		t.Fatalf("expected just the dynamic view D1 for sequence export, got %v", keys)
	}
}

func TestNormalizeLayoutDirection(t *testing.T) {
	tests := []struct {
		name      string
		input     string
		expected  string
		shouldErr bool
	}{
		{name: "view default", input: "", expected: ""},
		{name: "explicit direction", input: "RIGHT", expected: "RIGHT"},
		{name: "case normalization", input: "left", expected: "LEFT"},
		{name: "invalid direction", input: "diagonal", shouldErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			actual, err := normalizeLayoutDirection(test.input)
			if test.shouldErr {
				if err == nil {
					t.Fatal("expected an error")
				}
				return
			}
			if err != nil {
				t.Fatalf("normalize direction: %v", err)
			}
			if actual != test.expected {
				t.Fatalf("expected %q, got %q", test.expected, actual)
			}
		})
	}
}

func TestHeadlessRenderURL(t *testing.T) {
	actual := headlessRenderURL(
		"http://127.0.0.1:1234",
		"digest",
		"Orders & Fulfillment",
		"RIGHT",
		true,
		false,
		true,
	)
	expected := "http://127.0.0.1:1234/headless.html?" +
		"compact=true&digest=digest&direction=RIGHT&layout=true&view=Orders+%26+Fulfillment"
	if actual != expected {
		t.Fatalf("expected %q, got %q", expected, actual)
	}
}

func TestHeadlessSequenceRenderURL(t *testing.T) {
	actual := headlessRenderURL("http://127.0.0.1:1234", "digest", "Order flow", "", false, true, false)
	expected := "http://127.0.0.1:1234/headless.html?digest=digest&sequence=true&view=Order+flow"
	if actual != expected {
		t.Fatalf("expected %q, got %q", expected, actual)
	}
}

func TestChromedpExecNavigatesDirectPage(t *testing.T) {
	chrome := testBrowser(t)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		_, err := fmt.Fprint(w, "<!doctype html><html><body>ready</body></html>")
		if err != nil {
			t.Errorf("write direct page: %v", err)
		}
	}))
	defer server.Close()

	timeout := 30 * time.Second
	err := withChromedp(t.Context(), Options{Timeout: timeout, BrowserPath: chrome}, func(exec navigateExec) error {
		return exec(server.URL, timeout)
	})
	if err != nil {
		t.Fatalf("navigate direct page: %v", err)
	}
}

// testBrowser selects the browser used for rendering tests.
func testBrowser(t *testing.T) string {
	t.Helper()
	if path := os.Getenv("CHROME_BIN"); path != "" {
		return path
	}
	for _, name := range []string{"google-chrome", "chromium", "chromium-browser"} {
		if path, err := exec.LookPath(name); err == nil {
			return path
		}
	}
	t.Skip("Chrome or Chromium is required for this test")
	return ""
}
