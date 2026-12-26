import { chooseShotView, selectShotReference } from './shot-reference';

const reference={id:'master',kind:'reference',relativePath:'master.png',mimeType:'image/png',metadata:{sha256:'master-hash',review:'APPROVED'}};
const front={id:'wardrobe',kind:'front',relativePath:'front.png',mimeType:'image/png',metadata:{sha256:'front-hash',review:'APPROVED',sourceReferenceId:'master'}};
const back={id:'rear',kind:'back',relativePath:'back.png',mimeType:'image/png',metadata:{sha256:'rear-hash',review:'APPROVED',sourceReferenceId:'master',sourceWardrobeId:'wardrobe'}};
describe('episode shot reference selection',()=>{
  it('uses explicit view before inferred framing',()=>expect(chooseShotView({characterView:'fear',framing:'wide'})).toBe('fear'));
  it('infers a rear, seated, or expressive shot from approved structured directions',()=>{
    expect(chooseShotView({action:'walks away',framing:'wide'})).toBe('back');
    expect(chooseShotView({action:'sits on a bench',framing:'medium'})).toBe('pose');
    expect(chooseShotView({emotion:'fear',framing:'close-up'})).toBe('fear');
    expect(chooseShotView({framing:'wide'})).toBe('front');
  });
  it('selects a reviewed view from the pinned version, not a different character version',()=>{
    expect(selectShotReference([reference,front,back],{characterView:'back'})).toBe(back);
    expect(()=>selectShotReference([reference,front,{...back,metadata:{...back.metadata,sourceWardrobeId:'old'}}],{characterView:'back'})).toThrow('missing or stale');
    expect(()=>selectShotReference([reference,front,{...back,metadata:{...back.metadata,review:'PENDING'}}],{characterView:'back'})).toThrow('missing or stale');
  });
  it('allows auto fallback for older single-reference assets but not explicit missing views',()=>{
    expect(selectShotReference([reference],{framing:'wide'})).toBe(reference);
    expect(()=>selectShotReference([reference],{characterView:'profile'})).toThrow('missing or stale');
  });
});
