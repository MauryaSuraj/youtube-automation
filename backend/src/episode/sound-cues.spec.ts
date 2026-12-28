import {effectWav,resolveSoundCues,SOUND_EFFECTS} from './sound-cues';
describe('scene sound library',()=>{
  it('resolves specific descriptions, exposes ambiguity and keeps intentional silence',()=>{
    const r=resolveSoundCues([{description:'दरवाजे पर दस्तक',offsetSeconds:1,effect:'auto'},{description:'Unknown custom scream',offsetSeconds:2,effect:'auto'},{description:'thunder',offsetSeconds:3,effect:'none'},{description:'wind',offsetSeconds:4,effect:'wind'}],4);
    expect(r.cues).toEqual([{description:'दरवाजे पर दस्तक',offsetSeconds:1,effect:'door-knock'}]);expect(r.warnings).toHaveLength(2);
  });
  it('produces bounded deterministic original PCM for every audible effect',()=>{
    for(const effect of SOUND_EFFECTS.filter(e=>e!=='none')){
      const a=effectWav(effect,.1),b=effectWav(effect,.1);
      expect(a.bytes.toString('ascii',0,4)).toBe('RIFF');expect(a.bytes).toEqual(b.bytes);expect(a.duration).toBeGreaterThan(0);expect(a.duration).toBeLessThanOrEqual(.1);expect(a.bytes.subarray(44).some(v=>v!==0)).toBe(true);
    }
  });
});
