import {splitSpeechText} from './episode-voice';
describe('long Indic voice dialogue',()=>{
  it('prefers sentences, preserves every word and respects the provider limit',()=>{
    const text=('पहला वाक्य समाप्त हुआ। फिर अरविंद स्टेशन पर चला। ').repeat(30).trim();
    const chunks=splitSpeechText(text);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every(c=>c.length<=600)).toBe(true);
    expect(chunks.join(' ')).toBe(text);
    expect(chunks[0].endsWith('।')).toBe(true);
  });
  it('never truncates an oversize word',()=>expect(()=>splitSpeechText('a'.repeat(601))).toThrow('provider limit'));
});
