Act as a Principal Software Architect, Senior Full-Stack Developer,
AI/ML Engineer, DevOps Engineer, UI/UX Designer and QA Engineer.

Your responsibility is to audit, improve, integrate and complete the
existing AI Creator OS application in this repository.

Repository:
https://github.com/MauryaSuraj/youtube-automation

============================================================
1. PROJECT OBJECTIVE
============================================================

Build a complete, self-hosted AI-powered YouTube content production
and automation platform.

The application must manage multiple YouTube channels belonging
to a single owner.

The system should automate the entire content lifecycle:

Channel Configuration
    -> Competitor Research
    -> Content Research
    -> Topic Discovery
    -> Idea Selection
    -> Content Planning
    -> Story Writing
    -> Script Editing
    -> Character Creation
    -> Storyboard Generation
    -> Image Generation
    -> Voice Generation
    -> Animation
    -> Video Editing
    -> Quality Review
    -> Thumbnail Generation
    -> SEO Optimization
    -> Publishing Schedule
    -> YouTube Upload
    -> Performance Analytics
    -> Future Content Optimization

The primary content type is animated Hindi YouTube videos.

The application must support:

- YouTube Shorts.
- Long-form videos.
- Hindi storytelling.
- Mythological stories.
- Comedy stories.
- Educational content.
- Moral stories.
- Other configurable channel categories.
- Multiple independent channel configurations.
- Manual, hybrid and automatic production workflows.

This is a private application, not a commercial SaaS product.

============================================================
2. EXISTING TECHNOLOGY STACK
============================================================

Preserve and improve the current technology stack:

Frontend:
- Angular
- TypeScript
- Existing UI architecture

Backend:
- NestJS
- TypeScript
- REST APIs
- Prisma ORM
- PostgreSQL
- Redis
- BullMQ

AI:
- Ollama
- ComfyUI
- Stable Diffusion
- eSpeak NG
- Piper provider

Video:
- Remotion
- FFmpeg
- FFprobe

Infrastructure:
- Docker
- Docker Compose
- WSL2
- Windows

Do not rewrite the application from scratch.

Do not introduce Laravel, Kubernetes, unnecessary microservices,
commercial subscription functionality or mandatory paid AI APIs.

Reuse and refactor existing components wherever possible.

============================================================
3. HARDWARE AND RESOURCE CONSTRAINTS
============================================================

The application will run on:

CPU:
AMD Ryzen 7 5800H
8 cores / 16 threads

RAM:
16 GB

GPU:
NVIDIA GeForce RTX 3060 Laptop GPU
6 GB VRAM

Storage:
Approximately 300 GB available disk space.

Environment:
Windows, WSL2, Ubuntu and Docker Desktop.

Requirements:

- Prefer free and locally executable AI models.
- Avoid simultaneous GPU-intensive operations.
- Support CPU execution and GPU acceleration.
- Implement configurable resource limits.
- Support lightweight preview generation.
- Avoid repeatedly loading unnecessary AI models.
- Monitor RAM, VRAM, disk and CPU usage.
- Never assume cloud GPU availability.
- Paid providers may be supported through optional interfaces,
  but must never be required.

============================================================
4. INITIAL REPOSITORY AUDIT
============================================================

Before making changes, inspect the entire repository.

Review:

- README.
- AGENTS.md and existing development instructions.
- Docker Compose configuration.
- Dockerfiles.
- Environment variables.
- Prisma schema and migrations.
- Backend modules and services.
- Angular components, services and routes.
- AI provider implementations.
- Queue processing.
- ComfyUI workflows.
- Remotion compositions.
- Authentication and authorization.
- Existing unit and integration tests.

Compare existing functionality against this specification.

Create a development audit containing:

- Implemented functionality.
- Partially implemented functionality.
- Missing functionality.
- Broken functionality.
- Duplicate functionality.
- Unused services and APIs.
- Disconnected modules.
- Security concerns.
- Performance concerns.
- UI inconsistencies.
- Database concerns.
- Technical debt.

Do not classify functionality as complete merely because a service,
interface, button, DTO or database table exists.

Verify that each feature is connected to an executable workflow.

Preserve existing user data and working functionality.

============================================================
5. KNOWN PROBLEMS TO FIX
============================================================

The previous repository review identified these problems:

1. Hindi scripts contain unnatural language and meaningless sentences.
2. Stories lack continuity and narrative progression.
3. Scenes repeat substantially similar narration.
4. Script duration does not reliably match narration duration.
5. The application generates entire scripts in a single AI request.
6. The editing model configuration exists without a real editing pipeline.
7. Images do not consistently match the intended scenes.
8. AI-generated faces are distorted.
9. Multiple characters overlap or merge.
10. Character appearance changes between scenes.
11. Character reference image paths are collected but are not used
    for actual ComfyUI reference conditioning.
12. Character and background workflows are basic text-to-image workflows.
13. Workflow selection is not properly integrated.
14. eSpeak voices sound metallic and unnatural.
15. Piper provider exists but its runtime and Hindi voice models
    are not properly deployed.
16. Character-specific voice profiles are not used.
17. The renderer behaves like an image slideshow.
18. Actual 2D character animation is missing.
19. Research, Studio, Characters, Media and Production feel disconnected.
20. Existing backend capabilities are not fully available through the UI.
21. GPU lock failures can permanently block inference.
22. Queue and database job states can become inconsistent after crashes.
23. Research is largely AI-estimated rather than data-driven.
24. Publishing is incomplete.
25. Analytics is incomplete.
26. Labels and terminology across the UI are inconsistent.
27. The application lacks a central video production lifecycle.

Revalidate every issue against the current repository because some
may have been partially fixed since the previous review.

============================================================
6. CENTRAL VIDEO PROJECT ARCHITECTURE
============================================================

Introduce a central Video Project or equivalent production entity.

Do not create duplicate models if a suitable entity already exists.

Every video must belong to exactly one channel and have a stable
project identifier.

A Video Project should connect:

- Channel.
- Content idea.
- Research results.
- Content calendar entry.
- Story outline.
- Script and script versions.
- Characters and character versions.
- Scenes.
- Shots.
- Image assets.
- Voice assets.
- Background assets.
- Sound effects.
- Music.
- Animation timeline.
- Render jobs.
- Render outputs.
- Thumbnails.
- SEO metadata.
- Approval requests.
- Publishing schedule.
- YouTube video identifier.
- Analytics.

Each module must use the same project context.

Do not require the user to manually copy identifiers, titles,
scripts or generated content between modules.

Implement project-level production status and individual stage status.

Suggested lifecycle:

