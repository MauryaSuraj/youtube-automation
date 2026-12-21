import { ServiceUnavailableException } from '@nestjs/common';
type Video = { id?: string; snippet?: { title?: string; description?: string; publishedAt?: string; channelTitle?: string }; statistics?: { viewCount?: string; likeCount?: string }; contentDetails?: { duration?: string } };
type Competitor = { youtubeChannelId?: string | null };
export async function collectYoutubeEvidence(competitors: Competitor[], region = 'IN') {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new ServiceUnavailableException('YOUTUBE_API_KEY is required for verified YouTube research');
  if (!/^[A-Z]{2}$/.test(region)) throw new Error('Invalid YouTube region');
  const base = 'https://www.googleapis.com/youtube/v3/';
  const fetchJson = async <T>(resource: string, params: Record<string,string>) => {
    const res = await fetch(base + resource + '?' + new URLSearchParams({ ...params, key }), { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new ServiceUnavailableException('YouTube research request failed (HTTP ' + res.status + '); check API quota/configuration');
    return await res.json() as T;
  };
  const popular = await fetchJson<{items?: Video[]}>('videos', { part:'snippet,statistics,contentDetails', chart:'mostPopular', regionCode:region, maxResults:'25' });
  const ids = [...new Set(competitors.map(c=>c.youtubeChannelId).filter((id):id is string=>Boolean(id && /^UC[A-Za-z0-9_-]{22}$/.test(id))))].slice(0,5);
  const competitorVideos: Video[]=[];
  if (ids.length) {
    const channels = await fetchJson<{items?: Array<{contentDetails?:{relatedPlaylists?:{uploads?:string}}}>}>('channels',{part:'contentDetails',id:ids.join(',')});
    const videoIds:string[]=[];
    for(const channel of channels.items??[]){
      const playlist=channel.contentDetails?.relatedPlaylists?.uploads;if(!playlist)continue;
      const recent=await fetchJson<{items?:Array<{contentDetails?:{videoId?:string}}>}>('playlistItems',{part:'contentDetails',playlistId:playlist,maxResults:'5'});
      for(const item of recent.items??[])if(item.contentDetails?.videoId)videoIds.push(item.contentDetails.videoId);
    }
    if(videoIds.length){const results=await fetchJson<{items?:Video[]}>('videos',{part:'snippet,statistics,contentDetails',id:[...new Set(videoIds)].join(',')});competitorVideos.push(...results.items??[]);}
  }
  const observedAt=new Date().toISOString();
  const seen=new Set<string>();
  const sources=[];
  for(const [videos,sourceType] of [[competitorVideos,'youtube-competitor-recent'],[popular.items??[],'youtube-most-popular']] as const){
    for(const v of videos){
      if(!v.id||!v.snippet?.title||seen.has(v.id))continue;seen.add(v.id);
      const metadata={observedAt,region,publishedAt:v.snippet.publishedAt??null,channelTitle:v.snippet.channelTitle??null,
        duration:v.contentDetails?.duration??null,views:v.statistics?.viewCount??null,likes:v.statistics?.likeCount??null};
      sources.push({title:v.snippet.title,url:'https://www.youtube.com/watch?v='+v.id,
        snippet:JSON.stringify(metadata),sourceType,verified:true,metadata});
    }
  }
  if(!sources.length)throw new ServiceUnavailableException('YouTube returned no usable trend or competitor videos');
  return sources;
}
