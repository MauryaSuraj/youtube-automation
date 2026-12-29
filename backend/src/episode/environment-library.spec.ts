import {EpisodeService} from './episode.service';
const brief={premise:'Story',genre:'horror',durationSeconds:60,style:'2D',visualMode:'layered-2d',language:'hi',aspectRatio:'16:9'};
const environment={id:'ENV01',name:'Station',description:'Empty platform',lighting:'Dark',palette:'Blue',timeOfDay:'Night',props:['Clock'],continuity:'Same clock'};
const plan={projectId:'target',revision:1,brief,content:{environments:[environment]},references:{}};
describe('environment library ownership and compatibility',()=>{
 it('lists only approved references in compatible plans and queries within the channel',async()=>{
  const row=(id:string,aspectRatio:string,approved:boolean)=>({projectId:id,project:{title:id},brief:{...brief,aspectRatio},content:{environments:[environment]},references:{'environment:ENV01':{path:'file.png',sha256:'a'.repeat(64),approved,mimeType:'image/png'}}});
  const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue({episodePlan:plan})},episodePlan:{findMany:jest.fn().mockResolvedValue([row('ok','16:9',true),row('wrong','9:16',true),row('draft','16:9',false)])}};
  const service=new EpisodeService(prisma as never,{} as never,{} as never,{} as never);
  expect(await service.environmentLibrary('owner','channel','target')).toEqual([{projectId:'ok',key:'environment:ENV01',name:'Station',title:'ok',props:['Clock']}]);
  expect(prisma.episodePlan.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{projectId:{not:'target'},project:{ownerId:'owner',channelId:'channel'}}}));
 });
});
