package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"goa.design/model/mdl"
	model "goa.design/model/pkg"
)

//go:embed webapp/dist/*
var distFS embed.FS

type (
	// Server implements a HTTP server with 4 endpoints for the model diagram editor
	Server struct {
		design []byte
		lock   sync.RWMutex
		outDir string
		// savedSVGLayout is the fixed layout from the CLI export request.
		savedSVGLayout []byte
	}

	// Layout represents position info saved for one view (diagram)
	Layout = map[string]any
)

// NewServer creates a server that serves the given design
func NewServer(d *mdl.Design) *Server {
	s := &Server{}
	s.SetDesign(d)
	return s
}

// Serve starts the HTTP server on localhost with the given port
func (s *Server) Serve(outDir, devDistPath string, port int) error {
	s.outDir = outDir

	s.setupRoutes(devDistPath)

	server := &http.Server{
		Addr:              fmt.Sprintf("127.0.0.1:%d", port),
		ReadHeaderTimeout: 3 * time.Second,
	}

	fmt.Printf("mdl %s, editor started. Open http://localhost:%d in your browser.\n", model.Version(), port)
	return server.ListenAndServe()
}

// setupRoutes configures all HTTP routes on the default mux
func (s *Server) setupRoutes(devDistPath string) {
	// Backward-compatible default mux setup
	s.setupRoutesToMux(http.DefaultServeMux, devDistPath)
}

// setupRoutesToMux configures all HTTP routes on the provided mux
func (s *Server) setupRoutesToMux(mux *http.ServeMux, devDistPath string) {
	// Serve static files
	if devDistPath != "" {
		// Development mode: serve from filesystem
		fs := http.FileSystem(http.Dir(devDistPath))
		mux.Handle("/", http.FileServer(fs))
	} else {
		// Production mode: serve from embedded files
		sub, _ := fs.Sub(distFS, "webapp/dist")
		mux.Handle("/", http.FileServer(http.FS(sub)))
	}

	// API endpoints
	mux.HandleFunc("/data/model.json", s.handleModelData)
	mux.HandleFunc("/data/layout.json", s.handleLayoutData)
	mux.HandleFunc("/data/save", s.handleSave)
}

// ServeOnMux starts an HTTP server using the provided server and mux.
// It does not set up file watching; callers control lifecycle via the server.
func (s *Server) ServeOnMux(outDir, devDistPath string, srv *http.Server, mux *http.ServeMux) error {
	s.outDir = outDir
	s.setupRoutesToMux(mux, devDistPath)
	if srv.Handler == nil {
		srv.Handler = mux
	}
	return srv.ListenAndServe()
}

// ServeOnListener serves the editor on a listener the caller has already bound.
func (s *Server) ServeOnListener(
	outDir string,
	devDistPath string,
	srv *http.Server,
	mux *http.ServeMux,
	listener net.Listener,
) error {
	s.outDir = outDir
	s.setupRoutesToMux(mux, devDistPath)
	if srv.Handler == nil {
		srv.Handler = mux
	}
	return srv.Serve(listener)
}

// handleModelData serves the JSON representation of the architecture model
func (s *Server) handleModelData(w http.ResponseWriter, _ *http.Request) {
	s.lock.RLock()
	defer s.lock.RUnlock()

	w.Header().Set("Content-Type", "application/json")
	if _, err := w.Write(s.design); err != nil {
		s.handleError(w, fmt.Errorf("failed to write response: %w", err))
	}
}

// handleLayoutData serves the view element positions indexed by view id
func (s *Server) handleLayoutData(w http.ResponseWriter, _ *http.Request) {
	s.lock.RLock()
	defer s.lock.RUnlock()

	layouts := s.savedSVGLayout
	if layouts == nil {
		var err error
		layouts, err = s.loadLayouts()
		if err != nil {
			s.handleError(w, fmt.Errorf("failed to load layouts: %w", err))
			return
		}
	}

	w.Header().Set("Content-Type", "application/json")
	if _, err := w.Write(layouts); err != nil {
		s.handleError(w, fmt.Errorf("failed to write response: %w", err))
	}
}

// handleSave saves the SVG representation for a view
func (s *Server) handleSave(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "Method not allowed", http.StatusMethodNotAllowed)
		return
	}

	id := r.URL.Query().Get("id")
	if id == "" {
		s.handleError(w, fmt.Errorf("missing id parameter"))
		return
	}

	if err := s.storeSVG(id, r.Body); err != nil {
		s.handleError(w, fmt.Errorf("failed to save SVG: %w", err))
		return
	}

	w.WriteHeader(http.StatusAccepted)
}

// storeSVG allows one writer at a time and delegates the atomic file replacement.
func (s *Server) storeSVG(id string, body io.Reader) error {
	s.lock.Lock()
	defer s.lock.Unlock()
	return s.saveSVG(id, body)
}

