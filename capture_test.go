package photos

import (
	"context"
	"encoding/json"
	"math/rand"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/apv022/sol/sdk/go/sol"
	"github.com/apv022/sol/sdk/go/sol/memsol"
)

func hash(c byte) string { return "sha256:" + strings.Repeat(string(c), 64) }

func TestFromPath(t *testing.T) {
	for _, tc := range []struct{ path, want, from string }{
		// Sol's backup names keep the recorded capture, zoned or wall time.
		{"Photos/2026-12-20T04-30-00.000Z--" + hash('a')[7:] + ".png", "2026-12-20T04:30:00.000Z", takenMetadata},
		{"Photos/2026-12-19T23-00-00.250--" + hash('a')[7:] + "-3.jpg", "2026-12-19T23:00:00.250", takenMetadata},
		{"Photos/Undated--" + hash('a')[7:] + ".png", "", ""},
		{"Photos/Pixel/Pictures/Screenshots/Screenshot_20261223_000102_Chrome.png", "2026-12-23T00:01:02.000", takenFilename},
		{"Photos/screenshot_2026-12-23_00-01-02.png", "2026-12-23T00:01:02.000", takenFilename},
		{"Photos/Screenshot_20261223_240000.png", "", ""},
		// Earlier backups kept the original stem in front of a 24-digit hash suffix.
		{"Photos/Android-1/2024/03/06/Screenshot_20240305-221530-aaaaaaaaaaaaaaaaaaaaaaaa.png", "2024-03-05T22:15:30.000", takenFilename},
		{"Nextcloud Import/Photos/Screenshot_20240305-221530_Chrome.png", "2024-03-05T22:15:30.000", takenFilename},
		{"Nextcloud Import/Photos/Screenshot_2024-03-05-22-15-30-123_com.example.jpg", "2024-03-05T22:15:30.000", takenFilename},
		{"Photos/Android-1/2024/03/06/PXL_20240306_051530123-bbbbbbbbbbbbbbbbbbbbbbbb.jpg", "2024-03-06T05:15:30.123Z", takenFilename},
		{"Nextcloud Import/Photos/PXL_20240306_051530123.MP.jpg", "2024-03-06T05:15:30.123Z", takenFilename},
		{"Nextcloud Import/Photos/VID_20231231_235959.mp4", "2023-12-31T23:59:59.000", takenFilename},
		{"Nextcloud Import/Photos/IMG_20240101_000001.jpg", "2024-01-01T00:00:01.000", takenFilename},
		// Look-alikes are not evidence: impossible dates, too few digits, other prefixes.
		{"Photos/Screenshot_20241305-221530.png", "", ""},
		{"Photos/Screenshot_20240230-101010.png", "", ""},
		{"Photos/Screenshot_20240305-2215.png", "", ""},
		{"Photos/Screenshot_202403051-221530.png", "", ""},
		{"Photos/IMG_18000101_000000.jpg", "", ""},
		{"Photos/myScreenshot_20240305-221530.png", "", ""},
		{"Photos/holiday.jpg", "", ""},
	} {
		got, from := fromPath(tc.path)
		if got != tc.want || from != tc.from {
			t.Errorf("%s: %q %q", tc.path, got, from)
		}
	}
}

func TestNewestOrder(t *testing.T) {
	// A wall time is compared as UTC on the server; the UI places it in the viewer's day.
	items := []item{
		{Blob: hash('1'), Path: "Photos/u1.png"},
		{Blob: hash('a'), Path: "Photos/a.png", Taken: "2026-12-20T04:30:00.000Z"},
		{Blob: hash('c'), Path: "Photos/c.jpg", Taken: "2026-12-19T23:00:00.000"},
		{Blob: hash('b'), Path: "Photos/b.jpg", Taken: "2026-12-19T15:00:00.000Z"},
		{Blob: hash('0'), Path: "Photos/u0.png"},
		{Blob: hash('d'), Path: "Photos/d.jpg", Taken: "2026-12-19T15:00:00.000Z"},
	}
	want := []string{hash('a'), hash('c'), hash('b'), hash('d'), hash('0'), hash('1')}
	for range 20 {
		rand.Shuffle(len(items), func(i, j int) { items[i], items[j] = items[j], items[i] })
		sorted := append([]item(nil), items...)
		for i := range sorted {
			for j := i + 1; j < len(sorted); j++ {
				if newest(sorted[j], sorted[i]) {
					sorted[i], sorted[j] = sorted[j], sorted[i]
				}
			}
		}
		for i, s := range sorted {
			if s.Blob != want[i] {
				t.Fatal(i, sorted)
			}
		}
	}
	if !earlier("2026-12-19T23:00:00.000Z", "2026-12-20T00:00:00.000") || earlier("2026-12-20T00:00:00.000", "2026-12-19T23:00:00.000Z") {
		t.Fatal("mixed spellings compared as text")
	}
}

