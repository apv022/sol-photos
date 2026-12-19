package photos

import (
	"bytes"
	"context"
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
	fm, err := sol.ParseManifest([]byte(`{"id":"files","name":"Files","version":"0.1.0","exec":"builtin:files","actions":[{"name":"files.read","description":"Read file","input":{"type":"object"},"effect":"read"},{"name":"files.list","description":"List files","input":{"type":"object"},"effect":"read"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	a := sol.NewActions(fm)
	file := item{Path: "Photos/one.png", Blob: blob.Hash, Size: blob.Size}
	a.Handle("files.read", func(context.Context, sol.Call) (any, error) { return file, nil })
	a.Handle("files.list", func(context.Context, sol.Call) (any, error) {
		return map[string]any{"entries": []item{file, {Path: "Photos/document.pdf"}, {Path: "Other/two.png"}}}, nil
	})
	p.Install(fm, a)
	r, err := api.CallAction(context.Background(), sol.ActionCall{Action: "photos.list", Args: []byte("{}")})
	if err != nil || bytes.Count(r.Output, []byte("path")) != 1 {
		t.Fatal(err, string(r.Output))
	}
	q := "?path=" + url.QueryEscape(file.Path) + "&v=" + blob.Hash
	for _, tc := range []struct {
		url, self, agent string
		code             int
	}{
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
}
