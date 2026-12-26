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
  it('surfaces quota errors without silently substituting fabricated sources',async()=>{
    process.env.YOUTUBE_API_KEY='offline-fixture';
    jest.spyOn(global,'fetch').mockResolvedValue(new Response('',{status:403}));
    await expect(collectYoutubeEvidence([])).rejects.toThrow('HTTP 403');
  });
});