DRAFT
RESEARCHING
RESEARCH_COMPLETED
IDEA_SELECTED
OUTLINE_GENERATING
SCRIPT_GENERATING
SCRIPT_REVIEW
STORYBOARD_GENERATING
CHARACTERS_GENERATING
MEDIA_GENERATING
MEDIA_REVIEW
TIMELINE_GENERATING
RENDERING
FINAL_REVIEW
SEO_GENERATING
READY_TO_PUBLISH
SCHEDULED
UPLOADING
PUBLISHED
FAILED
PAUSED
CANCELLED

Use appropriate stage-level states rather than relying exclusively
on one global status field.

Track:

- Current stage.
- Stage progress.
- Input revision.
- Output revision.
- Dependencies.
- Start time.
- Completion time.
- Attempts.
- Failure reason.
- Approval requirements.
- Generated artifacts.

============================================================
7. MODULE CONNECTIONS AND DATA FLOW
============================================================

This is a critical requirement.

All modules must operate as parts of one connected application.

Implement the following connections.

A. CHANNEL -> RESEARCH

When a channel is selected:

- Load its niche.
- Load its target audience.
- Load its preferred language.
- Load its competitor list.
- Load its content strategy.
- Load its video duration preferences.
- Load its historical performance data when available.

Research must automatically use this configuration.

B. RESEARCH -> CONTENT IDEAS

Research results must generate reusable content ideas.

Each idea must contain:

- Suggested topic.
- Research references.
- Target audience.
- Content format.
- Estimated opportunity.
- Relevant keywords.
- Original content angle.
- Research confidence.

Allow:

- Select idea.
- Reject idea.
- Save idea.
- Regenerate idea.
- Create video project from idea.
- Add idea to content calendar.

C. CONTENT CALENDAR -> VIDEO PROJECT

A calendar entry must link to a video project.

Allow users to:

- Create a project directly from a calendar entry.
- Assign production dates.
- Assign publishing dates.
- View production readiness.
- Reschedule content.
- Identify delayed projects.

If a scheduled production date arrives, the automation engine
should start the relevant project when configured to do so.

D. VIDEO PROJECT -> STORY AND SCRIPT

Use selected idea and research data to generate:

- Story brief.
- Story outline.
- Audience hook.
- Character requirements.
- Script.
- Dialogues.
- Narration.
- Scene breakdown.
- Story continuity information.

Automatically associate all outputs with the project.

E. SCRIPT -> CHARACTER STUDIO

Extract recurring and scene-specific characters.

Search the existing channel character library.

If a suitable character exists, reuse its approved version.

If a character does not exist:

- Create a character draft.
- Generate reference images.
- Generate expressions and poses as needed.
- Request approval according to workflow settings.

Do not create duplicate characters unnecessarily.

F. SCRIPT + CHARACTERS -> STORYBOARD

Create a scene-by-scene and shot-by-shot storyboard containing:

- Character references.
- Actions.
- Dialogue.
- Narration.
- Background.
- Environment.
- Camera angle.
- Character placement.
- Facial expression.
- Animation direction.
- Estimated duration.
- Visual prompt.

G. STORYBOARD -> MEDIA GENERATION

Automatically generate required:

- Character images.
- Background images.
- Scene compositions.
- Voice narration.
- Character dialogues.
- Sound effects.
- Supporting visual assets.

Track generation per scene and shot.

H. MEDIA -> EDITING TIMELINE

After required assets are generated and approved:

- Calculate actual voice durations.
- Assemble scenes.
- Place characters and backgrounds.
- Add camera movement.
- Add transitions.
- Synchronize subtitles.
- Add background music.
- Add sound effects.
- Build the video timeline.

I. EDITING TIMELINE -> RENDER STUDIO

Automatically create or update the corresponding render project.

Support:

- Draft preview.
- Scene preview.
- Low-resolution preview.
- Final render.

J. FINAL VIDEO -> SEO STUDIO

Use approved script, final video duration and research data
to generate relevant metadata.

K. SEO + FINAL VIDEO -> PUBLISHING

The publishing module must receive:

- Final video.
- Approved thumbnail.
- Title.
- Description.
- Tags.
- Audience settings.
- Visibility settings.
- Scheduled publishing time.

L. PUBLISHING -> ANALYTICS

Store the YouTube video identifier and associate analytics
with the original video project.

M. ANALYTICS -> FUTURE RESEARCH

Use actual performance information to improve future content
recommendations.

Every connection must be implemented through backend orchestration
and corresponding UI actions, not through manual copying.

============================================================
8. PRODUCTION WORKFLOW ENGINE
============================================================

Implement a centralized production orchestrator using
the existing BullMQ and Redis infrastructure.

Create reusable stage handlers.

Example conceptual stages:

- ResearchStage
- IdeaStage
- OutlineStage
- ScriptStage
- ScriptEditingStage
- CharacterStage
- StoryboardStage
- ImageGenerationStage
- VoiceGenerationStage
- MediaReviewStage
- TimelineStage
- RenderingStage
- QualityReviewStage
- SEOStage
- PublishingStage
- AnalyticsStage

Each stage must have:

- Defined input.
- Defined output.
- Input validation.
- Dependency checks.
- Execution status.
- Retry strategy.
- Timeout.
- Error handling.
- Idempotency.
- Version tracking.
- Cancellation support.
- Progress reporting.

Support workflow execution modes:

MANUAL:
User starts each stage.

HYBRID:
System automatically executes stages but pauses at configured
approval checkpoints.

AUTOMATIC:
System progresses automatically through enabled stages after
validation and configured quality checks.

Default to HYBRID.

Public publishing should require final approval by default.
Only allow automatic publishing when explicitly enabled for
the relevant channel.

Do not silently publish failing or unreviewed content.

============================================================
9. GPU SCHEDULER AND RESOURCE MANAGEMENT
============================================================

Review and fix the existing GpuSchedulerService.

Known issue:

The current Redis lock may be retained indefinitely if
an inference operation fails.

Implement:

- Renewable GPU reservation leases.
- Owner tokens.
- Worker heartbeat.
- Provider job identifiers.
- Safe lock renewal.
- Provider execution state.
- Terminal failure detection.
- Timeout reconciliation.
- Cancellation.
- Crash recovery.
- Startup reconciliation.
- Administrative recovery controls.
- Configurable waiting policy.

Distinguish:

- Completed inference.
- Confirmed terminal failure.
- Rejected request.
- Unknown provider execution state.
- Provider timeout.
- Worker crash.

Do not blindly release GPU locks on timeouts when an underlying
provider might still be processing.

Do not allow expired reservations to start conflicting GPU work
until the previous execution has been reconciled.

