package photos

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/apv022/sol/sdk/go/sol"
	"github.com/apv022/sol/sdk/go/sol/memsol"
)

func TestGallery(t *testing.T) {
	n := memsol.New()
	p := n.AddPerson("Owner")
	m, err := sol.ParseManifest(ManifestJSON)
	if err != nil {
		t.Fatal(err)
	}
	api := p.Client("photos")
	h := handler(api)
	p.Install(m, h)
	var data bytes.Buffer
	if err := png.Encode(&data, image.NewRGBA(image.Rect(0, 0, 480, 320))); err != nil {
		t.Fatal(err)
	}
	blob, err := api.PutBlob(context.Background(), bytes.NewReader(data.Bytes()), "one.png")
	if err != nil {
		t.Fatal(err)
	}
	fm, err := sol.ParseManifest([]byte(`{"id":"files","name":"Files","version":"0.1.0","exec":"builtin:files","actions":[{"name":"files.stat","description":"Stat file","input":{"type":"object"},"effect":"read"},{"name":"files.read","description":"Read file","input":{"type":"object"},"effect":"read"},{"name":"files.list","description":"List files","input":{"type":"object"},"effect":"read"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	a := sol.NewActions(fm)
	file := item{Path: "Photos/one.png", Blob: blob.Hash, Size: blob.Size, Local: true, Cached: true}
	a.Handle("files.read", func(context.Context, sol.Call) (any, error) { return file, nil })
	a.Handle("files.stat", func(context.Context, sol.Call) (any, error) { return file, nil })
	var importedFiles []item
	a.Handle("files.list", func(_ context.Context, c sol.Call) (any, error) {
		var args struct{ Path string }
		if err := c.Decode(&args); err != nil {
			return nil, err
		}
		if args.Path == imported {
			if importedFiles == nil {
				return nil, sol.ErrNotFound
			}
			return map[string]any{"entries": importedFiles}, nil
		}
		return map[string]any{"entries": []item{file, {Path: "Photos/document.pdf"}, {Path: "Other/two.png"}}}, nil
	})
	p.Install(fm, a)
	t.Run("sources survive restart and never authorize another path", func(t *testing.T) {
		ctx := context.Background()
		g := &gallery{api: api}
		record := func(album, path string, dry bool, caller sol.Caller) error {
			args, _ := json.Marshal(map[string]string{"blob": file.Blob, "path": path, "album": album, "captured": "2018-06-09T14:35:21.000Z"})
			_, err := g.record(ctx, sol.Call{Caller: caller, Args: args, DryRun: dry})
			return err
		}
		self := sol.Caller{Self: true}
		if record("Camera", file.Path, false, sol.Caller{}) == nil ||
			record("Camera", file.Path, false, sol.Caller{Self: true, Agent: "a"}) == nil ||
			record("Camera", "Photos/stale.jpg", false, self) == nil ||
			record("bad/path", file.Path, false, self) == nil {
			t.Fatal("unexpected grant")
		}
		if err := record("Dry", file.Path, true, self); err != nil {
			t.Fatal(err)
		}
		for _, a := range []string{"Camera", "Camera", "Screenshots"} {
			if err := record(a, file.Path, false, self); err != nil {
				t.Fatal(err)
			}
		}
		fresh := &gallery{api: api}
		rows := []item{file}
		if err := fresh.decorate(ctx, rows); err != nil {
			t.Fatal(err)
		}
		if fresh.pos != 2 || len(rows[0].Albums) != 2 || rows[0].Albums[0] != "Camera" || rows[0].Albums[1] != "Screenshots" || rows[0].Captured != "2018-06-09T14:35:21.000Z" {
			t.Fatal(fresh.pos, rows)
		}
	})
	r, err := api.CallAction(context.Background(), sol.ActionCall{Action: "photos.list", Args: []byte("{}")})
	if err != nil || bytes.Count(r.Output, []byte("path")) != 1 {
		t.Fatal(err, string(r.Output))
	}
	q := "?path=" + url.QueryEscape(file.Path) + "&v=" + blob.Hash
	for _, tc := range []struct {
		url, self, agent string
		code             int
	}{
		{"/timeline", "1", "", 200}, {"/timeline", "", "", 404}, {"/timeline", "1", "agent", 404},
		{"/original" + q, "1", "", 200}, {"/thumb" + q, "1", "", 200}, {"/original" + q, "", "", 404},
		{"/original" + q, "1", "agent", 404}, {"/original" + q + "x", "1", "", 404},
		{"/original?path=Photos/../one.png&v=" + blob.Hash, "1", "", 404},
	} {
		req := httptest.NewRequest("GET", tc.url, nil)
		req.Header.Set("Sol-Self", tc.self)
		req.Header.Set("Sol-Agent", tc.agent)
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		if w.Code != tc.code {
			t.Errorf("%s: %d", tc.url, w.Code)
		}
		if w.Code == http.StatusOK && tc.url == "/original"+q && !bytes.Equal(data.Bytes(), w.Body.Bytes()) {
			t.Fatal("bytes changed")
		}
	}

	t.Run("cached thumbnail cannot bypass eviction or deletion", func(t *testing.T) {
		check := func(route string, want int) {
			t.Helper()
			req := httptest.NewRequest("GET", route+q, nil)
			req.Header.Set("Sol-Self", "1")
			w := httptest.NewRecorder()
			h.ServeHTTP(w, req)
			if w.Code != want || !bytes.Contains([]byte(w.Header().Get("Cache-Control")), []byte("no-store")) {
				t.Fatalf("%s: %d %v", route, w.Code, w.Header())
			}
		}
		file.Local = false
		check("/thumb", 200)
		file.Cached = false
		check("/thumb", 404)
		file.Available = new(bool)
		check("/original", 503)
		file.Available = nil
		file.Blob = ""
		check("/thumb", 404)
		file.Blob = blob.Hash
	})
	t.Run("one tile per exact blob across both roots", func(t *testing.T) {
		duplicate := item{Path: imported + "/copy.png", Blob: blob.Hash, Local: true}
		different := item{Path: imported + "/one.png", Blob: "different"}
		importedFiles = []item{duplicate, different, {Path: imported + "-extra/private.png", Blob: "other"}}
		for _, tc := range []struct {
			local bool
			want  string
		}{{true, file.Path}, {false, duplicate.Path}} {
			file.Local = tc.local
			r, err := api.CallAction(t.Context(), sol.ActionCall{Action: "photos.list", Args: []byte("{}")})
			var page struct{ Items []item }
			if err != nil || json.Unmarshal(r.Output, &page) != nil || len(page.Items) != 2 {
				t.Fatal(err, string(r.Output))
			}
			got := map[string]string{}
			for _, e := range page.Items {
				got[e.Blob] = e.Path
			}
			if got[blob.Hash] != tc.want || got[different.Blob] != different.Path {
				t.Fatal(got)
			}
		}
		for _, p := range []string{imported + "-extra/private.png", imported + "/../private.png", "Shared/Photos/a.jpg"} {
			if media(p) != "" {
				t.Fatal(p)
			}
		}
	})
}
