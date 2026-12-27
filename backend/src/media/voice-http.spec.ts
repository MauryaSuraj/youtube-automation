import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { requireVoiceAudio, voiceHttp, voiceTimeoutMs } from './voice-http';

describe('local voice HTTP deadlines', () => {
  afterEach(() => jest.restoreAllMocks());

  it.each(['Indic Parler', 'Piper'] as const)('identifies a %s synthesis timeout, including a stalled audio body', async engine => {
    const timeout = new DOMException('The operation was aborted due to timeout','TimeoutError');
    const response = new Response('audio', { headers: { 'Content-Type':'audio/wav' } });
    jest.spyOn(response,'arrayBuffer').mockRejectedValueOnce(timeout);
    const fetch = jest.spyOn(global,'fetch').mockResolvedValueOnce(response);
    await expect(voiceHttp(engine,'synthesis','http://voice/synthesize',900_000,r=>r.arrayBuffer()))
      .rejects.toThrow(engine + ' synthesis timed out after 900 seconds');
    expect(fetch).toHaveBeenCalledTimes(1); // No hidden retry.
  });

  it('distinguishes an unresponsive health route from synthesis', async () => {
    jest.spyOn(global,'fetch').mockRejectedValueOnce(new DOMException('Timeout','TimeoutError'));
    await expect(voiceHttp('Piper','health check','http://voice/health',10_000,r=>r.json()))
      .rejects.toThrow('Piper health check timed out after 10 seconds');
  });

  it('distinguishes busy, loading and cooperative time-limit failures', () => {
    expect(()=>requireVoiceAudio(new Response(null,{status:409}),'Indic Parler')).toThrow(ConflictException);
    expect(()=>requireVoiceAudio(new Response(null,{status:503}),'Indic Parler')).toThrow('model is not ready');
    expect(()=>requireVoiceAudio(new Response(null,{status:504}),'Indic Parler')).toThrow('No partial recording was accepted');
  });

  it('does not mask a provider HTTP conflict as a generic network error', async () => {
    jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(null,{status:409}));
    await expect(voiceHttp('Piper','synthesis','http://voice/synthesize',180_000,async response=>requireVoiceAudio(response,'Piper')))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it('validates configurable timeouts', () => {
    const key='TEST_LOCAL_VOICE_TIMEOUT';
    try{
      expect(voiceTimeoutMs(key,900_000)).toBe(900_000);
      process.env[key]='1200000';
      expect(voiceTimeoutMs(key,900_000)).toBe(1_200_000);
      for(const bad of ['0','Infinity','-1','abc','9999999999']){
        process.env[key]=bad;
        expect(()=>voiceTimeoutMs(key,900_000)).toThrow(ServiceUnavailableException);
      }
    }finally{delete process.env[key]}
  });
});