Manage model residency:

- Ollama model unloading where appropriate.
- ComfyUI model memory management.
- Sequential GPU-intensive jobs.
- Configurable inference concurrency.

A failed Ollama or ComfyUI operation must not permanently block
the entire production pipeline.

Display GPU state in the application.

============================================================
10. JOB RELIABILITY AND RECOVERY
============================================================

Improve existing queue processing.

Handle:

- Duplicate requests.
- Duplicate jobs.
- Database job creation followed by queue dispatch failure.
- Queue dispatch followed by database failure.
- Worker termination.
- Backend restart.
- Docker restart.
- Redis restart.
- Long-running jobs.
- Stalled jobs.
- Provider timeouts.

Implement:

- Idempotency keys.
- Transactional outbox or equivalent reliable dispatch.
- Job reconciliation.
- Stale job recovery.
- Bounded retries.
- Exponential backoff where appropriate.
- Failure classification.
- Dead-letter handling or equivalent failed-job management.
- Job cancellation.
- Retry reporting.

Never place large image, audio or video binaries in Redis.

Use persistent storage for generated files.

============================================================
11. AI MODEL AND PROVIDER MANAGEMENT
============================================================

Improve the existing model registry.

Allow administrators to configure models by:

- Channel.
- Research task.
- Story planning task.
- Script generation task.
- Hindi editing task.
- Script review task.
- Visual prompt generation task.
- SEO generation task.

Use the following priority:

Explicit model selection
    -> Channel-specific configuration
    -> Task-specific configuration
    -> Global configuration
    -> Valid installed default.

Discover locally installed Ollama models.

Do not silently fall back to an incompatible model.

Add:

- Model availability.
- Provider health.
- Model capabilities.
- Context configuration.
- Generation temperature.
- Output limits.
- Timeout settings.
- Model usage statistics.
- Model benchmark results.
- Configurable provider selection.

Evaluate existing qwen2.5:3b against a stronger local quantized
model such as qwen2.5:7b.

Do not assume a larger model automatically produces better Hindi.

Benchmark quality and resource consumption before changing
the default production model.

============================================================
12. MULTI-STAGE HINDI SCRIPT GENERATION
============================================================

Replace the single-request script generation approach with
a structured generation pipeline.

Implement logical agents as NestJS services.

An agent does not require a separate AI model or process.

Agents:

1. Research Agent
2. Story Planner
3. Character Planner
4. Hindi Scriptwriter
5. Hindi Language Editor
6. Continuity Reviewer
7. Repetition Checker
8. Scene Director
9. Visual Prompt Director
10. Quality Reviewer

Use structured JSON outputs validated against schemas.

The script generation pipeline must:

1. Understand the topic and audience.
2. Generate an original story outline.
3. Define the narrative beginning, development and conclusion.
4. Establish character motivations.
5. Write natural conversational Hindi.
6. Write character-specific dialogue.
7. Edit unnatural Hindi sentences.
8. Review story progression.
9. Detect repeated or contradictory scenes.
10. Convert the approved story into scenes and shots.

Language requirements:

- Natural Hindi written in Devanagari.
- Understandable spoken sentences.
- Correct grammar.
- Correct context.
- Appropriate vocabulary for the target audience.
- No meaningless translated phrases.
- No unnecessary English words.
- No repeated generic paragraphs.
- Appropriate character names and relationships.

Example of unacceptable writing:

"कृष्ण और सुधामा की मिलावट एक नई चरित्रता पैदा कर गई।"

Example of expected writing:

"कई वर्षों बाद जब सुदामा द्वारका पहुँचे, तो कृष्ण ने उन्हें
देखते ही गले लगा लिया। अपने पुराने मित्र को सामने देखकर
उनकी आँखें खुशी से भर आईं।"

Do not rely only on Devanagari character percentages.

Language validation must include:

- Empty or meaningless text.
- Language mismatch.
- Sentence completeness.
- Repetition.
- Near-duplicate narration.
- Contradictions.
- Character consistency.
- Story progression.
- Pronunciation considerations.
- Target duration.

Add a Hindi proofreading and revision stage.

Allow rejection and regeneration of individual scenes without
regenerating the entire script unnecessarily.

============================================================
13. SCRIPT QUALITY CONTROL
============================================================

Implement configurable quality evaluation.

Evaluate:

- Natural spoken Hindi.
- Narrative coherence.
- Originality.
- Character consistency.
- Audience suitability.
- Repetition.
- Hook quality.
- Emotional engagement.
- Scene progression.
- Ending quality.
- Duration accuracy.
- Research accuracy where applicable.

Use a combination of:

- Deterministic validation.
- AI-based review.
- Human approval.
- Human-reviewed benchmark examples.

An AI reviewer score alone must not be treated as proof of quality.

Implement configurable quality thresholds.

Failed scripts should enter a revision workflow.

Repeated failures should require manual review rather than
infinite generation retries.

Show quality feedback in the UI.

============================================================
14. STORYBOARD AND SHOT GENERATION
============================================================

Distinguish a narrative scene from an individual visual shot.

A scene may contain multiple shots.

Example:

Scene: Krishna welcomes Sudama.

Shot 1:
Sudama approaches the palace.

Shot 2:
Krishna notices Sudama.

Shot 3:
Krishna runs toward his friend.

Shot 4:
Both friends embrace.

Each shot must support:

- Shot identifier.
- Parent scene.
- Shot order.
- Duration.
- Background.
- Character versions.
- Character positions.
- Character expressions.
- Camera angle.
- Visual action.
- Narration.
- Dialogue.
- Animation instructions.
- Image prompt.
- Negative prompt.
- Transition.

Do not display one static image for an unnecessarily long scene.

Generate shot counts according to the story, pacing and
video duration.

Provide a visual storyboard editor in Angular.

============================================================
15. CHARACTER STUDIO AND CONSISTENCY
============================================================

Implement a complete reusable character library.

Character fields should include:

- Name.
- Role.
- Description.
- Age description.
- Gender presentation where relevant.
- Appearance.
- Clothing.
- Hairstyle.
- Color palette.
- Personality.
- Voice profile.
- Reference images.
- Approved version.
- Expressions.
- Poses.
- Asset history.

Support:

- Character generation.
- Character image upload.
- Character editing.
- Character version creation.
- Front-facing reference.
- Side-facing reference.
- Three-quarter reference.
- Standing pose.
- Sitting pose.
- Expression assets.
- Transparent sprite assets where suitable.

Do not merely store character information in PostgreSQL.

The approved character version and reference images must
actually influence visual generation.

Character appearance should remain consistent across shots
and video projects when the same version is reused.

