package photos

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/apv022/sol/sdk/go/sol"
	"github.com/apv022/sol/sdk/go/sol/memsol"
)

func BenchmarkThumbnails(b *testing.B) {
	frame := image.NewRGBA(image.Rect(0, 0, 1600, 1200))
	for i := range frame.Pix {
		frame.Pix[i] = byte(i*31 + i/997)
	}
	var encoded bytes.Buffer
	if err := jpeg.Encode(&encoded, frame, nil); err != nil {
		b.Fatal(err)
	}
	data := encoded.Bytes()
	g := gallery{slots: make(chan struct{}, 1), thumbs: map[string][]byte{}}
	reader := func() *blobReader {
		return &blobReader{ctx: context.Background(), size: int64(len(data)), hash: "test", cur: io.NopCloser(bytes.NewReader(data))}
	}
	b.Run("local_read", func(b *testing.B) {
		for b.Loop() {
			if _, err := io.Copy(io.Discard, reader()); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("cold", func(b *testing.B) {
		for b.Loop() {
			delete(g.thumbs, "test")
			if len(g.thumbnail(b.Context(), reader())) == 0 {
				b.Fatal("no thumbnail")
			}
		}
	})
	b.Run("warm", func(b *testing.B) {
		for b.Loop() {
			if len(g.thumbnail(b.Context(), reader())) == 0 {
				b.Fatal("no thumbnail")
			}
		}
	})
}

// A loopback GET includes the Files permission check, cache lookup, HTTP
// transfer and body read. It excludes decoding and real-device IPC.
func BenchmarkWarmFetch(b *testing.B) {
	person := memsol.New().AddPerson("Owner")
	api := person.Client("photos")
	h := handler(api)
	var data bytes.Buffer
	if err := jpeg.Encode(&data, image.NewRGBA(image.Rect(0, 0, 1600, 1200)), nil); err != nil {
		b.Fatal(err)
	}
	blob, err := api.PutBlob(b.Context(), bytes.NewReader(data.Bytes()), "one.jpg")
	if err != nil {
		b.Fatal(err)
	}
	m, err := sol.ParseManifest([]byte(`{"id":"files","name":"Files","version":"0.1.0","exec":"builtin:files","actions":[{"name":"files.read","description":"Read file","input":{"type":"object"},"effect":"read"}]}`))
	if err != nil {
		b.Fatal(err)
	}
	a := sol.NewActions(m)
	file := item{Path: "Photos/one.jpg", Blob: blob.Hash, Size: blob.Size, Cached: true, Local: true}
	a.Handle("files.read", func(context.Context, sol.Call) (any, error) { return file, nil })
	person.Install(m, a)
	srv := httptest.NewServer(h)
	defer srv.Close()
	req, err := http.NewRequest("GET", srv.URL+"/thumb?path=Photos/one.jpg&v="+blob.Hash, nil)
	if err != nil {
		b.Fatal(err)
	}
	req.Header.Set("Sol-Self", "1")
	fetch := func() {
		resp, err := srv.Client().Do(req)
		if err != nil {
			b.Fatal(err)
		}
		defer resp.Body.Close()
		if n, err := io.Copy(io.Discard, resp.Body); err != nil || n == 0 || resp.StatusCode != 200 {
			b.Fatal(resp.Status, n, err)
		}
	}
	fetch()
	for b.Loop() {
		fetch()
	}
}
