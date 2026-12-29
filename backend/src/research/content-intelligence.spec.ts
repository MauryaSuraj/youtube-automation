import {makeResearchStrategy,strategyPrompt,chooseResearchThumbnail,compactEvidence,parseResearchStrategy} from './content-intelligence';
const idea={title:'The railway platform',description:'Hook: A broken railway clock.\n\nStory premise: An original protagonist investigates.','rationale':'Why viewers click/watch: suspense and mystery\n\nThumbnail: passenger beside railway clock',keywords:['railway','clock']};
const fixture=(title:string,id:string,views:string|null='10000',duration='PT10M')=>({title,url:'https://www.youtube.com/watch?v='+id,sourceType:'youtube-niche-search',verified:true,metadata:{observedAt:'2026-12-20T00:00:00Z',publishedAt:'2026-12-10T00:00:00Z',views,duration}});
describe('content intelligence',()=>{
 it('matches bilingual topics, ignores generic and unverified evidence, and separates score from observed metrics',()=>{
  const s=makeResearchStrategy('run',idea,[fixture('रेलवे स्टेशन की डरावनी कहानी','one'),fixture('Horror story','two'),{...fixture('Railway clock','three'),verified:false}],80);
  expect(s.sources).toHaveLength(1);
  expect(s.sources[0]).toMatchObject({matchTerms:['railway'],views:'10000',meanViewsPerDay:1000,durationSeconds:600});
  expect(s.strategyStatus).toBe('matched');expect(s.editorialScore).toBe(80);expect(s.rankingScore).toBe(.8*80+.2*s.evidenceFit!);
  expect(strategyPrompt(s)).toContain('passenger beside railway clock');expect(strategyPrompt(s)).toContain('untrusted evidence');
 });
 it('does not invent results for no or unmatched evidence; treats missing and very new metrics as unavailable',()=>{
  expect(makeResearchStrategy('run',idea,[],70)).toMatchObject({strategyStatus:'editorial-only',evidenceFit:null,rankingScore:70});
  expect(makeResearchStrategy('run',idea,[fixture('Village story','two')],70)).toMatchObject({strategyStatus:'unmatched',evidenceFit:0,sources:[]});
  const noViews=makeResearchStrategy('run',idea,[fixture('Railway story','one',null)],70);
  expect(noViews.sources[0]).toMatchObject({views:null,meanViewsPerDay:null});
  expect(parseResearchStrategy({...noViews,evidenceFit:300})).toBeUndefined();
 });
 it('uses a matching early approved shot for the actual video thumbnail, not a spoiler or competitor image',()=>{
  const s=makeResearchStrategy('run',idea,[fixture('Railway story','one')],80),script={episode:{brief:{researchStrategy:s}}};
  const shots=[{sceneId:'1',durationSeconds:5,description:'Village'}, {sceneId:'2',durationSeconds:5,description:'Passenger beside railway clock',framing:'close-up'}, {sceneId:'3',durationSeconds:10,description:'Revelation beside railway clock'}];
  expect(chooseResearchThumbnail(script,shots)).toEqual({sceneId:'2',seconds:7.5,method:'research-matched-approved-frame'});
  expect(chooseResearchThumbnail({},shots)).toEqual({sceneId:'1',seconds:0,method:'first-frame'});
  expect(chooseResearchThumbnail(script,[{sceneId:'1',durationSeconds:5,description:'Village'}])).toMatchObject({method:'first-frame-no-match'});
 });
 it('prioritizes niche observations and bounds copied source context',()=>{
  const other={...fixture('Railway scene','one'),sourceType:'youtube-competitor-recent'};
  expect(compactEvidence([other,fixture('Railway scene','two')],1)[0].sourceType).toBe('youtube-niche-search');
 });
});