// fakeFiles is an Android-role Files: nothing is on disk (local=false), files.read reports
// whether the blob is in this device's store, and every call is recorded.
type fakeFiles struct {
	mu     sync.Mutex
	tree   map[string][]item // dir -> entries, in arrival order
	cached map[string]bool
	calls  []string
}

func (f *fakeFiles) install(t *testing.T, p *memsol.Person) {
	fm, err := sol.ParseManifest([]byte(`{"id":"files","name":"Files","version":"0.1.0","exec":"builtin:files","actions":[{"name":"files.stat","description":"s","input":{"type":"object"},"effect":"read"},{"name":"files.read","description":"r","input":{"type":"object"},"effect":"read"},{"name":"files.list","description":"l","input":{"type":"object"},"effect":"read"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	a := sol.NewActions(fm)
	find := func(c sol.Call) (item, bool) {
		var in struct{ Path string }
		_ = c.Decode(&in)
		f.mu.Lock()
		defer f.mu.Unlock()
		for _, entries := range f.tree {
			for _, e := range entries {
				if e.Path == in.Path {
					e.Cached = f.cached[e.Blob]
					return e, true
				}
			}
		}
		return item{}, false
	}
	for _, name := range []string{"files.stat", "files.read"} {
		a.Handle(name, func(_ context.Context, c sol.Call) (any, error) {
			f.mu.Lock()
			f.calls = append(f.calls, name)
			f.mu.Unlock()
			if e, ok := find(c); ok {
				return e, nil
			}
			return nil, sol.ErrNotFound
		})
	}
	a.Handle("files.list", func(_ context.Context, c sol.Call) (any, error) {
		var in struct{ Path string }
		_ = c.Decode(&in)
		f.mu.Lock()
		defer f.mu.Unlock()
		f.calls = append(f.calls, "files.list")
		entries, ok := f.tree[in.Path]
		if !ok {
			return nil, sol.ErrNotFound
		}
		return map[string]any{"entries": entries}, nil
	})
	p.Install(fm, a)
}

func (f *fakeFiles) add(p string, blob string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	dir := p[:strings.LastIndex(p, "/")]
	for d := dir; strings.Contains(d, "/"); d = d[:strings.LastIndex(d, "/")] {
		parent := d[:strings.LastIndex(d, "/")]
		seen := false
		for _, e := range f.tree[parent] {
			seen = seen || e.Path == d
		}
		if !seen {
			f.tree[parent] = append(f.tree[parent], item{Path: d, Type: "dir"})
		}
	}
	f.tree[dir] = append(f.tree[dir], item{Path: p, Type: "file", Blob: blob, Size: 10})
}

func TestTimelineFromAndroidLibrary(t *testing.T) {
	n := memsol.New()
	p := n.AddPerson("Owner")
	m, err := sol.ParseManifest(ManifestJSON)
	if err != nil {
		t.Fatal(err)
	}
	api := p.Client("photos")
	h := handler(api)
	p.Install(m, h)
	f := &fakeFiles{tree: map[string][]item{}, cached: map[string]bool{}}
	f.install(t, p)
	g := &gallery{api: api}
	ctx := context.Background()
	record := func(path, blob, album, captured string) {
		t.Helper()
		args, _ := json.Marshal(map[string]string{"path": path, "blob": blob, "album": album, "captured": captured})
		if _, err := g.record(ctx, sol.Call{Caller: sol.Caller{Self: true}, Args: args}); err != nil {
			t.Fatal(err)
		}
	}
	name := func(capture string, b string, ext string) string {
		return "Photos/" + strings.ReplaceAll(capture, ":", "-") + "--" + b[7:] + ext
	}
	// Screenshots imported out of order: arrival order is the reverse of capture order.
	shots := []struct{ blob, captured string }{
		{hash('a'), "2026-12-20T06:59:59.000Z"}, // 23:59:59 on Dec 19 in UTC-7
		{hash('b'), "2026-12-20T07:00:01.000Z"}, // 00:00:01 on Dec 20 in UTC-7
		{hash('c'), "2026-12-19T15:00:00.000Z"},
	}
	for _, s := range shots {
		f.add(name(s.captured, s.blob, ".png"), s.blob)
	}
	// One shot's feed entry has not replicated here yet: Sol's own name still dates it.
	record(name(shots[0].captured, shots[0].blob, ".png"), shots[0].blob, "Screenshots", shots[0].captured)
	record(name(shots[2].captured, shots[2].blob, ".png"), shots[2].blob, "Screenshots", shots[2].captured)
	// A camera JPEG with only an EXIF wall time, and a camera video.
	f.add(name("2026-12-19T23:30:00.000", hash('d'), ".jpg"), hash('d'))
	record(name("2026-12-19T23:30:00.000", hash('d'), ".jpg"), hash('d'), "Camera", "2026-12-19T23:30:00.000")
	f.add(name("2026-12-19T20:00:00.000Z", hash('7'), ".mp4"), hash('7'))
	record(name("2026-12-19T20:00:00.000Z", hash('7'), ".mp4"), hash('7'), "Camera", "2026-12-19T20:00:00.000Z")
	// Earlier backups sit in UTC modification-date folders; only the stem dates them.
	f.add("Photos/Android-1/2024/03/06/Screenshot_20240305-221530-aaaaaaaaaaaaaaaaaaaaaaaa.png", hash('e'))
	f.add("Photos/Android-1/2024/03/05/Screenshot_20240305-091010-bbbbbbbbbbbbbbbbbbbbbbbb.png", hash('f'))
	// No evidence at all: undated, never the sync date.
	f.add("Photos/Undated--"+hash('9')[7:]+".png", hash('9'))
	f.add("Photos/Undated--"+hash('1')[7:]+".png", hash('1'))
	f.add("Nextcloud Import/Photos/Screenshots/old.png", hash('2'))

	list := func() []item {
		t.Helper()
		r, err := api.CallAction(ctx, sol.ActionCall{Action: "photos.list", Args: []byte("{}")})
		if err != nil {
			t.Fatal(err)
		}
		var page struct {
			Items  []item
			Format int `json:"backup_format"`
		}
		if err := json.Unmarshal(r.Output, &page); err != nil || page.Format != 2 {
			t.Fatal(err, string(r.Output))
		}
		return page.Items
	}
	items := list()
	var got []string
	for _, it := range items {
		got = append(got, it.Blob[7:8]+":"+it.Taken+":"+it.TakenFrom)
	}
	want := []string{
		"b:2026-12-20T07:00:01.000Z:metadata",
		"a:2026-12-20T06:59:59.000Z:metadata",
		"d:2026-12-19T23:30:00.000:metadata",
		"7:2026-12-19T20:00:00.000Z:metadata",
		"c:2026-12-19T15:00:00.000Z:metadata",
		"e:2024-03-05T22:15:30.000:filename",
		"f:2024-03-05T09:10:10.000:filename",
		"1::", "2::", "9::",
	}
	if strings.Join(got, " ") != strings.Join(want, " ") {
		t.Fatalf("order\n got %v\nwant %v", got, want)
	}
	kinds := map[byte]string{}
	for _, it := range items {
		k := ""
		if it.Screenshot {
			k += "s"
		}
		if it.Camera {
			k += "c"
		}
		if strings.HasPrefix(it.Type, "video/") {
			k += "v"
		}
		kinds[it.Blob[7]] = k
	}
	for b, k := range map[byte]string{'a': "s", 'b': "", 'c': "s", 'd': "c", '7': "cv", 'e': "s", 'f': "s", '9': "", '2': "s"} {
		if kinds[b] != k {
			t.Errorf("%c: %q", b, kinds[b])
		}
	}
	// Refreshing the same library never reorders it and never writes to Files.
	again := list()
	for i := range items {
		if again[i].Blob != items[i].Blob {
			t.Fatal("unstable order")
		}
	}
	for _, c := range f.calls {
		if c != "files.list" && c != "files.stat" && c != "files.read" {
			t.Fatal("unexpected Files call", c)
		}
	}
}

func TestCachedOnlyOriginal(t *testing.T) {
	n := memsol.New()
	p := n.AddPerson("Owner")
	m, _ := sol.ParseManifest(ManifestJSON)
	api := p.Client("photos")
	h := handler(api)
	p.Install(m, h)
	blob, err := api.PutBlob(context.Background(), strings.NewReader(strings.Repeat("video", 1000)), "clip.mp4")
	if err != nil {
		t.Fatal(err)
	}
	f := &fakeFiles{tree: map[string][]item{}, cached: map[string]bool{}}
	f.install(t, p)
	path := "Photos/2026-12-19T20-00-00.000Z--" + blob.Hash[7:] + ".mp4"
	f.add(path, blob.Hash)
	f.tree["Photos"][0].Size = blob.Size
	q := "/original?" + "path=" + strings.ReplaceAll(path, ":", "%3A") + "&v=" + blob.Hash
	get := func(url string, hdr map[string]string) int {
		req := httptest.NewRequest("GET", url, nil)
		req.Header.Set("Sol-Self", "1")
		for k, v := range hdr {
			req.Header.Set(k, v)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, req)
		return w.Code
	}
	// Not on this device: a poster request is refused before any byte is read.
	if c := get(q+"&cached=1", nil); c != 404 {
		t.Fatal(c)
	}
	// Playback on tap still streams, with ranges.
	if c := get(q, map[string]string{"Range": "bytes=0-9"}); c != 206 {
		t.Fatal(c)
	}
	f.cached[blob.Hash] = true
	if c := get(q+"&cached=1", map[string]string{"Range": "bytes=0-9"}); c != 206 {
		t.Fatal(c)
	}
}
