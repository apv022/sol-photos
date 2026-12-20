# Photos
n## Android album backup
- [x] Merge exact blobs across albums. Keep capture date and album labels in a private feed. Serve bounded cache-only thumbnails for Android and guard rapid reopen.


## Local staging, 2026-12-19

Recovered review bundle 556a26e on master. Upstream had no refs. Keep this
module local until release approval. No pin, shell patch or deployment here.

- Reproduced and fixed. The timeline ignored Nextcloud Import/Photos and
  remote JPEG tiles requested originals for thumbnail generation. Browse both
  exact personal roots, group by full Files blob hash, suppress automatic
  remote thumbnails and recheck availability and version before serving.
  A missing or changed path cannot reuse the gallery cache. Never delete a
  duplicate or treat a matching entry as an independent backup.
- Superseded. Timeline, bounded thumbnails, ranges, original downloads and
  desktop playback already exist. The earlier Sol patches, Android bridge
  and temporary test runner are absent from Sol 52a6c8b. Earlier emulator
  boot attempts stalled. Desktop results cannot close any native checks.
- Open features. Import-time duplicate detection across both roots, durable
  retry and collision recovery, verified Anchor receipts, EXIF orientation,
  additional thumbnail codecs and large-library incremental indexing.
  Thumbnail rendering currently ignores orientation. Keep original bytes.
- Unverified platform work. Check Android full, limited and revoked album
  grants, original metadata permission, Off, low storage, Wi-Fi transitions,
  process restart and scheduled retry of new offline photos and videos.
  Check independent restore with the phone off before considering retention
  changes. Files deletions propagate to mirrored copies. Keep the existing
  camera uploader and originals.

## Checks and SDK handoff

make check, Chromium (4 checks including harness) and three disposable Linux
daemon tests passed with a separate test host. A synthetic Android-role Files
node listed an imported JPEG, refused an automatic remote thumbnail, opened
the original, exported a playable MP4 fixture through files.share_app and /raw,
and left its sibling uncached. An identical personal copy produced one tile.
Deleting that copy brought the import back. A first photos.list through 48
nested directories with one leaf took 220 ms under race detection, one sample.

Separately, a Linux source indexed JPEG and MP4 files with its Anchor down.
With stable loopback endpoints, a restart and reconnect replicated exact
bytes. A fresh third device restored them with only the Anchor running. A
subsequent Files deletion propagated and a separate duplicate survived.
Dynamic ports changed on restart and that earlier run did not reconnect.
This exercised Files replication, not Android job scheduling.

Sol's public API needs a user-granted media collection with stable item and
revision identity, original byte streams, revocation and change notification,
plus restart-safe background work with constraints and cancellation. Pin
and StatBlob.Local do not identify a verified durable copy on a chosen Anchor.
Provide a generic receipt tied to device, blob and size and an independent
restore check. No app-specific exception or source deletion.
