import { AutomationService } from './automation.service';
const config={productionMode:'VISUAL_STORY',workflowMode:'AUTOMATIC',researchPrompt:'Original visual stories',useYoutubeEvidence:false,autoUpload:true,publishMode:'PRIVATE',madeForKids:false,syntheticContent:true};
const run={id:'run',projectId:'project',channelId:'channel',plannedDate:new Date('2030-01-01'),config};
describe('automation flow',()=>{
  function setup(){
    const project={id:'project',ownerId:'owner',channelId:'channel',workflows:[{status:'COMPLETED'}],publication:{status:'READY'}};
    const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue(project)},channelAutomation:{findUnique:jest.fn().mockResolvedValue({enabled:true,config})},automationRun:{update:jest.fn().mockResolvedValue({})}};
    const workflows={start:jest.fn()};
    const publications={queue:jest.fn().mockResolvedValue({})};
    const service=new AutomationService(prisma as any,{} as any,workflows as any,publications as any);
    return {service,prisma,project,workflows,publications};
  }
  it('starts production for the exact persisted project',async()=>{
    const f=setup();f.project.workflows=[];
    await f.service['advance'](run as any);
    expect(f.workflows.start).toHaveBeenCalledWith('owner','channel','project','AUTOMATIC');
    expect(f.publications.queue).not.toHaveBeenCalled();
  });
  it('routes a 2D research project to human-reviewed guided production instead of legacy 3D',async()=>{
    const f=setup();f.project.workflows=[];
    Object.assign(f.project,{title:'2D story',scriptId:null,channel:{language:'hi-IN',preferredAspectRatio:'16:9',defaultVideoDuration:30,niche:'Horror',settings:{aiPromptConfig:{productionStudio:{visualMode:'layered-2d'}}}}});
    const episodes={start:jest.fn().mockResolvedValue({})};Object.assign(f.service,{episodes});
    await f.service['advance']({...run,config:{...config,productionMode:'NARRATED_STORY'}} as any);
    expect(episodes.start).toHaveBeenCalledWith('owner','channel','project',expect.objectContaining({visualMode:'layered-2d'}));
    expect(f.workflows.start).not.toHaveBeenCalled();
    expect(f.publications.queue).not.toHaveBeenCalled();
  });
  it('does not queue upload until production and SEO are finished',async()=>{
    const f=setup();f.project.workflows=[{status:'WAITING_APPROVAL'}];
    await f.service['advance'](run as any);
    expect(f.publications.queue).not.toHaveBeenCalled();
  });
  it('queues private upload with snapshot consent after completion',async()=>{
    const f=setup();await f.service['advance'](run as any);
    expect(f.publications.queue).toHaveBeenCalledWith('owner','channel','project',{madeForKids:false,syntheticContent:true,mode:'PRIVATE'});
    expect(f.prisma.automationRun.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:'PUBLISHING'})}));
  });
  it('requires explicit packaging approval when configured, and accepts it after review',async()=>{
    const f=setup();const gated={...config,requirePackagingReview:true};
    f.prisma.channelAutomation.findUnique.mockResolvedValue({enabled:true,config:gated} as any);
    await f.service['advance']({...run,config:gated} as any);
    expect(f.publications.queue).not.toHaveBeenCalled();
    Object.assign(f.project.publication,{packagingApprovedAt:new Date()});
    await f.service['advance']({...run,config:gated} as any);
    expect(f.publications.queue).toHaveBeenCalledWith('owner','channel','project',{madeForKids:false,syntheticContent:true,mode:'PRIVATE'},true);
  });
  it('does not upload when recurrence was disabled or audience changed',async()=>{
    const f=setup();f.prisma.channelAutomation.findUnique.mockResolvedValue({enabled:false,config});
    await f.service['advance'](run as any);
    f.prisma.channelAutomation.findUnique.mockResolvedValue({enabled:true,config:{...config,madeForKids:true}});
    await f.service['advance'](run as any);
    expect(f.publications.queue).not.toHaveBeenCalled();
  });
  it('tracks confirmed remote status without duplicating upload',async()=>{
    const f=setup();f.project.publication.status='UPLOADED_PRIVATE';
    await f.service['advance'](run as any);
    expect(f.publications.queue).not.toHaveBeenCalled();
    expect(f.prisma.automationRun.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({status:'COMPLETED'})}));
  });
  it('fences a superseded preparation before creating any project', async()=>{
    const f=setup();
    const research={createResearch:jest.fn().mockResolvedValue({id:'research',ideas:[{id:'idea',title:'New story'}]})};
    const tx={automationRun:{updateMany:jest.fn().mockResolvedValue({count:0})},contentIdea:{update:jest.fn()},videoProject:{create:jest.fn()}};
    Object.assign(f.service,{research,prisma:{videoProject:{findMany:jest.fn().mockResolvedValue([])},$transaction:(cb:(t:typeof tx)=>unknown)=>cb(tx)}});
    await expect(f.service['prepare']({...run,projectId:null} as any,'owner','Asia/Kolkata','old-token')).rejects.toThrow('Preparation claim changed');
    expect(tx.automationRun.updateMany).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({preparationToken:'old-token',preparationLeaseUntil:{gt:expect.any(Date)}})}));
    expect(tx.videoProject.create).not.toHaveBeenCalled();
  });

});
