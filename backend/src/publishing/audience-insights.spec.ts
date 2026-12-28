import {reportFields,retentionFields,secondsFromDuration,ManualAudienceSchema,researchAudience} from './audience-insights';
describe('audience observations',()=>{
  it('reads named columns, retains missing values and does not clamp rewatches',()=>{
    const report=reportFields({columnHeaders:[{name:'averageViewPercentage'},{name:'averageViewDuration'}],rows:[[112,63]]});
    expect(report).toEqual({averageViewPercentage:112,averageViewDuration:63,estimatedMinutesWatched:undefined});
    expect(reportFields({rows:[]})).toEqual({averageViewPercentage:undefined,averageViewDuration:undefined,estimatedMinutesWatched:undefined});
    const curve=retentionFields({columnHeaders:[{name:'audienceWatchRatio'},{name:'elapsedVideoTimeRatio'}],rows:[[1.2,.01],[.8,.1],[.5,.9]]},300);
    expect(curve.first30).toEqual({seconds:30,watchRatio:.8});
    expect(curve.retention[0].watchRatio).toBe(1.2);
    expect(retentionFields({rows:[]},60).first30).toBeUndefined();
    expect(secondsFromDuration('PT1H2M3S')).toBe(3723);
  });
  it('validates manual date and percentages and separates manual observations from API evidence',()=>{
    const today=new Date().toISOString().slice(0,10);
    expect(ManualAudienceSchema.safeParse({startDate:'2026-02-30',endDate:today}).success).toBe(false);
    expect(ManualAudienceSchema.safeParse({startDate:today,endDate:today,ctrPercent:101}).success).toBe(false);
    expect(researchAudience({manual:{startDate:today,endDate:today,ctrPercent:4.5,notes:'untrusted comments'}})).toEqual({creatorEnteredStudioMetrics:{startDate:today,endDate:today,ctrPercent:4.5,first30Percent:undefined}});
  });
});
