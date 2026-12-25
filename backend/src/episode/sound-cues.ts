import { z } from 'zod';
const Cue=z.object({description:z.string(),offsetSeconds:z.number().int().min(0),effect:z.enum(['phone-vibration','clock-tick','footstep','electrical-hum','wind','none']).optional()});
export type CueEffect=NonNullable<z.infer<typeof Cue>['effect']>;
export function soundCues(value:unknown,duration:number){
  const result=z.array(Cue).max(12).safeParse(value);
  if(!result.success)return [];
  return result.data.filter(c=>c.effect&&c.effect!=='none'&&c.offsetSeconds<duration);
}
/** Original deterministic mono sound effects; these are not musical tracks. */
export function effectWav(effect:CueEffect,maxSeconds:number):{bytes:Buffer;duration:number}{
  const rate=22050, lengths:Record<CueEffect,number>={'phone-vibration':.8,'clock-tick':.16,footstep:.35,'electrical-hum':3,wind:3,none:0};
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
    buffer.writeInt16LE(Math.round(Math.max(-1,Math.min(1,x*ramp))*32767),44+i*2);
  }
  return {bytes:buffer,duration:samples/rate};
}
