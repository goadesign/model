package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	goacodegen "goa.design/goa/v3/codegen"

	"goa.design/model/codegen"
	"goa.design/model/mdl"
	model "goa.design/model/pkg"
	"goa.design/model/svg"
)

type (
	config struct {
		debug   bool
		help    bool
		out     string
		dir     string
		port    int
		devmode bool
		devdist string
		// svg command options
		views     SliceFlag
		all       bool
		direction string
		compact   bool
		sequence  bool
		layout    string
		modelJSON string
		timeout   time.Duration
		force     bool
		skillName string
	}

	// SliceFlag implements flag.Value for repeated string flags.
	SliceFlag []string
)

func (s *SliceFlag) String() string { return strings.Join(*s, ",") }
func (s *SliceFlag) Set(v string) error {
	*s = append(*s, v)
	return nil
}

func main() {
	cfg := parseArgs()

	if cfg.help {
		printUsage()
		os.Exit(0)
	}

	cmd, pkg := parseCommand()
	if cfg.modelJSON != "" && cmd != "svg" {
		fail("-model is available on the svg command")
	}

	var err error
	switch cmd {
	case "gen":
		err = generateJSON(pkg, cfg)
	case "serve":
		err = startServer(pkg, cfg)
	case "svg":
		if flag.NArg() > 0 {
			err = fmt.Errorf("unexpected svg argument %q; put the Go design package before flags", flag.Arg(0))
		} else {
			err = runSVG(pkg, cfg)
		}
	case "skill":
		if pkg != "install" {
			err = fmt.Errorf(`unknown skill command %q, expected "install"`, pkg)
		} else {
			err = runSkillInstall(cfg.skillName, cfg.force)
		}
	case "viewer-bundle":
		switch {
		case pkg != "":
			err = fmt.Errorf(`viewer-bundle takes no argument, got %q`, pkg)
		case flag.NArg() > 0:
			err = fmt.Errorf(`viewer-bundle takes no argument, got %q`, flag.Arg(0))
		default:
			err = runViewerBundle(explicitOut())
		}
	case "version":
		fmt.Printf("%s %s\n", os.Args[0], model.Version())
	case "", "help":
		printUsage()
	default:
		fail(`unknown command %q, use "--help" for usage`, cmd)
	}

	if err != nil {
		fail(err.Error())
	}
}

func parseArgs() config {
	cfg := config{
		out:     "design.json",
		dir:     goacodegen.Gendir,
		port:    0,
		devmode: os.Getenv("DEVMODE") == "1",
		devdist: os.Getenv("DEVDIST"),
		// defaults for svg command
		timeout: 20 * time.Second,
	}

	flag.BoolVar(&cfg.debug, "debug", false, "print debug output")
	flag.BoolVar(&cfg.help, "help", false, "print this information")
	flag.BoolVar(&cfg.help, "h", false, "print this information")
	flag.StringVar(&cfg.out, "out", cfg.out, "set path to generated JSON representation, or the directory viewer-bundle writes to")
	flag.StringVar(&cfg.dir, "dir", cfg.dir, "set output directory used by editor to save SVG files")
	flag.IntVar(
		&cfg.port,
		"port",
		cfg.port,
		"set local HTTP port; serve defaults to 8080 and svg defaults to a private free port",
	)
	// svg command flags (safe to always register)
	flag.Var(&cfg.views, "view", "view key to render (repeatable)")
	flag.BoolVar(&cfg.all, "all", false, "render all views")
	flag.StringVar(
		&cfg.direction,
		"direction",
		cfg.direction,
		"override the view auto-layout direction: DOWN|UP|LEFT|RIGHT",
	)
	flag.BoolVar(&cfg.compact, "compact", false, "enable compact auto-layout")
	flag.BoolVar(&cfg.sequence, "sequence", false, "draw dynamic views as sequences in a sequence subdirectory")
	flag.StringVar(&cfg.layout, "layout", "", "saved layout.json to apply to spatial SVG views")
	flag.StringVar(&cfg.modelJSON, "model", "", "evaluated Model JSON to render with svg")
	flag.DurationVar(&cfg.timeout, "timeout", cfg.timeout, "timeout per view (e.g. 15s)")
	flag.BoolVar(&cfg.force, "force", false, "replace a locally modified installed skill")
	flag.StringVar(&cfg.skillName, "name", "", "install one named diagram skill (default both)")

	// Parse only the flags, not the command and package
	args := os.Args[1:]
	flagStart := findFlagStart(args)
	if flagStart > 0 {
		if err := flag.CommandLine.Parse(args[flagStart:]); err != nil {
			fail("failed to parse flags: %s", err.Error())
		}
	}

	return cfg
}

