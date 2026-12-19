package photos

import (
	"context"
	"errors"
	"io"

	"github.com/apv022/sol/sdk/go/sol"
)

// blobReader reads a blob by hash through the API, so playback and downloads work for files
// that are not on disk: Range requests become blob ranges and nothing is written locally.
type blobReader struct {
	ctx  context.Context
	api  sol.API
	hash string
	from string
	size int64
	off  int64
	cur  io.ReadCloser
}

func (b *blobReader) Read(p []byte) (int, error) {
	if b.off >= b.size {
		return 0, io.EOF
	}
	if b.cur == nil {
		rc, err := b.api.GetBlob(b.ctx, b.hash, sol.BlobOptions{From: b.from, Offset: b.off})
		if err != nil {
			return 0, err
		}
		b.cur = rc
	}
	n, err := b.cur.Read(p)
	b.off += int64(n)
	return n, err
}

func (b *blobReader) Seek(off int64, whence int) (int64, error) {
	switch whence {
	case io.SeekStart:
	case io.SeekCurrent:
		off += b.off
	case io.SeekEnd:
		off += b.size
	}
	if off < 0 {
		return 0, errors.New("negative position")
	}
	if off != b.off && b.cur != nil {
		_ = b.cur.Close()
		b.cur = nil
	}
	b.off = off
	return off, nil
}

func (b *blobReader) Close() error {
	if b.cur != nil {
		return b.cur.Close()
	}
	return nil
}
