import { AutomationConfigSchema, AutomationPolicySchema, nextFutureSlot } from './automation.schema';
const config={productionMode:'VISUAL_STORY',workflowMode:'AUTOMATIC',researchPrompt:'Original visual stories',useYoutubeEvidence:false,autoUpload:true,publishMode:'PRIVATE',madeForKids:false,syntheticContent:true};
describe('automation policy',()=>{
  it('requires a chosen audience and automatic mode for unattended upload',()=>{
    expect(AutomationConfigSchema.safeParse(config).success).toBe(true);
    expect(AutomationConfigSchema.safeParse({...config,madeForKids:null}).success).toBe(false);
    expect(AutomationConfigSchema.safeParse({...config,workflowMode:'HYBRID'}).success).toBe(false);
    expect(AutomationConfigSchema.safeParse({...config,workflowMode:'HYBRID',madeForKids:null,autoUpload:false}).success).toBe(true);
  });
  it('rejects invalid cadence and naive dates',()=>{
    const policy={enabled:true,nextPublishAt:'2026-12-22T12:00:00+05:30',intervalHours:24,leadHours:12,config};
    expect(AutomationPolicySchema.safeParse(policy).success).toBe(true);
    expect(AutomationPolicySchema.safeParse({...policy,leadHours:25}).success).toBe(false);
    expect(AutomationPolicySchema.safeParse({...policy,nextPublishAt:'2026-12-22T12:00:00'}).success).toBe(false);
  });
  it('preserves slot cadence and skips expired slots',()=>{
    const start=new Date('2026-12-21T06:00:00Z');
    expect(nextFutureSlot(start,24,new Date('2026-12-20T07:00:00Z'))).toEqual(start);
    expect(nextFutureSlot(start,24,new Date('2026-12-22T05:55:00Z')).toISOString()).toBe('2026-12-23T06:00:00.000Z');
    expect(nextFutureSlot(start,24,new Date('2026-12-22T05:50:00Z')).toISOString()).toBe('2026-12-22T06:00:00.000Z');
  });
});