func parseCommand() (string, string) {
	args := os.Args[1:]
	var cmd, pkg string

	for i, arg := range args {
		if strings.HasPrefix(arg, "-") {
			break
		}
		switch i {
		case 0:
			cmd = arg
		case 1:
			pkg = arg
		default:
			printUsage()
			os.Exit(1)
		}
	}

	return cmd, pkg
}

// explicitOut returns the value of the -out flag when the command line set
// it, and the empty string otherwise: the flag's default names the JSON file
// that gen writes, which is not a place to write other outputs to.
func explicitOut() string {
	var out string
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "out" {
			out = f.Value.String()
		}
	})
	return out
}

func findFlagStart(args []string) int {
	for i, arg := range args {
		if strings.HasPrefix(arg, "-") {
			return i
		}
	}
	return len(args)
}

func generateJSON(pkg string, cfg config) error {
	if pkg == "" {
		return fmt.Errorf(`missing PACKAGE argument, use "--help" for usage`)
	}

	b, err := codegen.JSON(pkg, cfg.debug)
	if err != nil {
		return err
	}

	return os.WriteFile(cfg.out, b, 0600)
}

func startServer(pkg string, cfg config) error {
	if pkg == "" {
		return fmt.Errorf(`missing PACKAGE argument, use "--help" for usage`)
	}

	absDir, err := filepath.Abs(cfg.dir)
	if err != nil {
		return err
	}

	if err := os.MkdirAll(absDir, 0700); err != nil {
		return err
	}

	if cfg.devmode && cfg.devdist == "" {
		cfg.devdist = "./cmd/mdl/webapp/dist"
	}
	if cfg.port == 0 {
		cfg.port = 8080
	}

	return serve(absDir, pkg, cfg.port, cfg.devdist, cfg.debug)
}

func serve(out, pkg string, port int, devdist string, debug bool) error {
	// Load initial design
	design, err := loadDesign(pkg, debug)
	if err != nil {
		return err
	}

	server := NewServer(design)

	// Watch for changes and update server
	if err := watch(pkg, func() {
		if newDesign, err := loadDesign(pkg, debug); err != nil {
			fmt.Println("error parsing DSL:\n" + err.Error())
		} else {
			server.SetDesign(newDesign)
		}
	}); err != nil {
		return err
	}

	return server.Serve(out, devdist, port)
}

