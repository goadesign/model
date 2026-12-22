package main

import (
	"fmt"
	"net"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/chromedp/chromedp"
)

// pageScrollRange reports how far the document can scroll after a diagram
// was drawn, and the drawn label lines that text measurement produced.
type pageScrollRange struct {
	// Vertical is how many pixels the document scrolls vertically.
	Vertical float64 `json:"vertical"`
	// Horizontal is how many pixels the document scrolls horizontally.
	Horizontal float64 `json:"horizontal"`
	// Lines is the number of text lines drawn in the diagram's nodes.
	Lines int `json:"lines"`
}

// TestDrawnDiagramAddsNoScrollRange draws a view in the editor page and checks
// that measuring its text left the document without any scroll range: the
// hidden element that measures text must not extend the page that hosts the
// diagram. The embeddable viewer measures text with the same code, so a page
// that embeds it depends on this too.
func TestDrawnDiagramAddsNoScrollRange(t *testing.T) {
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
	pageURL := fmt.Sprintf("http://%s/?id=%s", listener.Addr().String(), url.QueryEscape("SystemContext"))
	const script = `(() => {
		const root = document.scrollingElement;
		return {
			vertical: root.scrollHeight - root.clientHeight,
			horizontal: root.scrollWidth - root.clientWidth,
			lines: document.querySelectorAll("` + editorNodeSelector + ` text tspan, ` + editorNodeSelector + ` text:not(:has(tspan))").length,
		};
	})()`
	var scrollRange pageScrollRange
	if err := chromedp.Run(
		testContext,
		// The editor's toolbar alone is wider than the default 800 px window.
		chromedp.EmulateViewport(1280, 800),
		chromedp.Navigate(pageURL),
		chromedp.Poll(editorDrawnScript, nil),
		chromedp.Evaluate(script, &scrollRange),
	); err != nil {
		t.Fatalf("draw the view and read the page's scroll range: %v", err)
	}
	if scrollRange.Lines == 0 {
		t.Fatal("the drawn view has no text lines, so nothing was measured")
	}
	if scrollRange.Vertical != 0 || scrollRange.Horizontal != 0 {
		t.Errorf("drawing the view left the page a scroll range of %.0f px down and %.0f px across",
			scrollRange.Vertical, scrollRange.Horizontal)
	}
}
