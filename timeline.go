package photos

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
)

// A cursor is a snapshot ID plus positions in its immutable, blob-ordered
// array. Only a compact sort/filter index leaves the app on refresh. The
// viewer still applies its own local clock (including DST) to wall times.
// Every byte request goes back through files.read, including cached tiles.
const batchSize = 64

type snapshot struct {
	id    string
	at    time.Time
	items []item
}
type summary struct {
	Taken  string   `json:"t,omitempty"`
	Flags  int      `json:"f,omitempty"`
	Albums []string `json:"a,omitempty"`
}

func (g *gallery) snapshot(ctx context.Context) (*snapshot, error) {
	select {
	case g.scans <- struct{}{}:
		defer func() { <-g.scans }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	rows, err := g.collect(ctx)
	if err != nil {
		return nil, err
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].Blob < rows[j].Blob })
	s := &snapshot{rand.Text(), time.Now(), rows}
	g.mu.Lock()
	g.recent[1], g.recent[0] = g.recent[0], s
	g.mu.Unlock()
	return s, nil
}

func (g *gallery) timeline(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	w.Header().Set("Content-Type", "application/json")
	if !q.Has("snapshot") && !q.Has("positions") {
		s, err := g.snapshot(r.Context())
		if err != nil {
			http.Error(w, "Could not list photos", http.StatusServiceUnavailable)
			return
		}
		index := make([]summary, len(s.items))
		for i, p := range s.items {
			x := summary{Taken: p.Taken, Albums: p.Albums}
			if p.Camera {
				x.Flags |= 1
			}
			if p.Screenshot {
				x.Flags |= 2
			}
			if strings.HasPrefix(p.Type, "video/") {
				x.Flags |= 4
			}
			index[i] = x
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"snapshot": s.id, "index": index, "batch": batchSize})
		return
	}
	g.mu.Lock()
	var s *snapshot
	for _, v := range g.recent {
		if v != nil && v.id == q.Get("snapshot") && time.Since(v.at) < 30*time.Minute {
			s = v
			v.at = time.Now()
			break
		}
	}
	g.mu.Unlock()
	if s == nil {
		http.Error(w, "Timeline changed", http.StatusConflict)
		return
	}
	parts := strings.Split(q.Get("positions"), ",")
	if len(parts) > batchSize {
		http.Error(w, "Batch too large", http.StatusBadRequest)
		return
	}
	rows := make([]item, len(parts))
	for i, part := range parts {
		n, err := strconv.Atoi(part)
		if err != nil || n < 0 || n >= len(s.items) || strconv.Itoa(n) != part {
			http.Error(w, "Invalid position", http.StatusBadRequest)
			return
		}
		rows[i] = s.items[n]
	}
	_ = json.NewEncoder(w).Encode(rows)
}
