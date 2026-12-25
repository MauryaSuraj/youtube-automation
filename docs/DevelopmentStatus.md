# Development audit and status

## Integration candidate — 21 December 2026

The implementation branch now connects research → idea → calendar → project → script → scene media → approvals → preview → final MP4 → SEO → YouTube publishing → analytics → future research. Includes hybrid/automatic modes, local provider selection, encrypted OAuth/resumable upload handling, channel schedules, bounded preparation recovery, outbox recovery of never-started jobs, editorial and decoded-media quality checks, a limited CPU animation template, and licensed local music/cue mixing. Use [AutomationGuide.md](AutomationGuide.md) for configuration and manual acceptance.

Verified during this integration increment: backend and frontend builds, 141 unit tests across 28 suites, health API smoke test, fresh disposable PostgreSQL deployment of all 22 migrations, CPU-rendered six-shot animated sample and genuine FFmpeg editing/audio-mix checks. The opt-in PostgreSQL/Redis queue integration suite was not executed in this environment (18 skipped); older foreign-key differences already present in the migration history are deliberately preserved. No live Google OAuth/uploader, target-laptop GPU model inference, or neural Hindi voice quality was verified in this increment. CPU vector animation is limited to an authored rabbit-and-fox plot; arbitrary generative animation requires a working local graph and model.

The material below is a **historical development audit** from before this candidate, not the current feature inventory or a claim of deployment to the owner’s machine.

---

## Historical audit

This is a working audit against [MasterDevelopment.md](MasterDevelopment.md),
not a claim that the entire specification has been verified. Baseline revision:
`45a4846`; this document also covers the current uncommitted Phase A changes.
Do not reset databases, volumes, or local models while continuing this work.

## Evidence and current state

| Area | Status | Evidence and limitations |
| --- | --- | --- |
| Local stack | Partial | The Phase A changes and Phase B project foundation are deployed to the existing Compose stack. PostgreSQL, Redis, backend and frontend passed post-deployment checks; existing persistent volumes were retained. |
| Owner and channels | Partial | Session-based owner authentication and channel CRUD exist. End-to-end authorization across every route has not been audited. |
| AI and research | Partial | Local model discovery, task-specific selection, scripts and research APIs exist. Research estimates are not verified YouTube measurements; complete multi-stage scene generation remains missing. Actual model quality has not been verified. |
| Creative and approvals | Partial | Scripts, scenes, characters, revisions and approval checks exist. End-to-end creative quality and every revision edge case remain unverified. |
| Images and voice | Partial | ComfyUI and preview eSpeak providers, configurable workflows, asset review and local files exist. A small real ComfyUI image was generated; artistic and full-resolution quality are unverified. The supplied workflows do not consume character references, and Piper requires separately configured binaries and a compatible model. Neural Hindi voice quality remains unverified. |
| Rendering | Partial | Queued Remotion/FFmpeg MP4 rendering, thumbnails, subtitles and technical quality checks exist. A previous synthetic MP4 was verified. Music/SFX mixing, word-level timing and artistic quality checks are missing. |
| Navigation and distribution | Partial/missing | A channel-scoped video project workspace links ideas, research, calendar entries, scripts, scene characters, media and renders. The deployed workflow orchestrates script, storyboard, media requests, preview and final rendering with review checkpoints. Project editing and project-scoped approval, media and render views are deployed. Publishing, analytics and settings routes are placeholders; OAuth and publishing workflows are not complete. |
| Queue reliability | Partial | New jobs use a transactional outbox and stable BullMQ IDs. Missing never-started eSpeak jobs are restored. Never-started jobs can be cancelled; attempted jobs can be marked failed after explicit operator confirmation and an inactive queue check. Worker updates are fenced by attempt. Uncertain external work still requires operator investigation. |
| GPU scheduler | Partial | App-controlled inference uses a renewable owner-token Redis lease and persistent PostgreSQL fence. ComfyUI prompt IDs are recorded before submission where supported. Terminal ComfyUI recovery and audited operator recovery after independent process shutdown are fenced, including Redis-only legacy locks. Queue/model checks cannot prove that a rerouted instance or external process stopped. External clients bypass the scheduler. |
| Storage | Partial | Media and render reads share realpath containment; health probes use private temporary directories and report available filesystem capacity where supported. The filesystem could still change between path resolution and file opening; comprehensive storage lifecycle and crash recovery are not implemented. |
| Provider health | Partial | Health endpoints check PostgreSQL, Redis, Ollama, optional ComfyUI, eSpeak and storage. The provider page separately reports ComfyUI connectivity and workflow/node/checkpoint/sampler configuration checks, plus configured Hindi voice status. Overall health reflects PostgreSQL/Redis only; checks do not prove inference or image quality. |
| Security | Partial | Authenticated asset reads filter by owner/channel and reject paths resolving outside storage. A complete authorization and deployment security review has not been performed. |
| Tests | Partial | Builds, unit and isolated integration tests pass as listed below. Isolated voice/render checks and real Ollama and ComfyUI GPU inference passed. Actual provider crash and restart scenarios remain unverified. |

