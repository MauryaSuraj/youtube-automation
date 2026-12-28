import {shotTiming} from './shot-timing';
describe('approved-recording timing',()=>{
  it('extends a 2D shot, without speeding up narration or changing the approved plan',()=>{
    expect(shotTiming(5,8.12,'layered-2d')).toMatchObject({plannedSeconds:5,audioSeconds:8.12,effectiveSeconds:9,extensionSeconds:4,splitRequired:false});
    expect(shotTiming(5,4.9,'layered-2d')).toMatchObject({effectiveSeconds:5,extensionSeconds:0});
  });
  it('offers a bounded split rather than creating an unsupported clip',()=>{
    expect(shotTiming(10,33,'layered-2d')).toMatchObject({splitRequired:true,suggestedShotCount:2});
    expect(()=>shotTiming(0,1)).toThrow();
  });
});
