import { z } from 'zod';
import { captionCues } from './editing';
export const WordTimesSchema=z.array(z.object({word:z.string().trim().min(1).max(120),start:z.number().finite().nonnegative(),end:z.number().finite().positive()})).max(1200);
const tokenize=(s:string)=>s.trim().split(/\s+/u).filter(Boolean);
const normalize=(s:string)=>s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'');
const obj=(v:unknown)=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
/** Keep the approved caption words, never substitute ASR guesses. Require an
 * exact normalized sequence; ambiguous/incorrect recognition stays a fallback. */
export function measuredCaptions(text:string,duration:number,metadata:unknown){
  const words=tokenize(text),m=obj(metadata),technical=obj(obj(m.quality).technical);
  const parsed=WordTimesSchema.safeParse(technical.wordTimes);
  if(words.length&&parsed.success&&parsed.data.length===words.length&&parsed.data.every((w,i)=>normalize(w.word)===normalize(words[i])&&w.end>w.start&&w.end<=duration+.05&&(i===0||w.start>=parsed.data[i-1].end-.02))){
    const cues:Array<{text:string;start:number;end:number}>=[];let cursor=0,previous=0;
    while(cursor<words.length){
      let next=cursor+1;
      while(next<words.length&&next-cursor<6&&!/[।!?…]$|\.$/u.test(words[next-1])&&parsed.data[next].start-parsed.data[next-1].end<.6)next++;
      const start=Math.max(previous,parsed.data[cursor].start),end=Math.min(duration,parsed.data[next-1].end);
      cues.push({text:words.slice(cursor,next).join(' '),start,end});previous=end;cursor=next;
    }
    if(cues.every(c=>c.end>c.start))return {method:'asr-aligned' as const,cues};
  }
  const segments=z.array(z.object({text:z.string(),durationSeconds:z.number().finite().positive()})).min(1).max(50).safeParse(m.speakers);
  if(segments.success&&segments.data.map(s=>tokenize(s.text).join(' ')).join(' ')===words.join(' ')){
    const total=segments.data.reduce((a,s)=>a+s.durationSeconds,0);
    if(Math.abs(total-duration)<.15){
      let offset=0;const cues=segments.data.flatMap(s=>{
        const start=offset;offset+=s.durationSeconds;
        return captionCues(s.text,s.durationSeconds).map(c=>({...c,start:start+c.start,end:Math.min(duration,start+c.end)})).filter(c=>c.end>c.start);
      });
      return {method:'measured-speaker-segments' as const,cues};
    }
  }
  return {method:'estimated' as const,cues:captionCues(text,duration)};
}
