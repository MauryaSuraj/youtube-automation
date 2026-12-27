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

This feature never deletes actual stored files, model weights, channel configuration, published videos, approved scripts or characters, or successful outputs. It does not reset GPU locks, Redis, YouTube, or database volumes. File-bearing assets and projects with approval/production history require a separate, reference-aware retention or archive workflow. Failed/cancelled metadata may have untracked files on disk; this cleanup intentionally leaves them untouched. There is no database schema migration.