Voice longer than a storyboard scene now extends that scene in the rendered
timeline to the next whole second without changing the saved scene. The deployed
backend passed a synthetic render that checked audio beyond the original scene
boundary; a real project rerender remains to be verified.

### Additional audit notes

- **Broken before this increment:** a confirmed provider rejection could leave
  the GPU lock held; media download path checks followed symlinks outside the
  storage root; concurrent storage checks shared and deleted `.healthcheck`.
- **Duplicate functionality:** render and media had separate storage path
  checks; these now use one helper. Further duplication requires inspection.
- **Unused services/APIs:** no exhaustive dead-code analysis has been done;
  none are asserted unused solely because a call site was not observed.
- **Disconnected modules/UI:** publishing, analytics and settings are routed
  placeholders; the central end-to-end video project workflow is unfinished.
- **Performance:** inference is serialized and waits up to two minutes for
  the lock; real GPU capacity, memory residency and latency are unmeasured.
- **Database/technical debt:** PostgreSQL and Redis cannot commit atomically.
  The new outbox closes the initial dispatch gap for new jobs; later Redis data
  loss and existing jobs still need broader reconciliation. Retained outbox records
  have no cleanup policy yet. Existing records and volumes must be retained.

### Phase B workflow increment

The deployed workflow increment tracks script generation, storyboard
creation, media submission, preview rendering and final rendering. Script and
media approval are required in every mode. The user must explicitly approve a
quality-checked preview before a final render is queued; approved inputs are
rechecked. A completed final render requires a passing recorded quality check.
Publishing is not implemented.
Queued stages can be cancelled; recovery of a previously running stage requires
the operator to independently confirm that the original work stopped.

Backend and frontend builds passed. The backend unit suite passed 93 tests, and
the isolated PostgreSQL/Redis integration suite passed 18 tests, including
calendar-to-project linking, removed-scene recovery and final-render approval
checks. The workflow render
tests simulate render completion and quality records rather than producing a
real video. An isolated browser test of the freshly built frontend image with
mocked APIs verified project research, characters and storyboard tabs,
calendar links, the final-render control and project-scoped script navigation.
Phase B still needs complete verification of project context and orchestration
across the existing modules. SEO and publishing are Phase G; analytics is Phase H.
An isolated restore of a live backup upgraded from 13 to 15 migrations while
retaining representative record counts. The rebuilt candidate backend started
against that restore and a dedicated Redis instance, passed its health check,
and rejected unauthenticated channel and project requests. A live
image-generation queue entry was active during an earlier deployment check.
With a user-approved maintenance window, a fresh backup was restored and
migrated, queues and providers were checked idle, and only the backend and
frontend were restarted. Both returned healthy responses, protected endpoints
rejected unauthenticated requests, and representative record counts were
preserved. The prior browser test used mocked APIs; a post-deployment
browser test confirmed the live sign-in page loads without runtime errors.
An authenticated browser test and a real end-to-end provider workflow remain
unverified.

### Phase B development follow-up

The deployed follow-up adds owner- and channel-scoped editing of a project's title,
idea and calendar entry. An idea cannot be changed after a script or workflow
exists; calendar links must match the idea. Research lists link to existing
projects, script generation receives the linked keywords and research sources,
and project links resolve the project's own script in approvals, media and
render views. The storyboard tab edits scene content and assigns channel
characters using the existing script-version and approval flow. Stale scene
edits are rejected. An additive migration versions idea changes so script
generation cannot attach output produced for an outdated project context.

The backend and frontend builds passed; 93 unit and 19 isolated integration
tests passed, including validation, ownership and concurrent input changes.
The migration was applied to restored live backups before deployment, and
authenticated project creation, editing and reading passed against an isolated
candidate backend. After checking live jobs and providers were idle, only the
backend and frontend were restarted. The live migration completed, backend and
frontend responded, and representative record counts were preserved. The live
sign-in page loads, though the unauthenticated session check logs a 401 error in
the browser console. Authenticated live-browser testing and real-provider
end-to-end verification remain outstanding.

## Phase A implementation order

- [x] Establish baseline: backend build and 35 tests in 10 suites; frontend
  production build passed before this increment.
- [x] Make GPU release conservative for confirmed rejections/terminal
  ComfyUI failures; retain the lock for unknown outcomes. Add tests.
- [x] Share symlink-aware storage containment across media and rendering, and
  make storage health probes safe under concurrency. Add tests.
