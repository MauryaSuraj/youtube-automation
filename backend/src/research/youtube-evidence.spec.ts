import { collectYoutubeEvidence } from './youtube-evidence';
describe('native YouTube research integration',()=>{
  const old=process.env.YOUTUBE_API_KEY;
  afterEach(()=>{if(old===undefined)delete process.env.YOUTUBE_API_KEY;else process.env.YOUTUBE_API_KEY=old;jest.restoreAllMocks()});
  it('requires a configured key instead of inventing trending evidence',async()=>{
    delete process.env.YOUTUBE_API_KEY;
    const fetch=jest.spyOn(global,'fetch');
    await expect(collectYoutubeEvidence([])).rejects.toThrow('YOUTUBE_API_KEY');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('collects tracked-channel uploads and regional popular videos, deduplicates and preserves absent metrics',async()=>{
    process.env.YOUTUBE_API_KEY='offline-fixture';
    const competitor='UC'+'x'.repeat(22);
    const video={id:'video-a',snippet:{title:'Original horror story'},statistics:{viewCount:'1250'}};
    const fetch=jest.spyOn(global,'fetch').mockImplementation(async input=>{
      const url=new URL(String(input));
      if(url.pathname.endsWith('/channels')){expect(url.searchParams.get('id')).toBe(competitor);return new Response(JSON.stringify({items:[{contentDetails:{relatedPlaylists:{uploads:'uploads-a'}}}]}))}
      if(url.pathname.endsWith('/playlistItems'))return new Response(JSON.stringify({items:[{contentDetails:{videoId:'video-a'}}]}));
      if(url.searchParams.get('chart')==='mostPopular'){expect(url.searchParams.get('regionCode')).toBe('IN');return new Response(JSON.stringify({items:[video,{id:'video-b',snippet:{title:'Second story'}}]}))}
      return new Response(JSON.stringify({items:[video]}));
    });
    const evidence=await collectYoutubeEvidence([{youtubeChannelId:competitor}],'IN');
    expect(evidence).toHaveLength(2);
    expect(evidence[0]).toMatchObject({sourceType:'youtube-competitor-recent',verified:true,metadata:{views:'1250',likes:null}});
    expect(evidence[1]).toMatchObject({sourceType:'youtube-most-popular',verified:true,metadata:{views:null,likes:null}});
    expect(fetch).toHaveBeenCalledTimes(4);
  });
  it('searches the niche over a recent window rather than using unrelated regional popular videos',async()=>{
    process.env.YOUTUBE_API_KEY='offline-fixture';
    const id='abcdefghijk';
    const fetch=jest.spyOn(global,'fetch').mockImplementation(async input=>{
      const url=new URL(String(input));
      if(url.pathname.endsWith('/search')){
        expect(url.searchParams.get('q')).toBe('Hindi railway horror');expect(url.searchParams.get('relevanceLanguage')).toBe('hi');
        expect(url.searchParams.get('type')).toBe('video');expect(url.searchParams.get('publishedAfter')).toBeTruthy();
        return new Response(JSON.stringify({items:[{id:{videoId:id}}]}));
      }
      expect(url.searchParams.get('id')).toBe(id);expect(url.searchParams.get('chart')).toBeNull();
      return new Response(JSON.stringify({items:[{id,snippet:{title:'Railway mystery'},statistics:{viewCount:'12000'},contentDetails:{duration:'PT10M'}}]}));
    });
    const rows=await collectYoutubeEvidence([],'IN',{query:'Hindi railway horror',language:'hi-IN'});
    expect(rows).toEqual([expect.objectContaining({verified:true,sourceType:'youtube-niche-search',metadata:expect.objectContaining({query:'Hindi railway horror',views:'12000'})})]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('surfaces quota errors without silently substituting fabricated sources',async()=>{
    process.env.YOUTUBE_API_KEY='offline-fixture';
    jest.spyOn(global,'fetch').mockResolvedValue(new Response('',{status:403}));
    await expect(collectYoutubeEvidence([])).rejects.toThrow('HTTP 403');
  });
});
