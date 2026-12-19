# about import

`scripts/about_import.py` brings about pages from the pre-cutover backup (`stream.dump`, `s3.tar.gz`, Dec 17 2026) into accounts on the new site that have no page yet. Billy said yes to this on Dec 18 2026.

## what it does

1. Creates a scratch database `about_import_<time>_<random>` in the live postgres container and restores only `streamers`, `about_files` and `oauth_identities` from the dump into it. It refuses any other database name.
2. Matches each old page to a current user:
   - a shared login (`oauth_identities` provider and provider id) wins, so a renamed account is found;
   - otherwise the same name, unless both accounts have a login of the same provider with different ids. When the old account had a login and the new one shares none, the name alone is not trusted: it is listed and skipped unless named in `--trust`;
   - a name and a login that point at two different users, or two old pages that land on one user, are skipped as unsafe.
   - `--map old=new` (repeatable) puts the old page `old` on the current account `new`, for people who came back under another name. It replaces the automatic match for that old page and follows the same fill rules. The dry run prints every mapping and what it will do, with a note when the old login points at another account or differs. A mapping onto an account that another old page with content also lands on skips both.
   Old test streamers (`is_test`) are skipped unless `--keep-tests`. Pages that only exist as the pre-grid v1 `about_page` are listed and not imported.
3. Fills only what is empty. The page (`about_published` from the old `about_live`, `about_draft`) is written only when the user's published page and draft both have no blocks. `about_presets` is written only when no preset slot has blocks. The check runs again inside the write, row locked, so a page built between the dry run and the apply is left alone.
4. Keeps every block as it was, retired kinds included (schedule, stats, gallery, clip, sound, quote, panel, buttons, divider). Only the layout of old 10 column pages, and of span-based pages from before the free grid, is moved to 16 columns the way the editor's grid size change does it.
5. Copies the pictures and videos the imported docs use (`file`, `bg`, gallery `items[].file`) from `about/<old id>/<file>.<ext>` in the old bucket to `about/<new id>/<file>.<ext>` in the live bucket, only when that key is missing, and adds their `about_files` rows with `ON CONFLICT DO NOTHING`. Audio keeps its mime and is stored under `.bin`, which is where the current api looks for it. It never deletes or replaces an object or a row.
6. All database writes are one transaction. A second run finds nothing to do.
7. The scratch database, the old bucket container and its volume are removed at the end, also on errors.

`--dry-run` does all the reading, prints the plan and writes nothing. `--apply` does the same, then copies and writes. The report lists who would be filled and how they were matched, who was skipped and why, objects to copy or missing, and every block kind found in the backup.

## running it on the data node

Run as `eve` on the ThinkPad, from the repo, inside `tmux` so a dropped ssh session can't stop it halfway. The old bucket is served from a temporary seaweedfs container on `127.0.0.1`; the live bucket is reached at the `s3` container's address. The s3 tar is unpacked into a docker volume, so check free space under `/home/docker` first.

```
cd /home/eve/STREAM/slop-stream-architecture && git pull
ls /home/eve/STREAM/backups/
B=/home/eve/STREAM/backups/pre-boards-cutover-20261217
python3 scripts/about_import.py --dry-run --docker "sudo docker" --dump $B/stream.dump --s3-tar $B/s3.tar.gz
```

Take a backup of the live data first (on the edge: `sudo systemctl start slop-backup.service`, then `ls -l /srv/backups/latest/`), then:

```
python3 scripts/about_import.py --apply --docker "sudo docker" --dump $B/stream.dump --s3-tar $B/s3.tar.gz
```

Read the dry run's list of names skipped for a missing login. If Billy confirms some of them are the same people, add `--trust a,b` to the apply. For old pages with no account of that name, Billy can say where each goes: add `--map cause7b7=newname` once per page to the dry run, check the `mappings` lines, then apply with the same flags. `--only a,b` limits it to some names, old or new. `--live-s3`, `--live-bucket`, `--old-bucket` and the key flags override the defaults (`nodentity` and `stream` seaweedfs, as in `docker-compose.yml` before and after the rename).

## after the import

Files used only by retired blocks (gallery items, clip, sound, panel) are kept by the import, but the current api's sweep keeps only `file` and `bg` of known kinds, so a user's next save can drop them until the editor keeps retired kinds and their files.

## tests

`python3 -I test/about-import/test_about_import.py` and `bash test/about-import/e2e.sh` (docker). See `test/README.md`.
