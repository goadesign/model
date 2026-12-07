// Package svg renders evaluated Model diagrams through a headless browser.
package svg

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"goa.design/model/cmd/mdl/webapp"
	"goa.design/model/mdl"
)

type (
	// Options selects the views and presentation for one export.
	Options struct {
		// Views lists the view keys in render order. An empty list selects all.
		Views []string
		// All renders every view after checking any keys given in Views.
		All bool
		// LayoutJSON supplies saved spatial arrangements keyed by view.
		LayoutJSON string
		// Direction overrides the view's auto-layout direction when set.
		Direction string
		// Compact enables the browser's compact automatic layout.
		Compact bool
		// Sequence draws dynamic views as sequences. It excludes LayoutJSON.
		Sequence bool
		// Timeout bounds each view. Zero uses twenty seconds.
		Timeout time.Duration
		// BrowserPath selects a Chrome or Chromium executable when set.
		BrowserPath string
		// Debug receives browser diagnostics and must support concurrent writes.
		Debug io.Writer
		// Port selects a loopback port. Zero requests one from the OS.
		Port int
		// Assets overrides the embedded application during development.
		Assets fs.FS
	}

	// Diagram holds the standalone SVG rendered for one Model view.
	Diagram struct {
		// View is the exact key in the input Model.
		View string
		// SVG contains the complete standalone document.
		SVG []byte
	}
)

// Render draws views from evaluated Model JSON, such as the output of mdl gen.
// It returns the completed diagrams in render order, including any completed
// before an error. Render closes its loopback listener and browser before
// returning. It never writes the design, layout, or rendered diagrams to disk.
func Render(ctx context.Context, modelJSON string, options Options) (diagrams []Diagram, retErr error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	views, err := selectViews(modelJSON, options)
	if err != nil {
		return nil, err
	}
	if err := validateLayout(options.LayoutJSON, options.Sequence); err != nil {
		return nil, err
	}
	direction, err := normalizeLayoutDirection(options.Direction)
	if err != nil {
		return nil, err
	}
	if options.Timeout == 0 {
		options.Timeout = 20 * time.Second
	}
	if options.Timeout < 0 {
		return nil, errors.New("render timeout must be positive")
	}
	if options.Assets == nil {
		options.Assets = webapp.Assets()
	}

	broker := newRenderBroker()
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServer(http.FS(options.Assets)))
	mux.HandleFunc("GET /data/model.json", jsonInput(modelJSON))
	if options.LayoutJSON != "" {
		mux.HandleFunc("GET /data/layout.json", jsonInput(options.LayoutJSON))
	}
	mux.HandleFunc("/headless/result", broker.handleResult)
	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(options.Port)))
	if err != nil {
		return nil, fmt.Errorf("bind headless server: %w", err)
	}
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 3 * time.Second}
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	defer func() { retErr = errors.Join(retErr, closeServer(server, done)) }()

	digest := fmt.Sprintf("%x", sha256.Sum256([]byte(modelJSON)))
	baseURL := "http://" + listener.Addr().String()
	diagrams = make([]Diagram, 0, len(views))
	err = withChromedp(ctx, options, func(navigate navigateExec) error {
		for _, view := range views {
			url := headlessRenderURL(baseURL, digest, view, direction, options.Compact, options.Sequence, options.LayoutJSON != "")
			rendered, err := renderView(ctx, broker, navigate, view, digest, url, options.Timeout)
			if err != nil {
				return fmt.Errorf("render %q: %w", view, err)
			}
			diagrams = append(diagrams, Diagram{View: view, SVG: []byte(rendered)})
		}
		return nil
	})
	return diagrams, err
}

// selectViews reads the view keys from the evaluated Model and verifies the
// rendering request before starting the browser.
func selectViews(modelJSON string, options Options) ([]string, error) {
	var design mdl.Design
	if err := json.Unmarshal([]byte(modelJSON), &design); err != nil {
		return nil, fmt.Errorf("decode Model JSON: %w", err)
	}
	if design.Model == nil || design.Views == nil {
		return nil, errors.New("design JSON must contain a model and its views")
	}
	keys := collectViewKeys(&design, options.Sequence)
	if len(keys) == 0 {
		if options.Sequence {
			return nil, errors.New("the design has no dynamic views to draw as sequences")
		}
		return nil, errors.New("the design has no views to draw")
	}
	for _, view := range options.Views {
		if !slices.Contains(keys, view) {
			return nil, fmt.Errorf("unknown view %q; known views: %s", view, strings.Join(keys, ", "))
		}
	}
	if options.All || len(options.Views) == 0 {
		return keys, nil
	}
	return options.Views, nil
}

// validateLayout checks the layout envelope before serving the original bytes.
func validateLayout(layout string, sequence bool) error {
	if layout == "" {
		return nil
	}
	if sequence {
		return errors.New("saved spatial layout cannot be used with sequence views")
	}
	var views map[string]map[string]json.RawMessage
	if err := json.Unmarshal([]byte(layout), &views); err != nil {
		return fmt.Errorf("decode saved SVG layout: %w", err)
	}
	if views == nil {
		return errors.New("saved SVG layout must be an object keyed by view")
	}
	for key, view := range views {
		if view == nil {
			return fmt.Errorf("saved SVG layout view %q must be an object", key)
		}
	}
	return nil
}

// jsonInput serves one fixed render input for the lifetime of the request.
func jsonInput(data string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		http.ServeContent(w, r, "", time.Time{}, strings.NewReader(data))
	}
}

// closeServer closes the render listener and joins its serve loop.
func closeServer(server *http.Server, done <-chan error) error {
	closeErr := server.Close()
	select {
	case err := <-done:
		if errors.Is(err, http.ErrServerClosed) {
			return closeErr
		}
		return errors.Join(closeErr, fmt.Errorf("headless server: %w", err))
	case <-time.After(2 * time.Second):
		return errors.Join(closeErr, errors.New("timeout stopping headless server"))
	}
}

// collectViewKeys lists the views available for the requested presentation.
func collectViewKeys(d *mdl.Design, sequence bool) []string {
	var keys []string
	if d.Views == nil {
		return keys
	}
	add := func(vs []*mdl.ViewProps) {
		for _, vp := range vs {
			if vp != nil && vp.Key != "" {
				keys = append(keys, vp.Key)
			}
		}
	}
	if sequence {
		for _, v := range d.Views.DynamicViews {
			if v != nil {
				add([]*mdl.ViewProps{v.ViewProps})
			}
		}
		return keys
	}
	for _, v := range d.Views.LandscapeViews {
		if v != nil {
			add([]*mdl.ViewProps{v.ViewProps})
		}
	}
	for _, v := range d.Views.ContextViews {
		if v != nil {
			add([]*mdl.ViewProps{v.ViewProps})
		}
	}
	for _, v := range d.Views.ContainerViews {
		if v != nil {
			add([]*mdl.ViewProps{v.ViewProps})
		}
	}
	for _, v := range d.Views.ComponentViews {
		if v != nil {
			add([]*mdl.ViewProps{v.ViewProps})
		}
	}
	for _, v := range d.Views.DynamicViews {
		if v != nil {
			add([]*mdl.ViewProps{v.ViewProps})
		}
	}
	for _, v := range d.Views.DeploymentViews {
		if v != nil {
			add([]*mdl.ViewProps{v.ViewProps})
		}
	}
	// FilteredViews base on different struct, but still has Key
	for _, v := range d.Views.FilteredViews {
		if v != nil && v.Key != "" {
			keys = append(keys, v.Key)
		}
	}
	return keys
}
