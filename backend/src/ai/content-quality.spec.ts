import { canAutoApproveQuality, reviewStory } from './content-quality';
describe('editorial quality gate',()=>{
  const valid={coherent:true,naturalLanguage:true,distinctScenes:true,visualContinuity:true,hookAndPayoff:true,issues:[]};
  const make=(value:unknown)=>({generate:jest.fn().mockResolvedValue({text:JSON.stringify(value)})}) as any;
  it('accepts only complete positive review',async()=>{
    expect(canAutoApproveQuality(await reviewStory(make(valid),'reviewer',{},'hi',false))).toBe(true);
    expect(canAutoApproveQuality(await reviewStory(make({...valid,naturalLanguage:false,issues:['Hindi is unnatural']}),'reviewer',{},'hi',false))).toBe(false);
    expect(canAutoApproveQuality({decision:'PASS',issues:['unresolved']})).toBe(false);
    expect(canAutoApproveQuality(null)).toBe(false);
  });
  it('requires manual review on malformed model response',async()=>{
    expect(await reviewStory(make({coherent:true}),'reviewer',{},'hi',false)).toMatchObject({decision:'REVIEW_REQUIRED'});
  });
});
