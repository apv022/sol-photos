// Package photos builds a disposable timeline from Files. Originals remain in SolDrive.
package photos

import (
	"bytes"
	"context"
	"embed"
	"encoding/json"
	"errors"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"path"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/apv022/sol/sdk/go/sol"
	"github.com/apv022/sol/sdk/js"
	"github.com/apv022/sol/ui/kit"
)

// ManifestJSON describes the Photos builtin.
//
//go:embed app.json
var ManifestJSON []byte

//go:embed ui
var assets embed.FS

type item struct {
	// Captured is the earliest capture time recorded for the blob in the sources feed.
	Captured string `json:"captured,omitempty"`
	// Taken is the normalized time the timeline sorts and groups by, from TakenFrom.
	Taken      string   `json:"taken,omitempty"`
	TakenFrom  string   `json:"taken_from,omitempty"`
	Screenshot bool     `json:"screenshot,omitempty"`
	Camera     bool     `json:"camera,omitempty"`
	Albums     []string `json:"albums,omitempty"`
	Path       string   `json:"path"`
	Type       string   `json:"type"`
	Blob       string   `json:"blob"`
	Size       int64    `json:"size"`
	Mtime      int64    `json:"mtime"`
	From       string   `json:"from,omitempty"`
	Local      bool     `json:"local"`
	Cached     bool     `json:"cached,omitempty"`
	Available  *bool    `json:"available,omitempty"`
}

var formats = map[string]string{".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp", ".heic": "image/heic", ".avif": "image/avif", ".mp4": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".m4v": "video/mp4"}

const imported = "Nextcloud Import/Photos"

// Prefer an on-device copy, then the personal Photos path. Break ties
// deterministically so a different walk order does not change the tile.
func prefer(a, b item) bool {
	if a.Local != b.Local {
		return a.Local
	}
	personal := strings.HasPrefix(a.Path, "Photos/")
	if personal != strings.HasPrefix(b.Path, "Photos/") {
		return personal
	}
	return a.Path < b.Path
}

func media(p string) string {
	if !fs.ValidPath(p) || !(strings.HasPrefix(p, "Photos/") || strings.HasPrefix(p, imported+"/")) {
		return ""
	}
	return formats[strings.ToLower(path.Ext(p))]
}

type gallery struct {
	sourceMu sync.Mutex
	recent   [2]*snapshot
	scans    chan struct{}
	feed     string
	pos      uint64
	sources  map[string]map[source]bool
	probes   chan struct{}
	api      sol.API
	slots    chan struct{}
	mu       sync.Mutex
	thumbs   map[string][]byte
}

func (g *gallery) files(ctx context.Context, action, p string, out any) error {
	args, _ := json.Marshal(map[string]string{"path": p})
	r, err := g.api.CallAction(ctx, sol.ActionCall{Action: "files." + action, Args: args})
	if err != nil {
		return err
	}
	return json.Unmarshal(r.Output, out)
}

func (g *gallery) list(ctx context.Context, c sol.Call) (any, error) {
	if !c.Caller.Self || c.Caller.IsAgent() {
		return nil, sol.Errorf("forbidden", "private gallery")
	}
	result, err := g.collect(ctx)
	if err != nil {
		return nil, err
	}
	sort.SliceStable(result, func(i, j int) bool { return newest(result[i], result[j]) })
	return map[string]any{"items": result, "backup_format": 2}, nil
}

func (g *gallery) collect(ctx context.Context) ([]item, error) {
	result := []item{}
	dirs := []string{"Photos", imported}
	byBlob := make(map[string]int)
	paths := make(map[string][]string)
	for len(dirs) > 0 {
		dir := dirs[0]
		dirs = dirs[1:]
		var page struct{ Entries []item }
		if err := g.files(ctx, "list", dir, &page); err != nil {
			if errors.Is(err, sol.ErrNotFound) {
				continue
			}
			return nil, err
		}
		for _, e := range page.Entries {
			if !fs.ValidPath(e.Path) || path.Dir(e.Path) != dir {
				continue
			}
			if e.Type == "dir" {
				dirs = append(dirs, e.Path)
				continue
			}
			if typ := media(e.Path); typ != "" && e.Blob != "" {
				e.Type = typ
				paths[e.Blob] = append(paths[e.Blob], e.Path)
				if i, ok := byBlob[e.Blob]; ok {
					if prefer(e, result[i]) {
						result[i] = e
					}
					continue
				}
				byBlob[e.Blob] = len(result)
				result = append(result, e)
			}
		}
	}
	if err := g.decorate(ctx, result); err != nil {
		return nil, err
	}
	for i := range result {
		p := &result[i]
		if p.Captured != "" {
			p.Taken, p.TakenFrom = p.Captured, takenMetadata
		} else {
			// Any copy of the exact bytes may carry the name. Prefer Sol's own capture name,
			// then the earliest convention match, so the pick does not depend on the device.
			for _, q := range paths[p.Blob] {
				t, from := fromPath(q)
				if t == "" {
					continue
				}
				better := p.Taken == "" || (from == takenMetadata && p.TakenFrom != takenMetadata) ||
					(from == p.TakenFrom && earlier(t, p.Taken))
				if better {
					p.Taken, p.TakenFrom = t, from
				}
			}
		}
		classify(p, paths[p.Blob])
	}
	return result, nil
}

