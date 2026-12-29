import { SoundDirectionSchema } from './sound-cues';
import { ResearchStrategySchema } from '../research/content-intelligence';
import { z } from 'zod';
import { MusicMoodSchema } from '../render/adaptive-music';
import { VisualModeSchema,AtmosphereSchema,LayerLayoutsSchema,defaultLayouts,validateLayouts } from './layered-shot';
import { StudioVoiceSchema,EmotionSchema,PaceSchema } from './voice-direction';
import { VoiceModelSchema, assignSpeech } from './speech';
import { ManuscriptSchema,SceneAssetsSchema,manuscriptSpeech,screenplaySpeech,projectManuscript,wordCount,characterAssetIssue } from './manuscript';

const text = (max = 2000) => z.string().trim().min(1).max(max);
const list = (max = 30) => z.array(text()).max(max);
const id = z.string().regex(/^[A-Z][A-Z0-9_-]{1,23}$/);
export const STAGES = ['story', 'characters', 'environments', 'screenplay', 'shots'] as const;
export type Stage = typeof STAGES[number];
export const StageSchema = z.enum(STAGES);
export const BriefSchema = z.object({
  researchStrategy:ResearchStrategySchema.optional(),
  premise: text(5000), genre: text(100), durationSeconds: z.number().int().min(15).max(1800),
  storyMode:z.enum(['outline','full-manuscript']).optional(), visualMode:VisualModeSchema.optional(), voice:StudioVoiceSchema.optional(), style: text(500), language: text(35), aspectRatio: z.enum(['16:9','9:16']),
}).strict();
export const PlotSceneSchema = z.object({
  id, title: text(200), durationSeconds: z.number().int().min(5).max(180),
  event: text(), purpose: text(), emotion: text(150), manuscript:ManuscriptSchema.optional(), assets:SceneAssetsSchema.optional(),
}).strict();
export const StorySchema = z.object({
  title: text(200), logline: text(), treatment: text(18000),
  ending: text(4000), rules: list(), clues: z.array(z.object({ setup:text(), payoff:text() })).max(30),
  scenes: z.array(PlotSceneSchema).min(1).max(30),
}).strict();
export const CharacterSchema = z.object({
  id, name: text(150), role: text(), age: text(150), appearance: text(), clothing: text(),
  hairstyle: text(300), skinTone: text(200), personality: text(), voice: text(), voiceModel:VoiceModelSchema.optional(),
  expressions: list(10), poses: list(10),
}).strict();
export const CharactersSchema = z.array(CharacterSchema).max(20);
export const EnvironmentSchema = z.object({
  id, name: text(150), description: text(), lighting: text(), palette: text(250),
  timeOfDay: text(120), props: list(20), continuity: text(),
}).strict();
export const EnvironmentsSchema = z.array(EnvironmentSchema).min(1).max(20);
export const DialogueSchema = z.object({ characterId: id, text: text(3000) }).strict();
export const ScreenplaySceneSchema = z.object({
  sceneId: id, environmentIds: z.array(id).min(1).max(10), characterIds: z.array(id).max(20),
  narration: z.string().trim().max(8000), dialogues: z.array(DialogueSchema).max(40),
  action: text(), continuity: text(), orderedSpeech:z.array(z.object({speaker:z.string().min(1).max(24),text:text(3000)}).strict()).min(1).max(40).optional(),
}).strict();
export const ScreenplaySchema = z.array(ScreenplaySceneSchema).max(30);
export const ShotSchema = z.object({
  id, durationSeconds: z.number().int().min(1).max(30), environmentId: id, characterIds: z.array(id).max(20),
  action: text(), emotion: text(150), musicMood:MusicMoodSchema.optional(), framing: z.enum(['wide','medium','close-up','detail','over-the-shoulder']),
  characterView: z.enum(['auto','reference','front','three-quarter','profile','back','fear','anger','pose']).optional(),
  camera: z.enum(['static','slow-push','slow-pull','pan-left','pan-right']),
  imagePrompt: text(3000), motionPrompt: text(1500), narration: z.string().trim().max(3000),
  soundCues: z.array(z.object({ description:text(300), offsetSeconds:z.number().int().min(0), effect:SoundDirectionSchema.optional() })).max(12),
  continuity: text(), engine: z.enum(['still-motion','ltx','layered-2d']), layers:LayerLayoutsSchema.optional(), atmosphere:AtmosphereSchema.optional(), voiceEmotion:EmotionSchema.optional(),voicePace:PaceSchema.optional(),
}).strict();
export const ShotGroupSchema = z.object({sceneId:id, shots:z.array(ShotSchema).min(1).max(40)}).strict();
export const ShotsSchema = z.array(ShotGroupSchema).max(30);
export const ContentSchema = z.object({
  story: StorySchema.optional(), characters: CharactersSchema.optional(), environments: EnvironmentsSchema.optional(),
  screenplay: ScreenplaySchema.optional(), shots: ShotsSchema.optional(),
}).strict();
export type Content = z.infer<typeof ContentSchema>;
export type Brief = z.infer<typeof BriefSchema>;
export const StageSchemas = {story:StorySchema, characters:CharactersSchema, environments:EnvironmentsSchema, screenplay:ScreenplaySchema, shots:ShotsSchema};
export const ReferenceGenerationSchema=z.object({checkpoint:text(300),workflow:text(300).optional(),poseGuided:z.boolean().optional(),seed:z.number().int().nonnegative().optional()});
export const ReferenceSchema = z.record(z.string(), z.object({
  path: text(700), mimeType: z.enum(['image/png','image/jpeg']), approved: z.boolean(), sha256: z.string().regex(/^[a-f0-9]{64}$/), libraryVersionId: z.string().uuid().optional(),generation:ReferenceGenerationSchema.optional(),cutoutIssue:text(400).optional(),
}));
export type References = z.infer<typeof ReferenceSchema>;
export function unique(values: string[], label: string) {
  if(new Set(values).size !== values.length) throw new Error('Duplicate ' + label);
}
export function validateStage(stage: Stage, content: Content, brief: Brief, complete = false): void {
  const story=content.story;
  if (stage==='story') {
    if(!story)throw new Error('Develop the story first');
    unique(story.scenes.map(x=>x.id),'plot scene IDs');
    if(complete&&brief.storyMode==='full-manuscript')for(const scene of story.scenes){
      if(!scene.manuscript?.length||!scene.assets)throw new Error('Write the full manuscript and asset notes for '+scene.id);
      const count=wordCount(scene.manuscript.map(p=>p.text).join(' '));
      if(count<Math.ceil(scene.durationSeconds*1.05)||count>Math.ceil(scene.durationSeconds*2.6))throw new Error(scene.id+' manuscript does not fit runtime: '+count+' spoken words for '+scene.durationSeconds+'s. Aim for 1.2–2.2 words/sec.');
    }
    if (story.scenes.reduce((n,s)=>n+s.durationSeconds,0)!==brief.durationSeconds) throw new Error('Plot scene durations must add up to the target duration');
  }
  if(stage==='characters'){
    unique((content.characters??[]).map(x=>x.id),'character IDs');
    for(const c of content.characters??[]){const issue=characterAssetIssue(c.name,story);if(issue)throw new Error(issue);}
    if(complete&&story?.scenes.some(s=>s.manuscript))for(const scene of story.scenes)if(scene.manuscript)manuscriptSpeech(scene.manuscript,content.characters??[]);
    if(brief.voice?.provider==='indic-parler'&&(content.characters??[]).some(c=>!c.voiceModel?.startsWith('parler-')))throw new Error('Select an Indic Parler voice for every character.');
    if(brief.voice?.provider==='piper'&&(content.characters??[]).some(c=>c.voiceModel?.startsWith('parler-')))throw new Error('Select a Piper voice for every character.');
  }
  if(stage==='environments') unique((content.environments??[]).map(x=>x.id),'location IDs');
  const cast=new Set((content.characters??[]).map(x=>x.id)), locations=new Set((content.environments??[]).map(x=>x.id));
  const plot=new Map(story?.scenes.map(x=>[x.id,x])??[]);
  if(stage==='screenplay'){
    const scenes=content.screenplay??[];
    unique(scenes.map(x=>x.sceneId),'screenplay scene IDs');
    if(complete && scenes.length!==plot.size)throw new Error('Write the screenplay for every plot scene');
    for(const scene of scenes){
      if(!plot.has(scene.sceneId))throw new Error('Unknown plot scene '+scene.sceneId);
      unique(scene.characterIds,'screenplay character IDs'); unique(scene.environmentIds,'screenplay location IDs');
      if(scene.characterIds.some(x=>!cast.has(x))||scene.environmentIds.some(x=>!locations.has(x)))throw new Error('Use only characters and locations from the approved bibles');
      if(scene.dialogues.some(d=>!scene.characterIds.includes(d.characterId)))throw new Error('Dialogue speaker must appear in the screenplay scene');
      if(!scene.narration && !scene.dialogues.length)throw new Error('Screenplay scene needs narration or dialogue');
      const parts=screenplaySpeech(scene);
      if(parts.some(p=>p.speaker!=='narrator'&&!scene.characterIds.includes(p.speaker)))throw new Error('Every spoken character must appear in the screenplay scene');
      if(scene.orderedSpeech){
        const projected=projectManuscript(scene.orderedSpeech);
        if(projected.narration!==scene.narration||JSON.stringify(projected.dialogues)!==JSON.stringify(scene.dialogues))throw new Error('Ordered speech must match its narration and dialogue projection');
      }
      const manuscript=plot.get(scene.sceneId)?.manuscript;
      if(manuscript&&JSON.stringify(parts)!==JSON.stringify(manuscriptSpeech(manuscript,content.characters??[])))throw new Error('Screenplay must preserve the complete approved manuscript and speaker order for '+scene.sceneId);
      const spoken=parts.map(p=>p.text).join(' ');
      if (/^hi(?:-|$)|^hindi$/i.test(brief.language)) {
        const letters=spoken.match(/\p{L}/gu)??[];const hindi=letters.filter(x=>/\p{Script=Devanagari}/u.test(x));
        if(!letters.length||hindi.length/letters.length<.75)throw new Error('Hindi screenplay must be primarily in Devanagari');
      }
    }
  }
  if(stage==='shots'){
    const groups=content.shots??[];
    unique(groups.map(x=>x.sceneId),'shot group scene IDs');
    const all=groups.flatMap(x=>x.shots);
    unique(all.map(x=>x.id),'shot IDs');
    if(all.length>300)throw new Error('Limit one episode to 300 shots');
    if(complete && groups.length!==plot.size)throw new Error('Plan shots for every plot scene');
    for(const group of groups){
      const p=plot.get(group.sceneId), screenplay=content.screenplay?.find(x=>x.sceneId===group.sceneId);
      if(!p||!screenplay)throw new Error('Shot group requires a screenplay scene');
      if(group.shots.reduce((n,x)=>n+x.durationSeconds,0)!==p.durationSeconds)throw new Error('Shot durations must total '+p.durationSeconds+' seconds for '+p.id);
      for(const shot of group.shots){
        unique(shot.characterIds,'shot character IDs');
        if(!screenplay.environmentIds.includes(shot.environmentId)||shot.characterIds.some(x=>!screenplay.characterIds.includes(x)))throw new Error('Shot references a character or location not in its screenplay scene');
        if(shot.engine==='layered-2d') { if(brief.visualMode!=='layered-2d')throw new Error('Choose the layered 2D episode mode first');validateLayouts(shot.characterIds,shot.layers??defaultLayouts(shot.characterIds,shot.framing)); }
        if(brief.visualMode==='layered-2d'&&shot.engine!=='layered-2d')throw new Error('2D episodes use layered 2D shots; select that engine for every shot');
        if(shot.engine==='ltx' && shot.durationSeconds>5)throw new Error('Local LTX shots must be at most 5 seconds');
        if(shot.soundCues.some(x=>x.offsetSeconds>=shot.durationSeconds))throw new Error('Sound cue falls outside its shot');
      }
      // Do not silently drop, duplicate or rewrite approved spoken text. Whitespace is insignificant.
      const normalize=(s:string)=>s.normalize('NFC').replace(/\s+/gu,' ').trim();
      const expected=screenplaySpeech(screenplay).map(p=>p.text).join(' ');
      if(normalize(group.shots.map(x=>x.narration).join(' '))!==normalize(expected))
        throw new Error('Shots must preserve the approved narration and dialogue in order for '+p.id);
      const speech=assignSpeech(screenplaySpeech(screenplay),group.shots.map(s=>s.narration));
      group.shots.forEach((shot,i)=>{if(shot.engine==='layered-2d'&&shot.layers?.some(l=>l.lipSync==='amplitude'&&!speech[i].some(s=>s.speaker===l.characterId)))throw new Error('Mouth animation on '+shot.id+' requires dialogue spoken by that character in this shot.');});

    }
  }
}
export function pruneAfter(stage: Stage, content: Content, approvals: string[]): {content:Content;approvedStages:string[]} {
  const index=STAGES.indexOf(stage);
  const updated={...content};
  for(const next of STAGES.slice(index+1))delete updated[next];
  return {content:updated,approvedStages:approvals.filter(x=>STAGES.indexOf(x as Stage)<index)};
}


/** Assign contiguous approved text to shots; the model never rewrites recording text.
 * Prefer sentence boundaries near the timing-proportional split. The final words
 * are allocated to the last shot; a short screenplay may have silent shots.
 */
export function partitionSpokenText(text:string,durations:number[]):string[]{
  const words=text.trim().split(/\s+/u).filter(Boolean);
  const total=durations.reduce((a,b)=>a+b,0);let cursor=0,elapsed=0;
  return durations.map((duration,index)=>{
    elapsed+=duration;
    if(index===durations.length-1){const s=words.slice(cursor).join(' ');cursor=words.length;return s}
    let end=Math.max(cursor,Math.min(words.length,Math.round(words.length*elapsed/total)));
    for(let delta=0;delta<=2;delta++){
      const candidate=end-delta;
      if(candidate>cursor&&/[।!?।.]$/u.test(words[candidate-1]??'')){end=candidate;break}
    }
    const s=words.slice(cursor,end).join(' ');cursor=end;return s;
  });
}
