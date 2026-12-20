# Sol Photos

This is a staged app. Files owns the originals in SolDrive/Photos and
SolDrive/Nextcloud Import/Photos. Identical Files blob hashes produce one tile.
An on-device copy wins, followed by a path under Photos, then alphabetical order.
This changes the view only. It never deletes, moves or uploads a duplicate.
An online-only item shows its filename until you open it.
Photos rebuilds a timeline from files.list on open and Refresh, newest capture first, grouped by local date.
A capture time comes from the private feed, Sol's own capture name, or a verified camera or screenshot
file name. Anything else appears under Undated. Sync and modification times never date an item.
Filters show All, Camera, Screenshots or Videos. The private sources feed stores album labels and capture times keyed by blob. Android probes only the bounded thumbnail route for non-mirrored images.
Open an item to preview it or download the original. Video playback depends on browser codecs.
A video tile shows a poster and duration only after its bytes are on this device. The page draws the
poster and keeps it in IndexedDB. Playback streams the original on tap. A format the WebView cannot
decode offers Open original, which Android hands to another app.
Camera controls require a compatible shell. Saving to Files on one device does
not confirm recovery from an Anchor. Keep your independent camera backup.

The module uses only the public Sol SDK and embedded UI kit. Its photos.list action is for
the owner. It resolves every media request through files.read with a validated path and
matching version. Photos has no direct filesystem grant. A bounded in-memory cache holds
up to 192 square JPEG thumbnails. Preview generation is serialized, limited to JPEG, PNG
and GIF up to 32 MiB and 24 megapixels. Other items keep their name and download link.
Large galleries paginate rendering in groups of 120. Listing still visits each directory.
The app does not extract EXIF or rotate thumbnails based on EXIF orientation.

Run `make check`. For integration use a Go workspace containing Sol and this module.
A test host must register Photos and run its browser suite explicitly. The
Sol host must pin this module for Android backup format 2.
