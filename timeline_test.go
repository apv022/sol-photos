package photos

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestTimelineBounds(t *testing.T) {
	g := gallery{}
	g.recent[0] = &snapshot{"stable", time.Now(), []item{{Blob: "first"}, {Blob: "next"}}}
	request := func(id, positions string) (int, []item) {
		w := httptest.NewRecorder()
		g.timeline(w, httptest.NewRequest("GET", "/timeline?snapshot="+id+"&positions="+positions, nil))
		var result []item
		if w.Code == 200 {
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return w.Code, result
	}
	if code, items := request("stable", "1,0"); code != 200 || len(items) != 2 || items[0].Blob != "next" {
		t.Fatal(code, items)
	}
	for _, bad := range []string{"", "-1", "1,2", "01", strings.Repeat("0,", batchSize) + "0"} {
		if code, _ := request("stable", bad); code != 400 {
			t.Fatal(bad, code)
		}
	}
	if code, _ := request("other", "0"); code != 409 {
		t.Fatal("stale cursor")
	}
	g.recent[0].at = time.Now().Add(-time.Hour)
	if code, _ := request("stable", "0"); code != 409 {
		t.Fatal("expired cursor")
	}
}
