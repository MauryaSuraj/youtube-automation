import {measuredCaptions} from './speech-captions';
describe('recording-based captions',()=>{
  it('uses recognition word timestamps only when they match every approved Hindi word',()=>{
    const text='वह रुका। फिर चला।';
    const result=measuredCaptions(text,5,{quality:{technical:{wordTimes:[{word:'वह',start:.4,end:.7},{word:'रुका',start:.7,end:1.2},{word:'फिर',start:2.6,end:3},{word:'चला',start:3,end:3.7}]}}});
    expect(result).toEqual({method:'asr-aligned',cues:[{text:'वह रुका।',start:.4,end:1.2},{text:'फिर चला।',start:2.6,end:3.7}]});
  });
  it('does not let recognition replace the approved script; measured speaker parts anchor the fallback',()=>{
    const text='वह रुका। फिर चला।';
    expect(measuredCaptions(text,6,{quality:{technical:{wordTimes:[{word:'गलत',start:0,end:1}]}},speakers:[{text:'वह रुका।',durationSeconds:2},{text:'फिर चला।',durationSeconds:4}]})).toEqual({method:'measured-speaker-segments',cues:[{text:'वह रुका।',start:0,end:2},{text:'फिर चला।',start:2,end:6}]});
    expect(measuredCaptions(text,6,{}).method).toBe('estimated');
  });
});
