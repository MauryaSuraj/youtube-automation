# Channel Cleanup

Open a channel and choose **Maintenance → Channel Cleanup**. Stop generation and close other editing tabs first. The page is a dry-run view until you explicitly select records, enter `DELETE`, and press **Delete selected records**. There is no scheduled or automatic cleanup. Take a database backup before permanent deletion if you may need to restore a draft later.

## Eligible records

- Failed or completed research runs that contain no published ideas and are not referenced by channel automation. Failed research checkpoints may contain saved concepts; deleting one prevents resuming it.
- Suggested, rejected, or archived ideas that are not linked to a video project or calendar entry.
- Cancelled calendar entries without a project.
- Unstarted or unapproved video project drafts without publication, workflow, automation, or calendar links. A draft episode may be removed only if it has no approved stages, handoff, or current/historical visual references. An attached, unused draft script is retained, and can be cleaned separately after refreshing.
- Standalone draft scripts with no approved review, project, episode handoff, render, or media dependency.
- Draft characters that have no assets, approved versions/reviews, or known references.
- Failed/cancelled media attempts with no file path and only terminal related jobs. Managed production dependencies and referenced media are protected.
- Standalone failed/cancelled renders with no output files or publication/workflow links and only terminal jobs.

A refresh may reveal more eligible rows after removing their dependencies (for example, research runs become eligible after their unused ideas have been removed). The preview shows up to 250 rows per category; select up to 100 records per transaction.

## Safety

The API scopes all deletion operations to the signed-in owner and selected channel. It checks submitted record revision stamps and dependencies again inside a serializable database transaction. It refuses deletion during queued/running channel production, research or an uncertain app GPU reservation, and checks the BullMQ entries for selected failed media/render jobs. Any changed or protected selection aborts the entire transaction. A channel cleanup audit entry records the IDs and counts deleted.

Database cleanup never deletes actual stored files, model weights, channel configuration, published videos, approved scripts or characters, or successful outputs. It does not reset GPU locks, Redis, YouTube, or database volumes. Use Media & Storage Cleanup below for eligible file-bearing assets. Projects with approval/production history require a separate, reference-aware archive workflow. Failed/cancelled metadata may have untracked files on disk; this cleanup intentionally leaves them untouched. Database cleanup itself requires no schema migration.

## Media & Storage Cleanup

Use **Maintenance → Media Cleanup** (also linked from Media Library and Channel Cleanup). This separate page is for deleting physical files. It previews the file size, paths, status and category of eligible records. Select up to 50 records, type `DELETE FILES` and confirm. There is no automatic disk sweep.

Eligible file-bearing records:
- Unapproved READY, FAILED, CANCELLED or ARCHIVED scene media (images, clips, audio), including completed generation attempts when no other record references them. Approved assets and scripts with active workflow, automation or publication links are protected.
- Unapproved character images/sheets on versions without approved reviews, provided they are not referenced by another asset or episode.
- Standalone unpublished renders (ready, failed or cancelled) with terminal jobs, including their registered MP4, thumbnail and subtitle outputs. Workflow-managed renders are not removed.

The application checks file/asset/job references across channels, including episode revisions, script snapshots, character dependencies, render manifests, workflow stages and queue dispatch payloads. It verifies that the path matches a known app-generated file namespace, belongs to the selected record, is within the configured media volume, and is a regular file (no symlinks or hard links). Files assigned to another record remain protected. Unknown or inaccessible paths are not listed. Stop production and editing before cleanup; the app blocks tracked active jobs and GPU reservations across channels.

Metadata deletion and creation of a persistent `media_cleanup_files` journal occur in the same serializable transaction. After commit, the app checks references and file identity again and unlinks individual files, never directories. If removal cannot complete (for example a file is locked or the process restarts), **Retry pending files** resumes already-approved removals. The journal keeps changed or newly referenced files instead of deleting them. If the file was already absent, its pending entry is completed without claiming reclaimed bytes. The database migration is additive and runs automatically when the backend container starts.

The cleanup cannot delete orphan files with no registered database record, media in the ComfyUI container outside the configured application storage, model weights, or a fully produced/approved workflow project. It is not a full test-project purge or trash/restore system. A separate reference-aware archival workflow would be required for those. Keep backups if you may need to restore media.