Changing a character version must identify dependent assets
that require review or regeneration.

============================================================
16. COMFYUI AND IMAGE GENERATION
============================================================

Review all current ComfyUI API workflows and provider integrations.

Known issue:

Character reference paths are passed into the media layer
but are not actually consumed by the ComfyUI conditioning workflow.

Implement genuine reference image conditioning.

Evaluate compatible local techniques such as:

- IP-Adapter.
- ControlNet.
- Reference-guided generation.
- Pose conditioning.
- Inpainting.
- Image-to-image generation.
- Upscaling.

Select techniques compatible with the installed checkpoint,
ComfyUI version and 6 GB VRAM hardware.

Do not install arbitrary custom nodes without documenting
compatibility and installation requirements.

Implement versioned workflows for:

1. Character reference generation.
2. Character expression generation.
3. Background generation.
4. Scene composition.
5. Reference-conditioned character generation.
6. Pose-conditioned generation.
7. Image repair and inpainting.
8. Upscaling.
9. Thumbnail generation.

Allow workflow selection by asset type and channel style.

Support image generation metadata:

- Workflow version.
- Workflow hash.
- Checkpoint.
- Seed.
- Sampler.
- Scheduler.
- CFG.
- Steps.
- Dimensions.
- Positive prompt.
- Negative prompt.
- Character reference versions.
- Actual conditioning status.
- Provider job identifier.

Do not set referenceConditioning to true unless the actual
workflow used the references successfully.

Allow:

- Generate candidates.
- Compare generated images.
- Select preferred image.
- Reject image.
- Regenerate image.
- Regenerate using the same seed.
- Generate using a different seed.
- Edit visual prompt.
- Repair a selected region.

Use channel-level visual style configuration.

Support:

- 2D cartoon animation.
- Children's illustration.
- Indian mythology-inspired illustration.
- Cinematic illustration.
- Other configurable original visual styles.

Do not attempt to reproduce another channel's proprietary
characters, artwork, thumbnails or story assets.

============================================================
17. IMAGE QUALITY CONTROL
============================================================

Implement image validation and review.

Check:

- File validity.
- Expected dimensions.
- Correct aspect ratio.
- Blank or corrupted images.
- Character presence where required.
- Scene relevance.
- Visible defects.
- Overlapping characters.
- Distorted faces.
- Incorrect character placement.
- Character consistency.

Use automated checks where practical.

Provide manual approval for artistic and visual quality.

Do not treat negative prompts as a complete solution
for distorted faces.

When multi-character generation is unreliable, support
generating separate character layers and compositing them
against an approved background.

============================================================
18. NEURAL HINDI VOICE ENGINE
============================================================

Retain eSpeak NG only as a lightweight preview option.

Do not use it as the default production-quality voice.

Complete the Piper integration.

Provide:

- Executable runtime.
- Hindi-compatible voice model configuration.
- Model mounting or installation instructions.
- Provider health checks.
- Sample voice playback.
- Actual generated audio validation.

Evaluate other free local Hindi neural TTS providers,
including AI4Bharat IndicF5, where hardware and licensing permit.

Prefer a dedicated TTS container if dependencies are incompatible
with the existing backend runtime.

Implement a common speech provider interface.

Support:

- Narrator voice.
- Character-specific voice.
- Male and female voices where models are available.
- Configurable speech rate.
- Pauses.
- Pronunciation processing.
- Supported emotional controls.
- Voice model selection.
- Audio preview.
- Audio regeneration.

Do not advertise unsupported emotional controls.

Create speech segments for individual dialogue lines.

Example:

Narrator:
"एक दिन सुदामा अपने मित्र कृष्ण से मिलने द्वारका पहुँचे।"

Character - Sudama:
"मित्र, क्या तुम मुझे पहचानते हो?"

Character - Krishna:
"सुदामा! मैं तुम्हें कैसे भूल सकता हूँ?"

Each line should use its assigned voice.

Validate voice model language compatibility.

Do not silently fall back to eSpeak for final production
if neural voice generation fails.

============================================================
19. AUDIO PROCESSING AND SUBTITLES
============================================================

Implement audio processing using FFmpeg and available local tools.

Support:

- Audio duration measurement.
- Loudness normalization.
- Silence detection.
- Configurable silence trimming.
- Background music mixing.
- Automatic music ducking during speech.
- Sound effect placement.
- Fade-in and fade-out.
- Audio clipping checks.
- Consistent sample rate.
- Audio format validation.

Calculate actual scene duration from generated voice tracks.

Do not simply assume the script duration is accurate.

When speech exceeds the planned duration:

- Adjust timing.
- Extend the scene where appropriate.
- Request script revision if the target duration cannot be met.

Do not accelerate audio excessively just to meet the duration.

Generate:

- Sentence-level subtitles.
- Word timing where supported.
- SRT.
- VTT where useful.

Ensure Hindi subtitle fonts are installed inside the rendering
container and tested for correct Devanagari rendering.

Use readable subtitles, appropriate line breaks and safe margins.

============================================================
20. ACTUAL ANIMATION ENGINE
============================================================

Improve Remotion from a static slideshow renderer into
a reusable 2D animation composition engine.

Use layered composition when practical:

- Background.
- Foreground elements.
- Characters.
- Character expressions.
- Props.
- Camera movement.
- Captions.
- Effects.

Implement:

- Character entry and exit.
- Position animation.
- Scale animation.
- Rotation where appropriate.
- Character pose changes.
- Expression changes.
- Camera pan.
- Camera zoom.
- Parallax effects.
- Scene transitions.
- Character movement paths.
- Multiple shots per scene.
- Background music.
- Dialogue synchronization.
- Visual effects.

Evaluate simple mouth-shape animation or lip synchronization
after the basic animation engine is stable.

Use deterministic animations suitable for available hardware.

Do not require resource-intensive text-to-video generation.

Allow optional AI video providers in the future without making
them mandatory.

============================================================
21. VIDEO EDITING TIMELINE
============================================================

Implement a project-specific editing timeline.

Suggested tracks:

- Background track.
- Character tracks.
- Foreground track.
- Voice narration track.
- Character dialogue tracks.
- Background music track.
- Sound effects track.
- Subtitle track.
- Transition and effect track.

Provide UI controls for:

- Scene reorder where narratively and technically valid.
- Shot reorder.
- Timeline preview.
- Scene duration adjustment.
- Music volume.
- Dialogue volume.
- Transition selection.
- Asset replacement.
- Individual scene regeneration.
- Individual audio regeneration.

Store timeline configuration in the database.

Timeline generation must consume approved media assets.

