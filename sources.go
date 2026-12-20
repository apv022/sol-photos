package photos

import (
	"context"
	"errors"
	"path"
	"sort"
	"strings"
	"time"
	"unicode"

	"github.com/apv022/sol/sdk/go/sol"
)

// A private, append-only set. No device paths, media IDs or coordinates.
// The index never authorizes access. Only current Files entries reach the UI.
type source struct {
	Blob     string `json:"blob"`
	Album    string `json:"album"`
	Captured string `json:"captured,omitempty"`
}

const captureLayout = "2006-01-02T15:04:05.000Z"

func (s source) valid() bool {
	if !sol.ValidHash(s.Blob) || strings.TrimSpace(s.Album) == "" || len(s.Album) > 512 || strings.ContainsAny(s.Album, "/\\") || strings.IndexFunc(s.Album, unicode.IsControl) >= 0 {
		return false
	}
	return s.Captured == "" || validCapture(s.Captured)
}

// validCapture accepts exactly one spelling of a UTC instant or a zoneless camera wall time.
func validCapture(c string) bool {
	layout := captureLayout
	if !strings.HasSuffix(c, "Z") {
		layout = strings.TrimSuffix(layout, "Z")
	}
	t, err := time.Parse(layout, c)
	return err == nil && t.Format(layout) == c
}

// Refresh incrementally. Feed positions belong to this local replica.
func (g *gallery) syncSources(ctx context.Context) error {
	if g.sources == nil {
		me, err := g.api.WhoAmI(ctx)
		if err != nil {
			return err
		}
		g.feed = sol.Address(me.Person.ID, "photos", "sources")
		g.sources = map[string]map[source]bool{}
	}
	for {
		entries, err := g.api.Read(ctx, g.feed, g.pos+1, 500)
		if errors.Is(err, sol.ErrNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		for _, e := range entries {
			var s source
			if e.Decode(&s) == nil && s.valid() {
				if g.sources[s.Blob] == nil {
					g.sources[s.Blob] = map[source]bool{}
				}
				g.sources[s.Blob][s] = true
			}
			g.pos = e.Pos
		}
		if len(entries) < 500 {
			return nil
		}
	}
}

func (g *gallery) record(ctx context.Context, c sol.Call) (any, error) {
	if !c.Caller.Self || c.Caller.IsAgent() {
		return nil, sol.ErrForbidden
	}
	var in struct {
		source
		Path string `json:"path"`
	}
	if c.Decode(&in) != nil || !in.valid() || media(in.Path) == "" {
		return nil, sol.Errorf("bad_request", "invalid photo source")
	}
	var current item
	if err := g.files(ctx, "stat", in.Path, &current); err != nil {
		return nil, err
	}
	if current.Path != in.Path || current.Blob != in.Blob {
		return nil, sol.ErrNotFound
	}
	g.sourceMu.Lock()
	defer g.sourceMu.Unlock()
	if err := g.syncSources(ctx); err != nil {
		return nil, err
	}
	exists := g.sources[in.Blob][in.source]
	if !exists && !c.DryRun {
		if _, err := g.api.Append(ctx, "sources", in.source); err != nil {
			return nil, err
		}
	}
	return map[string]bool{"existing": exists, "dry_run": c.DryRun}, nil
}

func (g *gallery) decorate(ctx context.Context, items []item) error {
	g.sourceMu.Lock()
	defer g.sourceMu.Unlock()
	if err := g.syncSources(ctx); err != nil {
		return err
	}
	for i := range items {
		p := &items[i]
		labels := map[string]bool{}
		for info := range g.sources[p.Blob] {
			labels[info.Album] = true
			if info.Captured != "" && (p.Captured == "" || earlier(info.Captured, p.Captured)) {
				p.Captured = info.Captured
			}
		}
		if len(labels) == 0 {
			label := path.Base(path.Dir(p.Path))
			if strings.HasPrefix(p.Path, imported+"/") {
				label = "Nextcloud Import"
			} else if strings.HasPrefix(p.Path, "Photos/Android-") {
				label = "Earlier backups"
			}
			labels[label] = true
		}
		for label := range labels {
			p.Albums = append(p.Albums, label)
		}
		sort.Strings(p.Albums)
	}
	return nil
}
