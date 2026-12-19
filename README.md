# Sol Photos

Open Photos from Sol. Files owns the originals in SolDrive/Photos.
Photos rebuilds a timeline from files.list on open and Refresh, newest Files modification first.
Open an item to preview it or download the original. Video playback depends on browser codecs.
The mobile controls are supplied by the existing Android shell.

The module uses only the public Sol SDK and embedded UI kit. Its photos.list action is for
the owner. It resolves every media request through files.read with a validated path and
matching version. Photos has no direct filesystem grant. A bounded in-memory cache holds
up to 192 square JPEG thumbnails. Preview generation is serialized, limited to JPEG, PNG
and GIF up to 32 MiB and 24 megapixels. Other items keep their name and download link.
Large galleries paginate rendering in groups of 120. Listing still visits each directory.
The app does not extract EXIF or rotate thumbnails based on EXIF orientation.

Run `make check`. For integration use a Go workspace containing Sol and this module.
From Sol run `make browser-test` and `go test -race ./internal/e2e -run TestPhotosAcrossDevices`.
Sol builds and ships Photos with the other builtins. No separate installation is needed.