// saveSVG writes a complete SVG beside the target, then replaces the target.
// Readers therefore see either the old complete file or the new complete file.
func (s *Server) saveSVG(id string, body io.Reader) error {
	if id == "" || filepath.Base(id) != id {
		return fmt.Errorf("invalid view id %q", id)
	}
	svgFile := filepath.Join(s.outDir, id+".svg")
	f, err := os.CreateTemp(s.outDir, "."+id+".svg.tmp-*")
	if err != nil {
		return err
	}
	tempName := f.Name()
	committed := false
	defer func() {
		if !committed {
			if err := os.Remove(tempName); err != nil && !os.IsNotExist(err) {
				fmt.Fprintf(os.Stderr, "failed to remove temporary SVG: %v\n", err)
			}
		}
	}()

	if _, err := io.Copy(f, body); err != nil {
		return closeTemporarySVG(f, "write SVG", err)
	}
	if err := f.Sync(); err != nil {
		return closeTemporarySVG(f, "sync SVG", err)
	}
	if err := f.Chmod(0644); err != nil {
		return closeTemporarySVG(f, "set SVG permissions", err)
	}
	if err := f.Close(); err != nil {
		return fmt.Errorf("close temporary SVG: %w", err)
	}
	if err := os.Rename(tempName, svgFile); err != nil {
		return fmt.Errorf("replace SVG: %w", err)
	}
	committed = true
	return nil
}

// closeTemporarySVG keeps the first write failure and also reports a close failure.
func closeTemporarySVG(file *os.File, action string, cause error) error {
	if err := file.Close(); err != nil {
		return fmt.Errorf("%s: %w; close temporary SVG: %v", action, cause, err)
	}
	return fmt.Errorf("%s: %w", action, cause)
}

// SetDesign updates the design served by the server
func (s *Server) SetDesign(d *mdl.Design) {
	b, err := json.Marshal(d)
	if err != nil {
		panic("failed to serialize design: " + err.Error()) // This should never happen
	}

	s.lock.Lock()
	defer s.lock.Unlock()
	s.design = b
}

// handleError writes the error to stderr and returns an HTTP error response
func (s *Server) handleError(w http.ResponseWriter, err error) {
	fmt.Fprintln(os.Stderr, err.Error())
	http.Error(w, err.Error(), http.StatusInternalServerError)
}

// loadLayouts reads layout information from SVG files and fallback layout.json
func (s *Server) loadLayouts() ([]byte, error) {
	layouts := make(map[string]Layout)

	// Load fallback layout.json for backwards compatibility
	if err := s.loadLayoutJSON(layouts); err != nil {
		return nil, err
	}

	// Load individual layouts from SVG files
	if err := s.loadLayoutsFromSVGs(layouts); err != nil {
		return nil, err
	}

	return json.Marshal(layouts)
}

// loadLayoutJSON loads the fallback layout.json file
func (s *Server) loadLayoutJSON(layouts map[string]Layout) error {
	layoutFile := path.Join(s.outDir, "layout.json")
	if !fileExists(layoutFile) {
		return nil // No fallback file, that's okay
	}

	b, err := os.ReadFile(layoutFile)
	if err != nil {
		return err
	}

	return json.Unmarshal(b, &layouts)
}

// loadLayoutsFromSVGs extracts layout information from SVG files
func (s *Server) loadLayoutsFromSVGs(layouts map[string]Layout) error {
	files, err := os.ReadDir(s.outDir)
	if err != nil {
		return err
	}

	for _, f := range files {
		if f.IsDir() || !strings.HasSuffix(f.Name(), ".svg") {
			continue
		}

		if err := s.loadLayoutFromSVG(f.Name(), layouts); err != nil {
			return err
		}
	}

	return nil
}

// loadLayoutFromSVG extracts layout information from a single SVG file
func (s *Server) loadLayoutFromSVG(filename string, layouts map[string]Layout) error {
	const (
		beginMark = "<script type=\"application/json\"><![CDATA["
		endMark   = "]]></script>"
	)

	b, err := os.ReadFile(path.Join(s.outDir, filename))
	if err != nil {
		return err
	}

	// Find the JSON script block
	beginBytes := []byte(beginMark)
	endBytes := []byte(endMark)

	begin := bytes.Index(b, beginBytes)
	if begin == -1 {
		return nil // No layout data in this SVG
	}
	begin += len(beginBytes)

	end := bytes.Index(b, endBytes)
	if end == -1 {
		return fmt.Errorf("malformed SVG: missing end marker in %s", filename)
	}

	layoutData := b[begin:end]

	var data map[string]any
	if err := json.Unmarshal(layoutData, &data); err != nil {
		return fmt.Errorf("invalid JSON in SVG %s: %w", filename, err)
	}

	if layout, ok := data["layout"].(map[string]any); ok {
		id := strings.TrimSuffix(filename, ".svg")
		layouts[id] = layout
	}

	return nil
}

// fileExists checks if a file exists and is not a directory
func fileExists(filename string) bool {
	info, err := os.Stat(filename)
	if os.IsNotExist(err) {
		return false
	}
	if err != nil {
		fail("Can't read FileInfo: %s", err)
	}
	return !info.IsDir()
}