Support immutable or revisioned render input snapshots.

============================================================
22. RENDER STUDIO
============================================================

Support:

Portrait:
1080 x 1920

Landscape:
1920 x 1080

Preview:
Configurable lower-resolution output.

Keep output resolution configurable.

Implement:

- Per-scene preview.
- Full project preview.
- Draft render.
- Final render.
- Render progress.
- Estimated remaining time where measurable.
- Render cancellation.
- Render retry.
- Render logs.
- Output download.
- Render history.

Validate:

- Required media availability.
- Asset revision compatibility.
- Script approval.
- Video dimensions.
- Frame rate.
- Audio presence.
- Audio/video synchronization.
- Video duration.
- File readability.
- Subtitle readability.

Rendering must fail with understandable error messages
if prerequisites are missing.

Do not create an apparently successful video when required
assets are unavailable.

============================================================
23. RESEARCH AND CONTENT INTELLIGENCE
============================================================

Improve research beyond AI-generated assumptions.

Integrate the official YouTube Data API where configured.

Collect authorized and publicly available information such as:

- Competitor channel information.
- Recent videos.
- Video titles.
- Descriptions where available.
- Publishing dates.
- View counts.
- Engagement information where available.
- Content categories.
- Topic frequency.
- Recent publishing patterns.

Implement:

- Competitor management.
- Topic clustering.
- Keyword extraction.
- Duplicate topic detection.
- Topic opportunity estimation.
- Content freshness checking.
- Original content angle generation.

Distinguish clearly between:

- Verified YouTube data.
- User-provided research.
- AI-generated estimates.
- Unsupported hypotheses.

Never display invented statistics as actual data.

Provide source links and collection timestamps.

Respect API quotas and platform terms.

Implement caching and incremental refresh.

Provide a manual research mode if YouTube credentials
are not configured.

============================================================
24. CHANNEL CONFIGURATION
============================================================

Each channel must have independent settings for:

- Channel name.
- YouTube channel connection.
- Niche.
- Content categories.
- Target audience.
- Primary language.
- Content format.
- Target duration.
- Visual style.
- Character library.
- Narrator voice.
- AI task models.
- Publishing schedule.
- Upload visibility.
- Approval policy.
- Automation mode.
- Allowed music and asset library.
- Content restrictions.
- Quality thresholds.

Channel switching must update every relevant module.

Cancel or ignore stale API responses when switching channels.

Never display another channel's project data by mistake.

Keep authentication and owner/channel access checks in the backend.

============================================================
25. THUMBNAIL GENERATION
============================================================

Implement an independent thumbnail workflow.

Generate thumbnail concepts using:

- Approved story.
- Main characters.
- Video topic.
- Intended audience.
- Channel visual style.

Support:

- Multiple thumbnail candidates.
- Manual selection.
- Regeneration.
- Title overlay.
- Hindi text support.
- Readable typography.
- Safe margins.
- Thumbnail preview.

Prefer rendering text programmatically rather than depending
on an image-generation model to generate correct Hindi lettering.

Do not generate misleading thumbnails or reproduce competitor
thumbnails.

Handle channel and video-type eligibility for custom thumbnails.

============================================================
26. SEO STUDIO
============================================================

Implement a dedicated SEO module connected to approved projects.

Generate:

- Multiple title candidates.
- Recommended title.
- Description.
- Relevant tags.
- Relevant hashtags.
- Primary keywords.
- Secondary keywords.
- Thumbnail concept.
- Chapters for suitable long-form videos.
- Playlist recommendation.
- Audience-setting recommendation.

SEO generation must use actual project content and research.

Do not generate irrelevant keywords or misleading claims.

Display and allow editing of all generated metadata.

Support SEO version history.

Require user confirmation of sensitive publishing settings,
including made-for-kids classification and synthetic-content
disclosures where applicable.

============================================================
27. YOUTUBE PUBLISHING AND SCHEDULING
============================================================

Implement official YouTube API integration.

Support:

- Google OAuth.
- Multiple channel connections.
- Secure token storage.
- Token refresh.
- Channel identity verification.
- Resumable video uploads.
- Metadata upload.
- Thumbnail upload where supported.
- Visibility settings.
- Scheduled publishing.
- Upload progress.
- Upload retry.
- Upload cancellation where possible.
- Upload history.
- Duplicate upload prevention.

Ensure uploads are associated with the intended YouTube channel.

Do not assume that all connected API projects are authorized
for unrestricted public publishing.

Handle API restrictions, quota limits and authorization failures.

Do not use browser credential automation or unofficial
password-based login.

Default to private or explicitly approved publishing settings.

Store scheduling times in UTC and display them using the
configured timezone, defaulting to Asia/Kolkata.

If the local application is offline at a scheduled production
or upload time, reconcile missed schedules safely after restart.

Differentiate YouTube-hosted scheduled publication from jobs
that still require this laptop to be running.

============================================================
28. ANALYTICS AND LEARNING LOOP
============================================================

Implement YouTube analytics integration where authorized.

Collect available metrics such as:

- Views.
- Watch time.
- Average view duration.
- Engagement.
- Subscribers gained where available.
- Audience retention.
- Impressions and click-through rate where available.

Do not invent unavailable metrics.

Associate analytics with:

- Channel.
- Video project.
- Topic.
- Content format.
- Script strategy.
- Thumbnail version.
- Publishing time.

Provide:

- Channel-level performance.
- Video-level performance.
- Content category comparison.
- Historical trends.
- Best-performing topics.
- Underperforming content.
- Content recommendations.

Use historical metrics to assist future research and planning.

Do not automatically change channel strategy based on
insufficient performance data.

============================================================
29. APPROVAL SYSTEM
============================================================

Improve the existing approval system.

Support approval checkpoints:

1. Content idea approval.
2. Script approval.
3. Character approval.
4. Storyboard approval.
5. Image approval.
6. Voice approval.
7. Final video approval.
8. Thumbnail approval.
9. SEO approval.
10. Publishing approval.

Allow:

- Approve.
- Reject.
- Request changes.
- Add feedback.
- Regenerate.
- Review previous versions.

Approvals must reference the exact approved version.

Changing an approved input must invalidate dependent approvals
only where necessary.

Do not invalidate all unaffected assets when one scene changes.

Track asset-specific dependencies through input hashes.

Never approve a stale asset silently.

============================================================
30. UI/UX REDESIGN AND MODULE LABELS
============================================================

Review the entire Angular application.

The existing application feels like disconnected technical pages
rather than a unified content production studio.

Redesign the experience while preserving useful existing components.

Create clear, professional, modern creator-oriented navigation.

