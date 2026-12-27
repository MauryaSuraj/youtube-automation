import { z } from 'zod';

/** This contract is shared by storyboard, handoff, and renderer. */
export const MusicMoodSchema=z.enum(['auto','silence','calm','mystery','suspense','fear','chase','sadness','hope']);
export const ScoreMoodSchema=MusicMoodSchema.exclude(['auto','silence']);
export type MusicMood=z.infer<typeof MusicMoodSchema>;
export type ScoreMood=z.infer<typeof ScoreMoodSchema>;
export type ResolvedMood=Exclude<MusicMood,'auto'>;
export const SCORE_MOODS=ScoreMoodSchema.options;
export const SCORE_VERSION='ambient-v1' as const;

type Situation={musicMood?:MusicMood;emotion?:string;action?:string;sceneTitle?:string;narration?:string;visualDescription?:string};
const patterns:Array<[ResolvedMood,RegExp]>=[
  ['chase',/\b(chase|pursuit|escape|flee|running|frantic)\b|भाग रहा|भागने|भागती|पीछा|दौड़|बचकर/u],
  ['fear',/\b(fear|afraid|terrified|terror|dread|horrified|supernatural|jump scare|panic|horror)\b|डर|खौफ|ख़ौफ़|भय|भूत|चीख|आतंक|सिहर/u],
  ['sadness',/\b(sad|sadness|grief|loss|mourning|heartbreak|sorrow|tragic|emotional)\b|दुःख|दुख|उदास|शोक|आँसू|आंसू|रो पड़ा/u],
  ['suspense',/\b(suspense|tension|tense|anxious|anxiety|unease|danger|threat|approaching|ominous)\b|तनाव|बेचैन|खतरा|ख़तरा|सन्नाटा|घबराहट|आहट/u],
  ['hope',/\b(hope|hopeful|relief|resolve|resolution|joy|happy|triumph)\b|उम्मीद|आशा|राहत|खुशी|सुकून/u],
  ['mystery',/\b(mystery|mysterious|curiosity|curious|strange|uncertain|clue|discovery|eerie|unusual)\b|रहस्य|अजीब|अनजान|रहस्यमय|सुराग|जिज्ञासा/u],
  ['calm',/\b(calm|peaceful|neutral|quiet|relaxed|ordinary|normal)\b|शांत|सामान्य|सहज/u],
];
function match(text:string|undefined){return patterns.find(([,re])=>re.test((text??'').toLowerCase()))?.[0];}
/** Explicit creator direction wins. Approved shot emotion is stronger than
 * descriptive prose. A small bilingual heuristic keeps older scripts usable
 * without a second model call. Ambiguous scenes use a restrained bed. */
export function resolveMusicMood(s:Situation):ResolvedMood{
  if(s.musicMood&&s.musicMood!=='auto')return s.musicMood;
  const emotional=match(s.emotion);
  if(emotional&&emotional!=='calm')return emotional;
  return match([s.action,s.sceneTitle,s.visualDescription,s.narration].filter(Boolean).join(' '))??emotional??'calm';
}
export interface MusicBlock {mood:ResolvedMood;durationSeconds:number;startSeconds:number}
/** Consecutive shots with the same mood share one continuous bed, not a restart at every cut. */
export function musicBlocks(timeline:Array<{durationSeconds:number;musicMood?:ResolvedMood}>):MusicBlock[]{
  const blocks:MusicBlock[]=[];let cursor=0;
  for(const shot of timeline){
    if(!Number.isInteger(shot.durationSeconds)||shot.durationSeconds<1)throw new Error('Invalid music timeline duration');
    const mood=shot.musicMood??'calm',prior=blocks.at(-1);
    if(prior?.mood===mood)prior.durationSeconds+=shot.durationSeconds;
    else blocks.push({mood,durationSeconds:shot.durationSeconds,startSeconds:cursor});
    cursor+=shot.durationSeconds;
  }
  return blocks;
}

/** Original local ambient synth, no samples, borrowed melodies or network
 * dependencies. A quiet, loopable bed; licensed library tracks can replace
 * any mood. These are intentionally minimal textures, not an orchestral model. */
export function ambientBed(mood:ScoreMood):Buffer{
  const rate=24000,seconds=12,samples=rate*seconds;
  const profiles:Record<ScoreMood,{notes:number[];pulse:number;brightness:number;motion:number}>={
    calm:{notes:[110,165,220],pulse:0,brightness:.40,motion:.13},
    mystery:{notes:[82.5,123.75,196],pulse:.5,brightness:.35,motion:.25},
    suspense:{notes:[73.5,110,155.5],pulse:1,brightness:.48,motion:.40},
    fear:{notes:[55,58.25,116.5],pulse:.5,brightness:.55,motion:.55},
    chase:{notes:[65.5,98,131],pulse:2,brightness:.60,motion:.35},
    sadness:{notes:[82.5,98,123.75],pulse:0,brightness:.25,motion:.20},
    hope:{notes:[98,123.5,147],pulse:.5,brightness:.50,motion:.25},
  };
  const p=profiles[mood],b=Buffer.alloc(44+samples*2);
  b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(rate,24);b.writeUInt32LE(rate*2,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples*2,40);
  const sin=Math.sin,tau=2*Math.PI;
  // Quantize oscillators to whole cycles over the loop, including slow envelopes.
  const frequencies=p.notes.map(f=>Math.round(f*seconds)/seconds);
  for(let i=0;i<samples;i++){
    const t=i/rate,phase=t/seconds,breath=.78+p.motion*.22*sin(tau*phase*2);
    let v=0;
    for(const [index,f] of frequencies.entries()){
      const drift=.13*sin(tau*phase*(index+1)+index);
      const envelope=.75+.25*sin(tau*phase*(index+1)+index*1.2);
      v+=(sin(tau*f*t+drift)+p.brightness*.18*sin(tau*f*2*t+drift))*envelope*(index===0?.30:.14);
    }
    if(p.pulse){
      const beat=(t*p.pulse)%1;
      // Raised envelope avoids a click on each pulse; deliberately no loud stingers.
      const env=Math.pow(Math.sin(Math.PI*beat),2)*Math.exp(-beat*5)*4;
      v+=.13*env*sin(tau*frequencies[0]*t);
    }
    b.writeInt16LE(Math.round(Math.max(-.9,Math.min(.9,v*breath))*32767),44+i*2);
  }
  return b;
}
