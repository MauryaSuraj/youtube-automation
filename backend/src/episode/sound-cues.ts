import { z } from 'zod';
export const SOUND_EFFECTS=['phone-vibration','clock-tick','footstep','electrical-hum','wind','door-creak','door-knock','rain','thunder','heartbeat','none'] as const;
export const CueEffectSchema=z.enum(SOUND_EFFECTS);
export const SoundDirectionSchema=z.enum([...SOUND_EFFECTS,'auto']);
const Cue=z.object({description:z.string(),offsetSeconds:z.number().int().min(0),effect:SoundDirectionSchema.optional()});
export type CueEffect=z.infer<typeof CueEffectSchema>;
const vocabulary:Array<[CueEffect,RegExp]>=[
  ['phone-vibration',/phone (?:vibrat|buzz)|फोन.*(?:कंपन|वाइब्रेट)/iu],['clock-tick',/clock tick|टिक.?टिक/iu],
  ['footstep',/footstep|footfalls|कदमों की आहट/iu],['electrical-hum',/electric(?:al)? hum|बिजली की भनभनाहट/iu],
  ['door-creak',/door creak|creaking door|दरवाज[़ेा]+.*चरमर/iu],['door-knock',/door knock|knock(?:ing)? (?:at|on) (?:the )?door|दस्तक/iu],
  ['rain',/rainfall|heavy rain|rain drops|बारिश|बरसात/iu],['thunder',/thunder|बादल.*गरज/iu],['heartbeat',/heartbeat|heart beat|दिल की धड़कन/iu],['wind',/wind|हवा/iu]];
export function resolveSoundCues(value:unknown,duration:number){
  const result=z.array(Cue).max(12).safeParse(value);
  if(!result.success)return {cues:[],warnings:value==null?[]:['Invalid sound cue data; review the storyboard.']};
  const warnings:string[]=[],cues:Array<{description:string;offsetSeconds:number;effect:CueEffect}>=[];
  for(const c of result.data){
    if(c.effect==='none')continue;
    if(c.offsetSeconds>=duration){warnings.push('Cue outside shot: '+c.description);continue;}
    const matches=vocabulary.filter(([,re])=>re.test(c.description));
    const effect=c.effect&&c.effect!=='auto'?c.effect:matches.length===1?matches[0][0]:undefined;
    if(!effect){warnings.push('No unambiguous local sound effect for: '+c.description);continue;}
    cues.push({...c,effect});
  }
  return {cues,warnings};
}
export function soundCues(value:unknown,duration:number){return resolveSoundCues(value,duration).cues;}
/** Original deterministic mono sound effects; these are not musical tracks. */
export function effectWav(effect:CueEffect,maxSeconds:number):{bytes:Buffer;duration:number}{
  const rate=22050, lengths:Record<CueEffect,number>={'phone-vibration':.8,'clock-tick':.16,footstep:.35,'electrical-hum':3,wind:3,'door-creak':1.6,'door-knock':1.1,rain:4,thunder:3.5,heartbeat:2.2,none:0};
  const duration=Math.max(0,Math.min(lengths[effect],maxSeconds)),samples=Math.floor(rate*duration);
  const buffer=Buffer.alloc(44+samples*2);buffer.write('RIFF');buffer.writeUInt32LE(buffer.length-8,4);buffer.write('WAVEfmt ',8);buffer.writeUInt32LE(16,16);buffer.writeUInt16LE(1,20);buffer.writeUInt16LE(1,22);buffer.writeUInt32LE(rate,24);buffer.writeUInt32LE(rate*2,28);buffer.writeUInt16LE(2,32);buffer.writeUInt16LE(16,34);buffer.write('data',36);buffer.writeUInt32LE(samples*2,40);
  let rng=123456789,smooth=0;
  for(let i=0;i<samples;i++){
    const t=i/rate,ramp=Math.min(1,t/.02,(duration-t)/.03);
    rng=(Math.imul(rng,1664525)+1013904223)>>>0;const noise=rng/4294967296*2-1;smooth=.96*smooth+.04*noise;
    let x=0;
    if(effect==='phone-vibration')x=(Math.sin(2*Math.PI*155*t)+.25*Math.sin(2*Math.PI*310*t))*((t<.31||t>.48)?1:0)*.24;
    else if(effect==='clock-tick')x=(noise*.34+Math.sin(2*Math.PI*1800*t)*.19)*Math.exp(-t*48);
    else if(effect==='footstep')x=(smooth*1.1+Math.sin(2*Math.PI*65*t)*.2)*Math.exp(-t*10);
    else if(effect==='electrical-hum')x=.13*Math.sin(2*Math.PI*100*t)+.045*Math.sin(2*Math.PI*200*t);
    else if(effect==='wind')x=smooth*.85*(.65+.35*Math.sin(t*2.4));
    else if(effect==='door-creak')x=(Math.sin(2*Math.PI*(120*t+80*t*t))*.13+noise*.07)*(.5+.5*Math.sin(2*Math.PI*3.2*t)**2);
    else if(effect==='door-knock'){const k=t%0.36;x=(Math.sin(2*Math.PI*86*k)*.4+noise*.15)*Math.exp(-k*36);}
    else if(effect==='rain')x=(noise-smooth)*.11+(rng%41===0?noise*.18:0);
    else if(effect==='thunder')x=(smooth*3.2+Math.sin(2*Math.PI*38*t)*.08)*Math.exp(-t*.85);
    else if(effect==='heartbeat'){const k=t%0.84;const q=k<.16?k:k-.16;x=(k<.16||k>=.16&&k<.29?Math.sin(2*Math.PI*63*q)*Math.exp(-q*22)*.40:0);}
    buffer.writeInt16LE(Math.round(Math.max(-1,Math.min(1,x*ramp))*32767),44+i*2);
  }
  return {bytes:buffer,duration:samples/rate};
}