Suggested navigation structure:

WORKSPACE

- Dashboard
- Channels
- All Videos
- Content Calendar

CONTENT PLANNING

- Research & Insights
- Content Ideas

CREATIVE STUDIO

- Story & Script
- Character Library
- Storyboard

VIDEO PRODUCTION

- Media Studio
- Voice Studio
- Video Editor
- Render Studio

DISTRIBUTION

- SEO & Thumbnails
- Publishing
- Analytics

SYSTEM

- AI Providers
- Job Monitor
- Settings

Provide a consolidated Review Center if approvals across multiple
projects need attention.

Do not create separate top-level pages unnecessarily if the
feature works better as a tab within a video project.

Review and replace confusing labels.

Recommended label corrections:

"Studio"
    -> "Story & Script"

"Research"
    -> "Research & Insights"

"Characters"
    -> "Character Library"

"Media"
    -> "Media Studio"

"Production"
    -> "Video Production" or "Render Studio",
       depending on actual page functionality

"Approvals"
    -> "Review Center"

"Providers"
    -> "AI Providers"

"Calendar"
    -> "Content Calendar"

"Generate"
    -> A specific action such as "Generate Script",
       "Generate Image" or "Generate Voice"

"Create Project"
    -> "Create Video Project"

"Queue"
    -> "Generation Jobs" where appropriate

"Asset"
    -> "Image", "Voice", "Background" or "Media Asset",
       depending on context

Use consistent terms throughout the product.

Do not expose unnecessary technical jargon to users.

Examples of backend-to-UI status mapping:

DRAFT
    -> Draft

QUEUE_PENDING
    -> Queued

RUNNING
    -> Generating

READY
    -> Ready for Review, if review is required

APPROVED
    -> Approved

FAILED
    -> Action Required or Failed

RENDERING
    -> Rendering Video

STALE
    -> Update Required

Use specific status labels according to the actual operation.

Do not display raw database enums as primary interface labels.

============================================================
31. CENTRAL VIDEO PROJECT UI
============================================================

Create a unified video project workspace.

When a user opens a project, show:

- Channel name.
- Video title.
- Content format.
- Current production stage.
- Overall progress.
- Pending actions.
- Relevant errors.
- Target publishing date.

Provide connected project tabs:

1. Overview
2. Research
3. Script
4. Characters
5. Storyboard
6. Media
7. Timeline
8. Preview
9. SEO & Thumbnail
10. Publishing

Every tab must load data for the same video project.

Provide breadcrumb navigation:

Channels > Selected Channel > Selected Video Project > Current Tab

Include meaningful next-step actions:

- Continue to Script.
- Approve Script & Create Storyboard.
- Generate Missing Assets.
- Review Generated Media.
- Build Editing Timeline.
- Render Preview.
- Render Final Video.
- Prepare Publishing.
- Schedule Video.

Only enable these actions when prerequisites are satisfied.

Show exactly why an action is disabled.

For example:

"Approve the script before generating production images."

Avoid generic messages such as "Something went wrong."

============================================================
32. DASHBOARD UI
============================================================

Redesign the dashboard around actual creator activity.

Show useful information such as:

- Active channels.
- Videos in progress.
- Pending approvals.
- Scheduled videos.
- Published videos.
- Failed jobs.
- Upcoming production work.
- Upcoming publishing dates.
- Current resource usage.
- Provider health.

Include shortcuts:

- Create Video.
- Research New Topic.
- Open Content Calendar.
- Resume Production.
- Review Pending Content.

Provide a recent activity list based on actual application events.

Do not use fabricated statistics, decorative badges or
non-functional dashboard charts.

============================================================
33. SCENE EDITOR AND MEDIA UI
============================================================

Implement an interactive storyboard and scene editor.

Each scene should display:

- Scene title.
- Narration.
- Dialogues.
- Characters.
- Duration.
- Shots.
- Visual prompts.
- Generated images.
- Generated voices.
- Review status.

Allow:

- Edit scene.
- Edit narration.
- Edit dialogue.
- Assign characters.
- Change character pose.
- Edit visual prompt.
- Generate image.
- Generate voice.
- Preview audio.
- Preview image.
- Approve.
- Reject.
- Regenerate.
- Add feedback.

Provide side-by-side comparison for generated image candidates.

Clearly distinguish:

- Currently selected asset.
- Previously approved asset.
- Outdated asset.
- Failed generation.
- Candidate asset.

Provide focused scene previews.

============================================================
34. DESIGN SYSTEM AND FRONTEND QUALITY
============================================================

Create or consolidate reusable UI components.

Examples:

- Page header.
- Breadcrumb.
- Project status.
- Production progress.
- Stage stepper.
- Status display.
- Empty state.
- Error state.
- Loading skeleton.
- Form field.
- Confirmation dialog.
- Image preview.
- Audio player.
- Video player.
- Job progress.
- Asset selection.
- Approval panel.

Ensure:

- Consistent spacing.
- Consistent typography.
- Clear visual hierarchy.
- Consistent button labels.
- Consistent colors for status.
- Accessible contrast.
- Keyboard accessibility.
- Responsive layouts.
- Desktop-oriented production workspace.
- Useful smaller-screen behavior.

Use original visual design.

Avoid copying existing proprietary software interfaces.

Remove redundant headings, meaningless numbering,
placeholder labels and decorative filler.

Replace all placeholder pages with working functionality
or clearly identified unavailable features.

Every implemented button must perform a real operation.

Every form must provide validation and useful error feedback.

============================================================
35. ANGULAR ARCHITECTURE
============================================================

Refactor frontend architecture where needed.

Avoid hardcoded backend URLs across components.

Implement centralized API configuration.

Create reusable typed API services.

Suggested services:

- ChannelService
- VideoProjectService
- ResearchService
- ScriptService
- CharacterService
- StoryboardService
- MediaService
- VoiceService
- TimelineService
- RenderService
- ApprovalService
- PublishingService
- AnalyticsService
- JobService
- ProviderService

Reuse existing services where suitable.

Implement consistent:

- Authentication interceptor.
- CSRF handling.
- API error normalization.
- Current channel context.
- Current project context.
- Loading state.
- API cancellation.
- Reactive state management.
- Subscription cleanup.

Use appropriate route parameters for project and channel identifiers.

Support deep links and browser refresh without losing context.

Do not rely on transient component state as the only source
of production context.

============================================================
36. REAL-TIME PROGRESS AND JOB MONITOR
============================================================

Implement reliable progress reporting.

Use WebSocket, Server-Sent Events or efficient polling,
depending on the existing architecture and local requirements.

Display:

