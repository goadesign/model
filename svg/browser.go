// This file owns navigation and the headless browser for one render request.
package svg

import (
	"context"
	"fmt"
	"log"
	"net/url"
	"strings"
	"time"

	cdnetwork "github.com/chromedp/cdproto/network"
	cdruntime "github.com/chromedp/cdproto/runtime"
	"github.com/chromedp/chromedp"
)

// headlessRenderURL encodes one view request without relying on router state.
func headlessRenderURL(
	baseURL string,
	modelDigest string,
	viewID string,
	direction string,
	compact, sequence, savedLayout bool,
) string {
	query := url.Values{
		"digest": {modelDigest},
		"view":   {viewID},
	}
	if direction != "" {
		query.Set("direction", direction)
	}
	if compact {
		query.Set("compact", "true")
	}
	if sequence {
		query.Set("sequence", "true")
	}
	if savedLayout {
		query.Set("layout", "true")
	}
	return baseURL + "/headless.html?" + query.Encode()
}

func normalizeLayoutDirection(direction string) (string, error) {
	normalized := strings.ToUpper(direction)
	switch normalized {
	case "", "DOWN", "UP", "LEFT", "RIGHT":
		return normalized, nil
	default:
		return "", fmt.Errorf(
			"invalid auto-layout direction %q: use DOWN, UP, LEFT, or RIGHT",
			direction,
		)
	}
}

// navigateExec opens one isolated page in the shared browser process.
type navigateExec func(url string, timeout time.Duration) error

// withChromedp owns one Chrome process and one tab for a rendering request.
// The caller's context stops both navigation and the browser process.
func withChromedp(caller context.Context, options Options, fn func(navigateExec) error) error {
	// Use an explicit exec allocator with flags suitable for CI environments
	allocatorOpts := append(chromedp.DefaultExecAllocatorOptions[:],
		chromedp.WSURLReadTimeout(options.Timeout),
		chromedp.DisableGPU,
		chromedp.Flag("no-sandbox", true),
		chromedp.Flag("disable-setuid-sandbox", true),
	)
	if options.BrowserPath != "" {
		allocatorOpts = append(allocatorOpts, chromedp.ExecPath(options.BrowserPath))
	}
	if options.Debug != nil {
		allocatorOpts = append(allocatorOpts, chromedp.CombinedOutput(options.Debug))
	}
	allocCtx, allocCancel := chromedp.NewExecAllocator(caller, allocatorOpts...)
	defer allocCancel()

	tabCtx, tabCancel := chromedp.NewContext(allocCtx)
	defer tabCancel()
	if err := chromedp.Run(tabCtx); err != nil {
		return fmt.Errorf("start headless browser tab: %w", err)
	}
	if options.Debug != nil {
		logger := log.New(options.Debug, "", 0)
		if err := chromedp.Run(tabCtx, cdnetwork.Enable()); err != nil {
			return fmt.Errorf("enable browser network diagnostics: %w", err)
		}
		chromedp.ListenTarget(tabCtx, func(event any) {
			switch typed := event.(type) {
			case *cdruntime.EventExceptionThrown:
				logger.Printf("browser exception: %v", typed.ExceptionDetails)
			case *cdruntime.EventConsoleAPICalled:
				for _, argument := range typed.Args {
					logger.Printf("browser console: %s %s", argument.Description, argument.Value)
				}
			case *cdnetwork.EventRequestWillBeSent:
				logger.Printf("browser request: %s", typed.Request.URL)
			case *cdnetwork.EventResponseReceived:
				logger.Printf("browser response: %d %s", typed.Response.Status, typed.Response.URL)
			case *cdnetwork.EventLoadingFailed:
				logger.Printf("browser request failed: %s", typed.ErrorText)
			}
		})
	}

	exec := func(url string, timeout time.Duration) error {
		if timeout <= 0 {
			return fmt.Errorf("browser navigation deadline exceeded")
		}
		navCtx, navCancel := context.WithTimeout(tabCtx, timeout)
		defer navCancel()
		if err := chromedp.Run(navCtx, chromedp.Navigate(url)); err != nil {
			return fmt.Errorf("navigate browser: %w", err)
		}
		return nil
	}

	return fn(exec)
}
