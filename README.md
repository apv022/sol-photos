# Sol Photos

Open **Photos** to browse images already in Files. Items without a reliable capture date appear under **Undated**. Open a tile to view it, or use Files to manage its original.

<p align="center">
<a href="docs/tour/sol-photos-light.webp"><img src="docs/tour/sol-photos-light.webp" alt="Gallery of original landscape illustrations" width="75%"></a>
<a href="docs/tour/sol-phone-photos-light.webp"><img src="docs/tour/sol-phone-photos-light.webp" alt="The same pictures at phone width" width="21%"></a>
</p>

*Bundled with [Sol 0.3.42](https://github.com/apv022/sol/releases/tag/v0.3.42). Desktop and phone-width browser views use synthetic data and a local build with loopback app connections.*

## How the gallery is built

Files owns the originals in SolDrive/Photos and
SolDrive/Nextcloud Import/Photos. Identical Files blob hashes produce one tile.
An on-device copy wins, followed by a path under Photos, then alphabetical order.
This changes the view only. It never deletes, moves or uploads a duplicate.
An online-only item shows a placeholder until you open it.
Photos rebuilds a timeline from files.list on open, Refresh and changes to Files or backup metadata, newest capture first, grouped by local date.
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
Scroll continuously. The viewer follows the active filter, including across batch boundaries.
Swipe horizontally, use the arrow keys or choose Previous or Next. Back returns to the same grid position.
A video reached through navigation waits for Play.

Listing still visits each directory. The initial response carries an index of dates, filter flags
and albums proportional to the library size. The browser keeps up to six batches of 64 full
records and mounts only nearby rows. At most four image previews run at a time. Scrolling away
releases their object URLs and cancels pending requests. Each cursor refers to a fixed snapshot.
Refresh if a snapshot expires after 30 minutes of inactivity or two newer lists replace it.
The app does not extract EXIF or rotate thumbnails based on EXIF orientation.

Run `make check`. For integration use a Go workspace containing Sol and this module.
A test host must register Photos and run its browser suite explicitly. The
Sol host must pin this module for Android backup format 2.
