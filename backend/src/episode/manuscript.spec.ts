import { assignSpeech } from './speech';
import { EpisodeService } from './episode.service';
import { manuscriptSpeech,projectManuscript,screenplaySpeech,storyAssets } from './manuscript';
import { Brief, Content, validateStage } from './episode.schema';
import { generateEpisodeManuscriptScene } from './story-generator';
const brief:Brief={premise:'अनजान घर',genre:'Psychological horror',durationSeconds:10,storyMode:'full-manuscript',style:'2D',language:'hi',aspectRatio:'16:9'};
const passage=[
 {speaker:'narrator',text:'रवि ने धीरे से दरवाज़ा खोला।'},
 {speaker:'रवि',text:'तुम यहाँ कैसे आए?'},
 {speaker:'narrator',text:'अंदर से उसकी माँ की आवाज़ आई।'}
];
const assets={characters:[{name:'रवि',description:'Night guard'}],locations:[{name:'घर',description:'Old house'}],objects:[{name:'दरवाज़ा',description:'Locked wooden door'}],entities:[]};
const scene={id:'SC001',title:'दरवाज़ा',durationSeconds:10,event:'रवि दरवाज़ा खोलता है।',purpose:'रहस्य',emotion:'भय'};
const story={title:'अंतिम दरवाज़ा',logline:'रवि सच खोजता है।',treatment:'रवि घर जाता है।',ending:'रवि दरवाज़े के पीछे रहस्य खोलता है।',rules:[],clues:[],scenes:[scene]};
const character={id:'CHAR001',name:'रवि',role:'Guard',age:'30',appearance:'Lean',clothing:'Coat',hairstyle:'Short',skinTone:'Brown',personality:'Curious',voice:'Calm',poses:[],expressions:[]};
const environment={id:'ENV001',name:'घर',description:'House',lighting:'Night',palette:'Blue',timeOfDay:'night',props:['door'],continuity:'Door'};
const answer=(body:unknown)=>({text:JSON.stringify(body),doneReason:'stop',completionTokens:120,durationMs:1,model:'local',promptTokens:120});
describe('full manuscript to production',()=>{
 it('requires written passages before story approval and generates validated scene prose and asset notes',async()=>{
   expect(()=>validateStage('story',{story},brief,true)).toThrow('full manuscript');
   const generate=jest.fn().mockResolvedValueOnce(answer({id:'SC001',manuscript:passage,assets}));
   const written=await generateEpisodeManuscriptScene({generate},{model:'local',brief},story,'SC001');
   expect(written.manuscript).toEqual(passage);
   expect(()=>validateStage('story',{story:{...story,scenes:[written]}},brief,true)).not.toThrow();
   expect(storyAssets({...story,scenes:[written]}).objects).toEqual(assets.objects);
   expect(story.scenes[0]).toEqual(scene);
 });
 it('preserves the exact alternation of narrator and speaking character, including after splitting shots',()=>{
   const parts=manuscriptSpeech(passage,[character]);
   const screenplay={sceneId:scene.id,environmentIds:[environment.id],characterIds:[character.id],action:'Opening door',continuity:'Night',...projectManuscript(parts)};
   const content:Content={story:{...story,scenes:[{...scene,manuscript:passage,assets}]},characters:[character],environments:[environment],screenplay:[screenplay]};
   expect(()=>validateStage('screenplay',content,brief,true)).not.toThrow();
   expect(screenplaySpeech(screenplay).map(p=>p.speaker)).toEqual(['narrator','CHAR001','narrator']);
   expect(assignSpeech(screenplaySpeech(screenplay),[parts[0].text+' '+parts[1].text,parts[2].text]).flat()).toEqual(parts);
   const changed={...screenplay,...projectManuscript([parts[0],parts[2],parts[1]])};
   expect(()=>validateStage('screenplay',{...content,screenplay:[changed]},brief,true)).toThrow('preserve the complete');
 });
 it('exposes the complete selected research premise only for the owning channel',async()=>{
   const idea={ownerId:'owner',channelId:'channel',title:'रहस्य',description:'Hook: सवाल। Major twist: पुरानी तस्वीर।'};
   const project={title:'रहस्य',channel:{language:'hi',preferredAspectRatio:'16:9'},idea,episodePlan:null};
   const prisma={videoProject:{findFirst:jest.fn().mockResolvedValue(project)},channelSettings:{findUnique:jest.fn().mockResolvedValue(null)}};
   const service=new EpisodeService(prisma as never,{} as never,{} as never,{} as never);
   expect((await service.get('owner','channel','project')).ideaPremise).toContain('Major twist');
   expect((await service.get('other','channel','project')).ideaPremise).toBe(project.title);
 });
 it('blocks missing characters rather than silently replacing the speaker',()=>{
   expect(()=>manuscriptSpeech(passage,[])).toThrow('exactly one approved character');
 });
 it('rejects out-of-order drafting so a failed passage can be resumed',async()=>{
   const generate=jest.fn();
   await expect(generateEpisodeManuscriptScene({generate},{model:'local',brief},{...story,scenes:[scene,{...scene,id:'SC002'}]},'SC002')).rejects.toThrow('preceding');
   expect(generate).not.toHaveBeenCalled();
 });
});