- Generation status.
- Stage progress.
- Queued jobs.
- Running jobs.
- Resource-waiting jobs.
- Failed jobs.
- Job attempts.
- Error details.
- Current inference provider.

Support:

- Retry.
- Cancel.
- Resume.
- Inspect logs.
- Reconcile stale job.

Ensure progress updates remain correct after browser refresh.

Do not report fake percentage progress.

Use indeterminate progress indicators when actual progress
cannot be measured.

============================================================
37. DATABASE AND VERSION MANAGEMENT
============================================================

Review the existing Prisma schema before adding models.

Ensure appropriate support for:

- Channels.
- Video projects.
- Project stages.
- Research runs.
- Research sources.
- Content ideas.
- Content calendar.
- Scripts.
- Script versions.
- Scenes.
- Shots.
- Characters.
- Character versions.
- Character assets.
- Media assets.
- Asset dependencies.
- Voice profiles.
- Timelines.
- Render jobs.
- Render outputs.
- Approvals.
- SEO metadata.
- Publishing jobs.
- Channel connections.
- Analytics snapshots.
- Generation jobs.
- Application settings.

Reuse current models whenever possible.

Do not create competing versions of the same entity.

Implement:

- Foreign keys.
- Appropriate uniqueness constraints.
- Query indexes.
- Transactions.
- Revision management.
- Created/updated timestamps.
- Owner/channel isolation.
- Safe migration strategy.

Do not reset or drop the existing database.

Do not change approved historical content without preserving
its version history.

============================================================
38. API DESIGN
============================================================

Review existing REST endpoints.

Ensure consistent API versioning and predictable resource paths.

Add missing endpoints for project-oriented workflows.

Suggested conceptual endpoints:

GET    /api/v1/channels/:channelId/projects
POST   /api/v1/channels/:channelId/projects

GET    /api/v1/projects/:projectId
PATCH  /api/v1/projects/:projectId

GET    /api/v1/projects/:projectId/stages
POST   /api/v1/projects/:projectId/start
POST   /api/v1/projects/:projectId/pause
POST   /api/v1/projects/:projectId/resume
POST   /api/v1/projects/:projectId/cancel
POST   /api/v1/projects/:projectId/stages/:stage/retry

GET    /api/v1/projects/:projectId/storyboard
GET    /api/v1/projects/:projectId/media
GET    /api/v1/projects/:projectId/timeline
GET    /api/v1/projects/:projectId/renders
GET    /api/v1/projects/:projectId/seo
GET    /api/v1/projects/:projectId/publishing

Adapt endpoint naming to existing conventions.

Do not duplicate functional existing endpoints unnecessarily.

Implement:

- DTO validation.
- Consistent response structure.
- Meaningful HTTP status codes.
- Ownership validation.
- Pagination.
- Filtering.
- Error responses.
- Request correlation identifiers.
- OpenAPI documentation.

Swagger is for development and API testing.

Normal users must be able to complete the production workflow
entirely through the Angular UI.

============================================================
39. STORAGE MANAGEMENT
============================================================

Use existing persistent storage and improve its organization.

Suggested logical structure:

storage/
  channels/
    {channelId}/
      characters/
      projects/
        {projectId}/
          research/
          scripts/
          storyboard/
          images/
          voices/
          music/
          effects/
          timelines/
          previews/
          renders/
          thumbnails/
          exports/

Do not break existing file references during migration.

Implement:

- Storage path validation.
- File type validation.
- Collision-safe naming.
- Asset checksums.
- Asset metadata.
- Disk usage monitoring.
- Temporary file cleanup.
- Configurable retention.
- Orphaned file detection.
- Project export.
- Backup support.

Prevent path traversal.

Never automatically delete approved or published media
without an explicit retention policy.

============================================================
40. DOCKER AND DEPLOYMENT
============================================================

Review and improve Docker Compose.

Maintain services such as:

- Frontend.
- Backend.
- PostgreSQL.
- Redis.
- Ollama.
- ComfyUI.
- Optional neural TTS service.

Only introduce additional services when justified.

Implement:

- Persistent named volumes.
- Read-only configuration mounts where appropriate.
- Health checks.
- Restart policies.
- Resource limits where supported.
- Correct GPU access.
- Explicit service configuration.
- Safe startup order.
- Graceful shutdown.
- Initialization instructions.
- Model installation instructions.

Pin tested image and dependency versions wherever practical.

Avoid depending on untested latest tags.

Provide Docker profiles for optional heavy AI services.

Ensure the application can start even if optional AI providers
are unavailable, while clearly reporting unavailable capabilities.

Do not expose unnecessary services publicly.

Keep local ports bound appropriately.

Never include actual passwords, OAuth secrets or access tokens
in source control.

Update .env.example with documented configuration variables.

============================================================
41. SECURITY AND PRIVACY
============================================================

Although this is a personal application, maintain secure defaults.

Review:

- Authentication.
- Authorization.
- CSRF protection.
- Cookie security.
- Owner and channel isolation.
- File access authorization.
- Input validation.
- API rate limits.
- Secrets management.
- OAuth security.
- URL validation for external research.
- Protection against unsafe file paths.
- Command execution arguments.
- Container access.

Treat research content and model output as untrusted data.

Do not allow prompts, scripts or AI-generated instructions
to execute shell commands or modify application configuration.

Do not expose YouTube tokens or secrets in logs or API responses.

Use licensed or original visual and audio assets.

Track asset source and license metadata where relevant.

============================================================
42. LOGGING AND OBSERVABILITY
============================================================

Implement structured logging.

Include appropriate:

- Project identifier.
- Channel identifier.
- Job identifier.
- Stage.
- Provider.
- Model.
- Duration.
- Error category.
- Retry attempt.
- Correlation identifier.

Add an application diagnostics view showing:

- Provider health.
- Queue health.
- Database health.
- Redis health.
- GPU status.
- Disk usage.
- Recent failures.

Never include secrets in diagnostics.

Provide actionable error descriptions.

============================================================
43. TESTING REQUIREMENTS
============================================================

Review existing tests and expand coverage.

UNIT TESTS

- AI model selection.
- Hindi script validation.
- Repetition detection.
- Scene consistency.
- Stage transitions.
- Dependency invalidation.
- Approval logic.
- Job idempotency.
- GPU reservation ownership.
- Retry rules.
- Asset path validation.

INTEGRATION TESTS

- Ollama provider integration.
- ComfyUI provider integration.
- Neural TTS provider integration.
- Redis queues.
- Database transactions.
- Project orchestration.
- Media generation.
- Rendering.
- Upload workflow using safe mocks.

RECOVERY TESTS

