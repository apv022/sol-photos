package photos

import (
	"path"
	"regexp"
	"strings"
	"time"
)

// A normalized capture time is either a UTC instant ("2006-01-02T15:04:05.000Z") or a camera
// wall time with no zone ("2006-01-02T15:04:05.000"). A wall time is never given a zone here:
// the viewer places it in its own local day. Nothing falls back to a sync or modification
// time, so an item without trustworthy evidence stays undated.
const (
	takenMetadata = "metadata" // recorded at backup from MediaStore or EXIF, or Sol's own name
	takenFilename = "filename" // a verified camera or screenshot naming convention
)

var (
	// Sol's backup name: Photos/<capture with ':' as '-'>--<sha256>[-n].<ext> (PhotoPolicy.path).
	solName = regexp.MustCompile(`^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})(\.\d{3})(Z?)--[0-9a-f]{64}(?:-\d{1,2})?\.[a-z0-9]+$`)
	// Conventions whose clock is known. Earlier Sol backups kept the stem before a hash suffix.
	names = []struct {
		re     *regexp.Regexp
		layout string
		utc    bool
	}{
		// Android SystemUI: Screenshot_20240305-221530[_App].png, local wall time.
		{regexp.MustCompile(`(?i)^Screenshot_(\d{8})[-_](\d{6})(?:[^0-9]|$)`), "20060102150405", false},
		// Several Android skins: Screenshot_2024-03-05-22-15-30[-123][_pkg].jpg, local wall time.
		{regexp.MustCompile(`(?i)^Screenshot_(\d{4})-(\d{2})-(\d{2})[-_](\d{2})-(\d{2})-(\d{2})(?:[^0-9]|$)`), "20060102150405", false},
		// Pixel Camera: PXL_20240305_221530123[.MP][~2].jpg names the UTC time in milliseconds.
		{regexp.MustCompile(`^PXL_(\d{8})_(\d{9})(?:[^0-9]|$)`), "20060102150405.000", true},
		// AOSP Camera and many OEM cameras: IMG_20240305_221530.jpg and VID_…, local wall time.
		{regexp.MustCompile(`^(?:IMG|VID)_(\d{8})_(\d{6})(?:[^0-9]|$)`), "20060102150405", false},
	}
)

// plausible rejects digits that only look like a date.
func plausible(t time.Time) bool { return t.Year() >= 1990 && t.Year() <= 2100 }

func format(t time.Time, utc bool) string {
	if utc {
		return t.UTC().Format(captureLayout)
	}
	return t.Format(strings.TrimSuffix(captureLayout, "Z"))
}

// fromPath recovers a capture time from a file name alone. The second result says how.
func fromPath(p string) (string, string) {
	base := path.Base(p)
	if m := solName.FindStringSubmatch(base); m != nil {
		s := m[1] + "T" + m[2] + ":" + m[3] + ":" + m[4] + m[5] + m[6]
		if validCapture(s) {
			return s, takenMetadata
		}
	}
	for _, n := range names {
		m := n.re.FindStringSubmatch(base)
		if m == nil {
			continue
		}
		digits := strings.Join(m[1:], "")
		if n.utc {
			digits = digits[:14] + "." + digits[14:]
		}
		t, err := time.Parse(n.layout, digits)
		if err != nil || !plausible(t) || t.Format(n.layout) != digits {
			continue
		}
		return format(t, n.utc), takenFilename
	}
	return "", ""
}

// instant orders normalized times on the server, which does not know the viewer's zone, so a
// wall time is compared as if it were UTC. The UI orders them again in its own zone.
func instant(s string) (time.Time, bool) {
	layout := captureLayout
	if !strings.HasSuffix(s, "Z") {
		layout = strings.TrimSuffix(layout, "Z")
	}
	t, err := time.Parse(layout, s)
	return t, err == nil
}

// earlier reports whether a is a better pick than b among equally trusted candidates. The
// earliest time wins so the result does not depend on which copy or feed entry came first.
func earlier(a, b string) bool {
	ta, _ := instant(a)
	tb, _ := instant(b)
	if !ta.Equal(tb) {
		return ta.Before(tb)
	}
	return a < b
}

// classify marks screenshots and camera items from labels and names. A video can be both
// a camera item and a video. Labels come from the private sources feed or the folder name.
func classify(p *item, paths []string) {
	for _, a := range p.Albums {
		switch strings.ToLower(a) {
		case "screenshots", "screenshot":
			p.Screenshot = true
		case "camera", "dcim":
			p.Camera = true
		}
	}
	for _, q := range paths {
		base := strings.ToLower(path.Base(q))
		if strings.HasPrefix(base, "screenshot") {
			p.Screenshot = true
		}
		if strings.HasPrefix(base, "pxl_") || strings.HasPrefix(base, "img_") || strings.HasPrefix(base, "vid_") {
			p.Camera = true
		}
		for _, dir := range strings.Split(strings.ToLower(path.Dir(q)), "/") {
			switch dir {
			case "screenshots":
				p.Screenshot = true
			case "camera", "dcim":
				p.Camera = true
			}
		}
	}
	if p.Screenshot {
		p.Camera = false
	}
}

// newest orders the timeline: newest normalized capture first, undated last, then by blob
// hash and path so equal times keep one order on every device and every refresh.
func newest(a, b item) bool {
	if (a.Taken == "") != (b.Taken == "") {
		return a.Taken != ""
	}
	if a.Taken != b.Taken {
		ta, _ := instant(a.Taken)
		tb, _ := instant(b.Taken)
		if !ta.Equal(tb) {
			return ta.After(tb)
		}
	}
	if a.Blob != b.Blob {
		return a.Blob < b.Blob
	}
	return a.Path < b.Path
}
