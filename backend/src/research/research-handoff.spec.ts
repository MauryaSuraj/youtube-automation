import {VideoProjectsService} from '../video-projects/video-projects.service';
import {EpisodeService} from '../episode/episode.service';
import {makeResearchStrategy} from './content-intelligence';
import {reviewGeneratedDraft} from '../episode/creative-quality';
const strategy=makeResearchStrategy('run',{title:'Railway mystery',description:'Hook: broken clock',rationale:'Thumbnail: dark platform',keywords:['railway']},[],72);
const brief={premise:'Railway mystery',genre:'horror',durationSeconds:60,style:'2D illustrations',language:'hi',aspectRatio:'16:9' as const};
describe('research strategy handoff',()=>{
 it('copies the strategy from the owned selected idea into the new project',async()=>{
   const tx={channel:{findFirst:jest.fn().mockResolvedValue({id:'channel'})},contentIdea:{findFirst:jest.fn().mockResolvedValue({id:'idea',researchStrategy:strategy})},videoProject:{create:jest.fn().mockResolvedValue({id:'project'})}};
   const prisma={$transaction:async(fn:(t:typeof tx)=>unknown)=>fn(tx)};
   await new VideoProjectsService(prisma as never).create('owner','channel',{title:'Story',ideaId:'idea'});
   expect(tx.contentIdea.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:{id:'idea',ownerId:'owner',channelId:'channel'}}));
   expect(tx.videoProject.create).toHaveBeenCalledWith({data:expect.objectContaining({researchStrategy:strategy})});
 });
 it('does not allow a research idea change after a guided plan exists, even without script/workflow',async()=>{
   const tx={videoProject:{updateMany:jest.fn().mockResolvedValue({count:1}),findUniqueOrThrow:jest.fn().mockResolvedValue({id:'project',ideaId:'idea',calendarId:null,scriptId:null,episodePlan:{projectId:'project'}}),update:jest.fn()},contentIdea:{findFirst:jest.fn().mockResolvedValue({id:'new',researchStrategy:strategy})},productionWorkflow:{findFirst:jest.fn().mockResolvedValue(null)}};
   const prisma={$transaction:async(fn:(t:typeof tx)=>unknown)=>fn(tx)};
   await expect(new VideoProjectsService(prisma as never).update('owner','channel','project',{ideaId:'new'})).rejects.toThrow('episode, script or workflow');
   expect(tx.videoProject.update).not.toHaveBeenCalled();
 });
 it('uses only the authoritative project snapshot when creating an AI episode; ignores client-supplied strategy',async()=>{
   const project={title:'Railway mystery',idea:{ownerId:'owner',channelId:'channel',title:'Railway mystery',description:'A clock reveals the anomaly'},researchStrategy:strategy,channel:{language:'hi',preferredAspectRatio:'16:9'},episodePlan:null,scriptId:null,productionMode:'NARRATED_STORY',contextVersion:1};
   const tx={videoProject:{updateMany:jest.fn().mockResolvedValue({count:1})},productionWorkflow:{findFirst:jest.fn().mockResolvedValue(null)},episodePlan:{create:jest.fn(async({data})=>({...data,content:{},references:{},approvedStages:[]}))}};
   const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue(project)},$transaction:async(fn:(t:typeof tx)=>unknown)=>fn(tx)};
   const svc=new EpisodeService(prisma as never,{} as never,{} as never,{} as never);
   await svc.start('owner','channel','project',{...brief,researchStrategy:{...strategy,ideaTitle:'Fake client evidence'}});
   expect(tx.episodePlan.create.mock.calls[0][0].data.brief).toMatchObject({researchStrategy:strategy,premise:expect.stringContaining('A clock reveals')});
 });
 it('checks adherence to the selected original concept during editorial review',async()=>{
   const generate=jest.fn().mockResolvedValue({text:'{"decision":"pass","issues":[]}',doneReason:'stop'});
   await reviewGeneratedDraft({generate},'local',{...brief,researchStrategy:strategy},'story',{title:'Railway mystery'});
   expect(generate.mock.calls[0][0].prompt).toContain('Selected original concept');
   expect(generate.mock.calls[0][0].prompt).toContain(strategy.hook);
 });
});