// runSVG loads the requested Model, then atomically writes each completed
// diagram returned by the shared renderer.
func runSVG(pkg string, cfg config) error {
	if (pkg == "") == (cfg.modelJSON == "") {
		return fmt.Errorf("provide one Go design package or one -model JSON file")
	}
	if cfg.sequence && cfg.layout != "" {
		return fmt.Errorf("remove -layout when exporting sequence views")
	}
	options := svg.Options{
		Views: cfg.views, All: cfg.all, Direction: cfg.direction, Compact: cfg.compact, Sequence: cfg.sequence,
		Timeout: cfg.timeout, Port: cfg.port, BrowserPath: os.Getenv("CHROME_BIN"),
	}
	if cfg.debug {
		options.Debug = os.Stderr
	}
	if cfg.devdist != "" {
		options.Assets = os.DirFS(cfg.devdist)
	}
	if cfg.layout != "" {
		layout, err := os.ReadFile(cfg.layout)
		if err != nil {
			return fmt.Errorf("read saved SVG layout: %w", err)
		}
		if len(layout) == 0 {
			return fmt.Errorf("saved SVG layout %q is empty", cfg.layout)
		}
		options.LayoutJSON = string(layout)
	}
	data, err := svgInput(pkg, cfg)
	if err != nil {
		return err
	}
	outDir, err := filepath.Abs(cfg.dir)
	if err != nil {
		return err
	}
	if cfg.sequence {
		outDir = filepath.Join(outDir, "sequence")
	}
	if err := os.MkdirAll(outDir, 0700); err != nil {
		return err
	}

	diagrams, renderErr := svg.Render(context.Background(), string(data), options)
	server := &Server{outDir: outDir}
	for _, diagram := range diagrams {
		if err := server.storeSVG(diagram.View, bytes.NewReader(diagram.SVG)); err != nil {
			return errors.Join(renderErr, err)
		}
		fmt.Println("Saved:", filepath.Join(outDir, diagram.View+".svg"))
	}
	return renderErr
}

// svgInput returns evaluated Model JSON from one file or Go package.
func svgInput(pkg string, cfg config) ([]byte, error) {
	if cfg.modelJSON == "" {
		return codegen.JSON(pkg, cfg.debug)
	}
	data, err := os.ReadFile(cfg.modelJSON)
	if err != nil {
		return nil, fmt.Errorf("read Model JSON: %w", err)
	}
	return data, nil
}

func loadDesign(pkg string, debug bool) (*mdl.Design, error) {
	b, err := codegen.JSON(pkg, debug)
	if err != nil {
		return nil, err
	}

	var design mdl.Design
	if err := json.Unmarshal(b, &design); err != nil {
		return nil, fmt.Errorf("failed to load design: %s", err.Error())
	}

	return &design, nil
}

func printUsage() {
	fmt.Fprintln(os.Stderr, "Usage:")
	fmt.Fprintf(os.Stderr, "  %s serve PACKAGE [FLAGS]\n", os.Args[0])
	fmt.Fprintf(os.Stderr, "    Start a HTTP server that serves a graphical editor for the design described in PACKAGE.\n")
	fmt.Fprintf(os.Stderr, "  %s gen PACKAGE [FLAGS]\n", os.Args[0])
	fmt.Fprintf(os.Stderr, "    Generate a JSON representation of the design described in PACKAGE.\n")
	fmt.Fprintf(os.Stderr, "  %s svg PACKAGE [FLAGS]\n", os.Args[0])
	fmt.Fprintf(os.Stderr, "  %s svg -model DESIGN.json [FLAGS]\n", os.Args[0])
	fmt.Fprintf(os.Stderr, "    Export SVG diagram(s) using auto-layout or the positions in a saved layout.\n")
	fmt.Fprintf(os.Stderr, "  %s skill install [-name SKILL] [-force]\n", os.Args[0])
	fmt.Fprintf(os.Stderr, "    Install Model diagram skills for detected coding agents.\n")
	fmt.Fprintf(os.Stderr, "  %s viewer-bundle -out DIR\n", os.Args[0])
	fmt.Fprintf(os.Stderr, "    Write the embeddable model viewer (a React component) and its manifest to DIR.\n")
	fmt.Fprintf(os.Stderr, "\nPACKAGE must be the import path to a Go package containing Model DSL.\n")
	fmt.Fprintf(os.Stderr, "PACKAGE is required by serve, gen, and svg.\n\n")
	fmt.Fprintf(os.Stderr, "FLAGS:\n")
	flag.PrintDefaults()
}

func fail(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	os.Exit(1)
}