// Resolve through Files on each request. A supplied hash alone is never authority.
func (g *gallery) serve(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	typ := media(p)
	// Bound concurrent Files metadata checks, including cache-only Android tiles.
	if r.URL.Path == "/thumb" {
		select {
		case g.probes <- struct{}{}:
			defer func() { <-g.probes }()
		case <-r.Context().Done():
			return
		}
	}
	var f item
	if typ == "" || g.files(r.Context(), "read", p, &f) != nil || f.Path != p || f.Blob == "" || f.Blob != r.URL.Query().Get("v") {
		http.NotFound(w, r)
		return
	}
	// A preview made in the page (a video poster) may read only bytes already on this device.
	if r.URL.Query().Has("cached") && !f.Cached {
		http.NotFound(w, r)
		return
	}
	if f.Available != nil && !*f.Available {
		http.Error(w, "Original unavailable. Reconnect and try again.", http.StatusServiceUnavailable)
		return
	}
	b := &blobReader{ctx: r.Context(), api: g.api, hash: f.Blob, from: f.From, size: f.Size}
	defer b.Close()
	if r.URL.Path == "/thumb" {
		// A stale tile must not fetch a remote original after eviction.
		if !f.Cached {
			http.NotFound(w, r)
			return
		}
		t := g.thumbnail(r.Context(), b)
		if t == nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		w.Write(t)
		return
	}
	w.Header().Set("Content-Type", typ)
	if r.URL.Query().Has("download") {
		w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": path.Base(p)}))
	}
	http.ServeContent(w, r, p, time.UnixMilli(f.Mtime), b)
}

func (g *gallery) thumbnail(ctx context.Context, b *blobReader) []byte {
	g.mu.Lock()
	hit := g.thumbs[b.hash]
	g.mu.Unlock()
	if hit != nil {
		return hit
	}
	if b.size > 32<<20 {
		return nil
	}
	select {
	case g.slots <- struct{}{}:
		defer func() { <-g.slots }()
	case <-ctx.Done():
		return nil
	}
	// A previous request for the same blob may have filled the cache
	// while this one waited for the decoder.
	g.mu.Lock()
	hit = g.thumbs[b.hash]
	g.mu.Unlock()
	if hit != nil || ctx.Err() != nil {
		return hit
	}
	// Replay just the bytes consumed by DecodeConfig. Do not keep a
	// second complete copy of a large original during pixel decoding.
	var header bytes.Buffer
	input := io.LimitReader(b, 32<<20)
	c, _, err := image.DecodeConfig(io.TeeReader(input, &header))
	if err != nil || c.Height <= 0 || c.Width <= 0 || c.Width > 24_000_000/c.Height {
		return nil
	}
	img, _, err := image.Decode(io.MultiReader(&header, input))
	if err != nil {
		return nil
	}
	edge := min(320, c.Width, c.Height)
	out := image.NewRGBA(image.Rect(0, 0, edge, edge))
	side := min(c.Width, c.Height)
	// Avoid boxing two color.Color values per output pixel on common
	// JPEG and PNG paths. Retain the reference conversion for other decoders.
	for y := 0; y < edge; y++ {
		if ctx.Err() != nil {
			return nil
		}
		sy := (c.Height-side)/2 + y*side/edge
		for x := 0; x < edge; x++ {
			sx := (c.Width-side)/2 + x*side/edge
			switch v := img.(type) {
			case *image.YCbCr:
				pix := v.YCbCrAt(sx, sy)
				r, g, b := color.YCbCrToRGB(pix.Y, pix.Cb, pix.Cr)
				out.SetRGBA(x, y, color.RGBA{r, g, b, 255})
			case *image.RGBA:
				out.SetRGBA(x, y, v.RGBAAt(sx, sy))
			case *image.NRGBA:
				r, g, b, a := v.NRGBAAt(sx, sy).RGBA()
				out.SetRGBA(x, y, color.RGBA{uint8(r >> 8), uint8(g >> 8), uint8(b >> 8), uint8(a >> 8)})
			default:
				out.Set(x, y, v.At(sx, sy))
			}
		}
	}
	var buf bytes.Buffer
	if jpeg.Encode(&buf, out, nil) != nil {
		return nil
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if len(g.thumbs) >= 192 {
		for k := range g.thumbs {
			delete(g.thumbs, k)
			break
		}
	}
	g.thumbs[b.hash] = buf.Bytes()
	return buf.Bytes()
}

func handler(api sol.API) http.Handler {
	m, err := sol.ParseManifest(ManifestJSON)
	if err != nil {
		panic(err)
	}
	g := &gallery{api: api, scans: make(chan struct{}, 1), probes: make(chan struct{}, 4), slots: make(chan struct{}, 1), thumbs: map[string][]byte{}}
	actions := sol.NewActions(m)
	actions.Handle("photos.list", g.list)
	actions.Handle("photos.record_source", g.record)
	mux := http.NewServeMux()
	mux.Handle("POST /_sol/actions/", actions)
	mux.HandleFunc("GET /original", g.serve)
	mux.HandleFunc("GET /thumb", g.serve)
	mux.HandleFunc("GET /timeline", g.timeline)
	mux.Handle("GET /sol.js", http.FileServerFS(js.FS))
	mux.Handle("GET /kit/", http.StripPrefix("/kit/", http.FileServerFS(kit.FS)))
	ui, _ := fs.Sub(assets, "ui")
	mux.Handle("GET /", http.FileServerFS(ui))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Sol-Self") != "1" || r.Header.Get("Sol-Agent") != "" {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "private, no-store")
		mux.ServeHTTP(w, r)
	})
}

// Run serves the gallery until the host stops it.
func Run(ctx context.Context, api sol.API, ln net.Listener) error {
	return sol.ServeListener(ctx, ln, api, handler(api))
}
