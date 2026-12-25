UPDATE "production_workflows"
SET "status" = 'COMPLETED', "current_stage" = 'EXPORT_READY',
    "message" = 'Final video passed technical checks and is ready to download. Publishing is not yet available.'
WHERE "status" = 'WAITING_MANUAL' AND "current_stage" = 'PUBLISHING_UNAVAILABLE';
UPDATE "render_projects" r SET "workflow_managed" = true
WHERE EXISTS (SELECT 1 FROM "production_workflow_stages" s WHERE s."output"->>'renderProjectId' = r."id"::text);
