# Evidence-linked research and production

Research & Ideas is channel-scoped and has two distinct outputs: original creative concepts and observed video evidence. A public view count is an observation, not a forecast. YouTube does not expose competitors' private CTR or audience retention through these public requests.

## Test the flow

1. Configure `YOUTUBE_API_KEY` in the existing Docker environment; restart the backend after changing it.
2. Open your channel → Research & Ideas. Enable YouTube evidence and optionally enter a focused search (for example, Hindi railway horror stories). With no override, the search uses the channel niche/sub-niche.
3. The service retrieves recent videos (30-day default window) and public metadata; tracked competitors and recent own-channel observations are also considered when available. Review the specific links and counts in each idea's strategy panel.
4. The combined score is 80% editorial and 20% heuristic evidence fit when verified observations exist. Evidence fit considers specific bilingual themes/title-keyword matches, number of matches, and relative lifetime average views/day in the fetched duration cohort when comparable. If no observations exist the score is editorial only. If observations exist but do not match an idea, its evidence fit is zero. These numbers are ranking aids, not predicted views.
5. Create a new video project from a selected idea. The project freezes its research strategy; starting Guided Episode Studio copies it into the AI brief. The writer, editor and storyboard planner use it as direction while the approved story retains precedence.
6. Approve each creative stage normally. The final script carries the strategy to SEO generation. Thumbnail extraction prefers an early approved shot matching the thumbnail direction; if none matches, it uses the first frame. This is a selected video frame, not a generated graphic.
7. Review the final packaging before publication. Existing projects without a snapshot are not silently modified; start a new project from a new research run for this test. Imported and manually supplied stories remain authoritative.

## Module handoff audit

| Handoff | Finding and handling |
| --- | --- |
| YouTube evidence → ideas | Fixed: targeted search, persisted source matches and bounded factual observations, explicit distinction between estimates and observations. |
| Idea → project → episode → script | Fixed: durable strategy snapshot, authoritative ownership, review against the selected concept, no changing the source idea or attaching an unrelated visual storyboard once the guided plan exists. |
| Approved script → SEO and thumbnail | Fixed: uses the approved script's snapshot; extracted original frame is matched to the approved visual description, with documented fallback. |
| Published video → future research | Existing measured snapshots now participate in research matches. Own-channel metrics need to be synced first; competitor CTR/retention is not fabricated. |
| Voice → shot timing | Remaining: renderer probes actual audio, extends a scene if necessary, and cinematic clips may hold the last frame. Planned scene durations aren't automatically rewritten/split before approval; long Hindi dialogue can affect pacing. Add a pre-render timing review and non-destructive shot split proposals. |
| Narration → captions | Remaining: captions use proportional word-count timing, not speech/word timestamps. Use optional local forced alignment/ASR and verify Devanagari on actual audio. |
| Sound design → render | Existing adaptive scene music and supported original effects render, but free-form sound descriptions do not automatically generate arbitrary effects. Add reviewable cue assets and explicit unsupported-cue diagnostics. |
| Thumbnail direction → thumbnail design | Frame selection is now connected. Dedicated original thumbnail composition, text placement, and variants with human approval remain future work. |
| Automation → approvals | Guided automation stops for human approval intentionally; it is not fully unattended. Build explicit opt-in review policies and quality gates rather than silently bypassing approvals. |
| Model output → creative quality | Schema and editorial checks exist, but grounded research cannot guarantee fluent Hindi or coherent drafts from a small local model. Real model and laptop testing remain necessary. |

Offline tests verify retrieval requests with mocked YouTube responses, matching/ranking, ownership and snapshot handoff, and thumbnail logic. They do not establish actual audience demand, live API access, or cinematic/audio quality on a particular GPU.