- [x] Persist new media/render jobs and dispatch payloads transactionally;
  retry failed dispatch and replay with stable queue IDs. Show render dispatch
  errors in the project UI. Add an additive Prisma migration and tests.
- [x] Recheck script approval and scene revision before queued media inference;
  reject new queued renders if their approved script version has changed.
- [x] Persist a GPU owner reservation in PostgreSQL so losing the Redis key
  alone cannot permit a second app-controlled inference.
- [x] Record provider identity, ComfyUI prompt ID and owner-scoped worker
  heartbeat; display the reservation snapshot without exposing its owner token.
- [x] Restore missing, never-started eSpeak queue entries; report missing image
  and render entries without automatically restarting uncertain work.
- [x] Prevent unclaimed duplicate workers from changing an active job and
  update media retry and asset status atomically.
- [x] Cancel never-started media and render jobs transactionally, with
  owner/channel scoping, worker-claim fencing and frontend controls. Preserve
  approved assets and permit a cancelled render project to be queued again.
  Already-dispatched or racing BullMQ entries may still retry and fail; they
  cannot be claimed by the current workers.
- [x] Show existing ComfyUI connectivity and configured Hindi voice health on
  the provider page; connectivity is not treated as workflow readiness.
- [x] Check the configured scene workflow and compare node types, checkpoint
  and sampler with ComfyUI's catalog without submitting inference; report
  blocked and unknown states separately and allow refresh in the provider UI.
- [x] Add renewable Redis GPU leases backed by the non-expiring database fence,
  and owner/heartbeat-fenced operator recovery for a tracked, terminal ComfyUI
  prompt with an empty provider queue and matching configured endpoint.
- [x] Report missing, terminal and inconsistent legacy or already-started queue
  jobs without restarting uncertain work or overwriting provider errors.
- [x] Define conservative retention: keep outbox and BullMQ records until a
  safe archival policy is implemented; monitor capacity in the meantime.
- [x] Report writable media storage and available capacity, distinguishing
  unknown capacity from a failed write check.
- [x] Add an audited operator-assisted path for uncertain database reservations
  after independent verification that the original worker, provider and related
  GPU work have stopped. It requires typed confirmation, a five-minute stale
  heartbeat, empty ComfyUI queue, no loaded Ollama models and unchanged
  ownership. Queue checks and heartbeat age alone are not proof of shutdown.
- [x] Extend operator-assisted recovery to Redis-only legacy locks using a
  temporary database fence and a compare-and-swap on the observed Redis owner.
  Legacy locks have no heartbeat or provider identity; an operator must
  independently identify and stop all original workers and providers first.
- [x] Make GPU waiting configurable and report stale or uncertain reservations
  during startup without clearing them.
- [x] Preassign and record ComfyUI prompt IDs before submitting to servers that
  support client IDs. If a server substitutes another ID, record that response;
  a lost response from such a server is still ambiguous and must not be
  automatically recovered from missing history.
- [x] Provide operator handling for started/stalled jobs after their underlying
  provider or render work is independently verified stopped. Recovery requires
  explicit confirmation and a missing or terminal queue entry, marks the job
  failed without retrying or releasing the GPU, and fences late worker attempts.
  Confirmation is an operator assertion, not automated proof of stopped work.
- [x] Improve provider diagnostics and storage reliability: inspect health,
  registry and storage services; distinguish reachability from readiness and
  report actual configured models, workflows and filesystem failures.
- [x] Run backend/frontend builds, unit and isolated integration tests and a
  non-destructive synthetic voice-to-MP4 check. Deploy after checking activity
  and verifying a database backup in an isolated restore.
- [x] Verify actual Ollama and ComfyUI inference on the intended GPU, separate
  from synthetic voice/render checks.
- [x] Verify an actual Ollama timeout and provider crash/restart using a
  disposable CPU-only provider, isolated PostgreSQL/Redis, a read-only model
  volume and the authenticated recovery API. The stale heartbeat was simulated
  in the isolated database rather than waiting five minutes.
- [ ] Verify ComfyUI crash/restart recovery on intended hardware. Do not
  automatically release uncertain work or assume that a URL identifies the
  original provider instance.
- [ ] Complete active inference cancellation: running ComfyUI image jobs now
  have cooperative, targeted cancellation with a durable request and no retry
  after an unconfirmed outcome. Image inference is also not automatically
  retried after any uncertain GPU execution. Running voice and other inference
  jobs are not supported.
- [ ] Implement automatic reconciliation of verifiably completed work and
  ComfyUI model-residency management without disrupting external workloads.

## Later phases

- [ ] B: connected project architecture and unified workflow. An additive
  VideoProject model, owner/channel-scoped APIs, revision-aware readiness,
  scoped workspace and links to existing research, calendar, script, media and
  rendering flows are implemented. Project-generated script association and
  recent job visibility are deployed. Workflow stage tracking and orchestration
  through final rendering are implemented. The newer project editing and
  context-integration follow-up remains undeployed; end-to-end provider
  verification and later-phase functionality remain unfinished.
