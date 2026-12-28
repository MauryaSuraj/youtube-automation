# Story-to-video import

The import workspace lives inside **Channel → Video Projects → New narrated project → Import story or start guided episode → Import a written story**. No paid AI API is required. The channel's language, aspect ratio and voice studio preferences are retained.

1. Upload a finished manuscript (TXT, Markdown, Word DOCX, selectable-text PDF, PNG/JPG of printed text), or JSON documents containing the episode story and/or structured production stages.
2. Check the extracted manuscript. Remove chat discussion, headings, production instructions and alternate versions that should not be spoken. OCR is not infallible; correct its transcription, particularly Hindi. Use the speaker-label option only for scripts with explicit `Name: dialogue` or `[Name] dialogue` lines. Unlabelled prose is treated as narration. Whitespace is normalized; spoken words and their order are preserved, including in later screenplay and shot production.
3. Choose 2D cutout or cinematic, genre and visual style, and either **Automatic creative preparation** (validated creative stages proceed without manual approval) or **Review each creative stage**.
4. Start preparation. The run is stored in PostgreSQL, progresses in the background, and saves each analyzed passage, asset profile, screenplay scene, storyboard group and reference. It survives page navigation. Pause stops after the current work unit; resume skips already saved work. A missing worker heartbeat requires explicit recovery after checking ComfyUI / Ollama and GPU reservation.
5. Review the generated references, including base cutouts before variants. Resume when needed. The prepared episode is handed to the existing hybrid production workflow automatically. Review generated images and voice audio. After all base media is approved, a separate workflow stage automatically queues missing eligible animation clips once; review those clips, manually retry failed or unsupported clips, and review the preview before the final render. The existing visual/listening quality gates deliberately remain. No direct YouTube publishing follows from an import.

## What files mean

- Manuscript files are joined in selection order; use only actual spoken prose/dialogue, not a whole conversational export with arbitrary instructions. The preview lets the operator inspect and correct the source before processing.
- A JSON story object must match the existing `StorySchema`, with `manuscript` and `assets` for every scene. A JSON package is a `ContentSchema` object, e.g. `{"story": {...}, "characters": [...], "environments": [...], "screenplay": [...], "shots": [...]}`. Stage data can be supplied as separate JSON files with unique top-level keys. Supplied valid content is reused, and missing assets or scenes are prepared. Source scene durations are preserved. The ordinary guided editor still permits manual correction.
- A manuscript can be uploaded with supplemental character/environment JSON bibles, not a second structured story or shot/screenplay data. Free-form character notes, screenplay documents and unrelated attachments are **not** automatically distinguished from spoken prose; use structured JSON for those components.
- PNG/JPG uploads here are OCR text sources. Upload character/background artwork through the existing individual reference controls, not the story document extractor.
- Original dialogue is not drafted by the model. The script model extracts visual scene notes and generates missing profiles/staging/storyboards from bounded inputs. Rules and clue/payoff records remain empty for plain manuscript import unless supplied explicitly; they are not invented. Automatic creative approval checks schema/continuity/lexical rules, not semantic perfection. Choose guided mode when canon or imagery requires stricter review.
- Limits: 1–5 files, 10 MiB each, 20 MiB combined; PDF up to 30 pages (at most 8 scanned pages per file); images up to 25 megapixels; extracted manuscript 120,000 characters, approximately 16–3060 words and 15–1800 seconds, 30 scenes and 300 shots. Divide long manuscripts or hard-to-read scans. JSON request body capped at 2 MiB. TXT/MD/JSON must be UTF-8. DOCX/PDF/PNG/JPEG extraction is local, with no uploaded file sent to a third party. Temporary files are removed after extraction; the accepted manuscript and its progress are stored in the owning project.
- Text-document runtime is estimated at ~1.7 words/second. Actual audio duration may differ; the existing renderer and audio review still matter.
- Local model/provider errors halt preparation and retain the previous accepted checkpoint. A stronger scripting model or supplied structured data may still be necessary for complex stories. A paused import draft can be manually edited; approved-stage changes intentionally invalidate downstream work. A completed or active import is protected from channel cleanup.

## Deployment
Rebuild the backend (adds Poppler and Tesseract English/Hindi OCR packages) and frontend:

```powershell
git switch feature/2d-animation-voice-studio
git pull --ff-only origin feature/2d-animation-voice-studio
docker compose up -d --build backend frontend
```

The backend entrypoint deploys the new migration automatically. Existing projects, models and Docker volumes are preserved. Do not run `docker compose down -v`.

Start with a one-page, 45–90 second story to test the local quality and runtime before a longer manuscript.
