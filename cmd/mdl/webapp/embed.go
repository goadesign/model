// Package webapp serves the embedded Model editor and headless renderer.
package webapp

import (
	"embed"
	"io/fs"
)

//go:embed dist/*
var dist embed.FS

// Assets returns the shared built application, rooted at its entry pages.
func Assets() fs.FS {
	assets, err := fs.Sub(dist, "dist")
	if err != nil {
		panic(err)
	}
	return assets
}