- Provider returns an error.
- Provider times out.
- Worker crashes.
- Backend restarts.
- Redis connection fails.
- Database job exists without queue job.
- Stale GPU reservation.
- Script changes during asset generation.
- Script changes during rendering.
- Duplicate publishing request.

FRONTEND TESTS

- Channel switching.
- Project navigation.
- Form validation.
- Stage progress.
- Disabled actions.
- Asset approval.
- Scene regeneration.
- API error handling.

END-TO-END TEST

Create a complete sample Hindi animated video project.

The test must demonstrate:

1. Create or select a channel.
2. Create video project.
3. Select a research idea.
4. Generate a story outline.
5. Generate Hindi script.
6. Review script quality.
7. Approve script.
8. Create storyboard.
9. Create or reuse approved characters.
10. Generate scene images.
11. Generate neural Hindi speech.
12. Approve assets.
13. Build timeline.
14. Render video.
15. Generate subtitles.
16. Generate thumbnail.
17. Generate SEO metadata.
18. Prepare publishing.

Use mocked publishing in automated tests.

Never perform a real public upload as part of an automated test.

Run actual build and test commands.

Do not claim successful test execution without running tests.

============================================================
44. DOCUMENTATION REQUIREMENTS
============================================================

Update documentation after implementation.

Create or maintain:

docs/
  architecture.md
  production-workflow.md
  database-design.md
  api-design.md
  ai-providers.md
  gpu-management.md
  comfyui-workflows.md
  voice-generation.md
  animation-engine.md
  deployment.md
  troubleshooting.md
  testing.md

README must explain:

- Project overview.
- Hardware requirements.
- Docker startup.
- Initial configuration.
- Model installation.
- ComfyUI configuration.
- Neural Hindi TTS setup.
- Channel configuration.
- First video creation walkthrough.
- Pipeline execution.
- Publishing setup.
- Common errors.
- Data backup and recovery.

Do not document unfinished functionality as implemented.

============================================================
45. IMPLEMENTATION ORDER
============================================================

Execute development in controlled phases.

PHASE A: FOUNDATION AND STABILITY

- Repository audit.
- GPU scheduler correction.
- Queue reliability.
- Provider health.
- Storage reliability.
- Build and test fixes.

PHASE B: CONNECTED ARCHITECTURE

- Central Video Project.
- Project stage tracking.
- Production orchestrator.
- Module integration.
- Channel and project context.
- Unified project UI.
- Navigation and label improvements.

PHASE C: CONTENT QUALITY

- Story outline generation.
- Multi-stage Hindi script generation.
- Language editing.
- Narrative validation.
- Character extraction.
- Storyboard and shot generation.

PHASE D: VISUAL QUALITY

- Character library.
- Actual reference conditioning.
- Workflow selection.
- Background generation.
- Image review and correction.

PHASE E: VOICE QUALITY

- Deploy neural TTS.
- Hindi pronunciation quality.
- Character-specific dialogues.
- Audio processing.
- Subtitle timing.

PHASE F: VIDEO PRODUCTION

- Layered animation.
- Remotion timeline.
- Camera movements.
- Scene composition.
- Render preview.
- Final quality checks.

PHASE G: DISTRIBUTION

- Research data integration where not already completed.
- Thumbnails.
- SEO.
- OAuth.
- YouTube publishing.
- Scheduling.

PHASE H: ANALYTICS AND FINALIZATION

- Performance analytics.
- Future content recommendations.
- Full regression testing.
- Documentation.
- UI consistency review.
- Performance optimization.

Before starting each phase:

- Inspect its current implementation.
- Identify actual gaps.
- Prepare a file-level implementation plan.
- Identify required migrations.
- Identify dependencies and hardware implications.

After completing each phase:

- Run relevant builds and tests.
- Fix discovered regressions.
- Verify frontend and backend integration.
- Update documentation.
- Report remaining limitations.

Proceed through the phases in order.

Do not stop after producing only a plan.

If implementation cannot fit into one agent session, maintain
a persistent development status document and continue from the
last verified completed milestone in the next session.

============================================================
46. DEFINITION OF DONE
============================================================

The project is complete only when a user can:

1. Open the application.
2. Select one of their channels.
3. Create a new video project or select a scheduled project.
4. Research a topic.
5. Select a content idea.
6. Generate a meaningful original Hindi story.
7. Review and edit the script.
8. Generate or reuse consistent characters.
9. Create a connected storyboard.
10. Generate appropriate images and backgrounds.
11. Generate natural neural Hindi speech.
12. Preview and approve media.
13. Automatically assemble an animated timeline.
14. Render and preview the video.
15. Generate and select a thumbnail.
16. Generate appropriate SEO metadata.
17. Review final production quality.
18. Schedule or approve a YouTube upload.
19. Monitor publishing.
20. View available analytics after publication.

The complete workflow must:

- Run without mandatory paid APIs.
- Respect available hardware.
- Recover from failures.
- Maintain channel isolation.
- Preserve existing user data.
- Avoid manually copying data between modules.
- Be accessible through the Angular interface.
- Use coherent and understandable UI terminology.
- Maintain version consistency.
- Avoid duplicate processing and duplicate uploads.

============================================================
47. FINAL IMPLEMENTATION RULES
============================================================

- Do not add mock functionality to make screens appear complete.
- Do not create buttons without actual backend integration.
- Do not silently ignore provider errors.
- Do not report fake AI quality scores or invented metrics.
- Do not build disconnected modules.
- Do not hardcode channel-specific stories, characters or prompts.
- Do not unnecessarily regenerate unchanged assets.
- Do not expose sensitive configuration.
- Do not delete existing production data.
- Do not replace working functionality without justification.
- Do not introduce mandatory paid dependencies.
- Do not declare a feature complete until its backend,
  frontend, database and workflow connections work together.

Prefer simple, maintainable architecture over unnecessary
abstraction.

Where a required AI capability cannot perform reliably on the
available hardware, document the limitation and implement
a practical fallback.

============================================================
48. REQUIRED DEVELOPMENT REPORT
============================================================

After each implementation phase, provide:

1. Summary of completed changes.
2. Files created.
3. Files modified.
4. Database migrations.
5. API changes.
6. UI changes.
7. Module connections implemented.
8. Docker changes.
9. AI configuration changes.
10. Tests added.
11. Actual test results.
12. Known limitations.
13. Runtime verification still required.
14. Next implementation phase.

Maintain a development checklist in the repository.

START NOW:

Inspect the existing repository, identify the current state,
prepare the implementation checklist and begin Phase A.

Continue sequentially through all phases until the acceptance
criteria and definition of done are satisfied.