- [ ] C: outline-first, high-quality scripts and storyboarding.
- [ ] D: visual workflows and genuine reference conditioning.
- [ ] E: neural Hindi voice and audio quality.
- [ ] F: layered production, mixing and final quality.
- [ ] G: research integration and distribution.
- [ ] H: analytics, full regression and final documentation.

## Verification for this increment

- The project-script increment is deployed: backend and frontend builds, 93 unit tests and 13
  isolated PostgreSQL/Redis integration tests passed. An isolated browser test
  with mocked APIs verified project navigation, topic prefill, linked script
  generation, job errors and channel switching. Competing script attachment
  rolls back generated script persistence; no real inference was requested.
  A fresh database backup was restored in isolation before deployment. Live
  workloads and GPU fences were clear; afterward backend health, frontend
  serving, authorization and existing record counts were verified.
- The Phase B project foundation is deployed. Backend and frontend builds,
  93 backend unit tests and 12 isolated PostgreSQL/Redis integration tests
  passed. An isolated browser test with mocked APIs verified idea prefill,
  project creation, script attachment, readiness and CSRF headers. A fresh
  database backup was restored in isolation, upgraded from 12 to 13 migrations,
  and retained the existing owner, channels, scripts and render projects.
  The candidate backend started against that restored database and isolated
  Redis. Before deployment, no active or pending jobs, GPU fences, ComfyUI
  prompts or loaded Ollama models were observed. After deployment, backend,
  PostgreSQL and Redis health, frontend serving, migration and unauthenticated
  API rejection were verified. This is a foundation, not completed orchestration.
- The running-image cancellation increment is deployed. Backend and frontend
  builds, 93 unit tests and 11 isolated PostgreSQL/Redis integration tests
  passed. The additive migration preserved representative existing records in
  an isolated upgrade test. A fresh production backup was restored in isolation
  before deployment; the deployed migration, backend health, frontend serving
  and cancellation endpoint authentication were verified.
  A CPU-only isolated ComfyUI instance cancelled a running prompt while a
  separate queued prompt completed. Killing and restarting that instance
  retained both isolated GPU fences; missing post-restart history did not
  permit recovery. Existing ComfyUI data was mounted read-only and the heartbeat
  was aged in the isolated database. This did not test a GPU process crash.
- An earlier increment passed 89 unit tests in 14 suites.
- All five new migrations and 10 integration tests passed against disposable
  PostgreSQL and Redis containers, including application startup, rollback,
  outage/replay, media/render dispatch and cancellation, owner scoping,
  cancellation-versus-claim races, authenticated GPU status and GPU fencing
  after Redis lock loss, renewable leases and fenced recovery. The latest Jest
  run reported an open-handle warning despite passing; an earlier
  `--detectOpenHandles` run did not report a handle.
  An isolated upgrade from the deployed six-migration baseline also preserved
  representative existing owner, channel, approved asset and pending job data.
  They do not execute live GPU inference. An earlier browser check displayed
  mocked GPU and provider states; the latest configuration UI has not been
  independently verified in a browser.
  The new configuration checks were also executed against the live ComfyUI
  catalog and local workflow without submitting an image job; the configured
  checkpoint and sampler were present.
- A disposable deployment generated Hindi eSpeak audio with measured metadata,
  rendered and downloaded a quality-checked synthetic MP4, and served the
  frontend. Separately, `qwen2.5:3b` produced valid structured output using
  approximately 2 GB of GPU memory, and ComfyUI generated a valid 256x256 PNG
  using the configured checkpoint. Both ran through the application GPU
  scheduler; only the generated test images were removed afterward. A second
  live ComfyUI run confirmed that the deployed provider recorded its prompt ID
  before submission and that ComfyUI accepted it.
- A disposable CPU-only Ollama instance was timed out, killed and restarted.
  Its database fence remained until the isolated authenticated recovery API
  verified the restarted provider and wrote an audit record. New scheduler work
  was admitted afterward. This does not test a real ComfyUI GPU process crash.
- A live PostgreSQL backup was successfully restored in an isolated container.
  After a fresh activity check found no queued/active jobs, provider queue or
  loaded Ollama model, the backend and frontend were deployed. All 11 migrations
  are applied; health and authenticated-endpoint protection passed, and the
  frontend loaded in a browser. No production data or volumes were deleted.
  A fresh verified backup also preceded deployment of the legacy-lock and
  configurable-wait changes. After deployment, backend health, frontend
  HTTP serving, recovery authentication and idle provider checks passed.
  Phase A is **not complete**: ComfyUI crash/restart recovery and the remaining
  scheduler capabilities above still need work.
