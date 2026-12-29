import { splitManuscript, mergePackages, validatePackage } from './story-import-source';
import { analyzeSegment, assembleStory } from './story-import-planning';
import { requiredImportReferences, StoryImportService } from './story-import.service';
import { type Brief, type Content, validateStage } from './episode.schema';
import { extractStoryFiles } from './story-import-extractor';
import { manuscriptSpeech, projectManuscript, storyAssets, characterAssetIssue } from './manuscript';
const text='The night guard walked through the silent station and found a sealed envelope beside the ticket machine. He opened it slowly and recognized his own handwriting.';
const notes={title:'Envelope',event:'The guard finds an envelope containing his handwriting.',purpose:'Introduce the central mystery',emotion:'Unease',assets:{characters:[{name:'Guard',description:'Night guard'}],locations:[{name:'Station',description:'Empty station'}],objects:[{name:'Envelope',description:'Sealed envelope'}],entities:[]}};
const brief:Brief={premise:'Envelope',genre:'horror',style:'2D',language:'en',aspectRatio:'16:9',visualMode:'layered-2d',storyMode:'full-manuscript',durationSeconds:15};
const story=assembleStory('Envelope',splitManuscript(text),[notes]);
const character={id:'CHAR001',name:'Guard',role:'Guard',age:'30',appearance:'Lean',clothing:'Coat',hairstyle:'Short',skinTone:'Brown',personality:'Curious',voice:'Calm',poses:[],expressions:[]};
const env={id:'ENV001',name:'Station',description:'Quiet station',lighting:'Night',palette:'Blue',timeOfDay:'night',props:['envelope'],continuity:'Empty station'};
const response=(x:unknown)=>({text:JSON.stringify(x),doneReason:'stop',completionTokens:100,durationMs:1,model:'local',promptTokens:100});
describe('external story import',()=>{
  it('preserves every word across bounded passages and computes runtime',()=>{
    const source=Array.from({length:16},(_,i)=>text+' '+i+'.').join('\n');
    const segments=splitManuscript(source);
    expect(segments.length).toBeGreaterThan(1);
    expect(segments.flatMap(s=>s.manuscript.map(p=>p.text)).join(' ')).toBe(source.replace(/\s+/g,' '));
    expect(segments.every(s=>s.durationSeconds>=5&&s.durationSeconds<=180)).toBe(true);
  });
  it('only interprets explicit speakers in labelled-script mode; preserves sequential speech',()=>{
    const source='Narrator: He walked down the corridor, very slowly.\n[Guard] What is that sound behind the door?\nNarrator: The corridor light flickered and disappeared.';
    const segments=splitManuscript(source,true);
    expect(segments.flatMap(s=>s.manuscript)).toEqual([
      {speaker:'narrator',text:'He walked down the corridor, very slowly.'},
      {speaker:'Guard',text:'What is that sound behind the door?'},
      {speaker:'narrator',text:'The corridor light flickered and disappeared.'},
    ]);
    expect(splitManuscript(source,false)[0].manuscript[0].text).toContain('[Guard]');
  });
  it('rejects oversized, empty and malformed input rather than truncating',()=>{
    expect(()=>splitManuscript('too short')).toThrow();
    expect(()=>splitManuscript('word '.repeat(3061))).toThrow();
    expect(()=>splitManuscript(text+'\ufffd')).toThrow();
  });
  it('merges structured story and bible files without replacing supplied entries',()=>{
    const result=mergePackages([story,{characters:[character]},{environments:[env]}]);
    expect(result.story).toEqual(story);
    expect(result.characters).toEqual([character]);
    expect(()=>mergePackages([story,story])).toThrow('same stage');
    expect(()=>mergePackages([{characters:[character]}])).toThrow('needs a story');
    expect(()=>validatePackage(result,{...brief,durationSeconds:story.scenes[0].durationSeconds})).not.toThrow();
  });
  it('extracts ordered UTF-8 documents, rejects corrupt input and mixed package types',async()=>{
    const files=[{originalname:'a.md',buffer:Buffer.from('First part')},{originalname:'b.txt',buffer:Buffer.from('दूसरा भाग')}];
    expect(await extractStoryFiles(files,'hi')).toMatchObject({format:'manuscript',text:'First part\n\nदूसरा भाग',ocr:false});
    await expect(extractStoryFiles([{originalname:'a.txt',buffer:Buffer.from([255])}],'hi')).rejects.toThrow('UTF-8');
    await expect(extractStoryFiles([...files,{originalname:'a.json',buffer:Buffer.from(JSON.stringify(story))}],'en')).rejects.toThrow('Do not mix');
    expect(await extractStoryFiles([...files,{originalname:'cast.json',buffer:Buffer.from(JSON.stringify({characters:[character]}))}],'en')).toMatchObject({format:'manuscript',package:{characters:[character]}});
  });
  it('uses only generated visual notes; code attaches the exact original manuscript and named speakers',async()=>{
    const passage=splitManuscript('Narrator: The guard walked into the empty station and waited without speaking.\nGuard: Why is this old envelope addressed to me today?',true)[0];
    const writer={generate:jest.fn().mockResolvedValue(response({...notes,assets:{...notes.assets,characters:[]}}))};
    const result=await analyzeSegment(writer,'local',passage,[],undefined);
    expect(result.assets.characters[0].name).toBe('Guard');
    expect(assembleStory('Envelope',[passage],[result]).scenes[0].manuscript).toEqual(passage.manuscript);
  });
  it('keeps doors and walls as objects, including legacy supernatural inventories, without rewriting the story',async()=>{
    const passage=splitManuscript('The guard walked to the door, which rattled against the wall. He kept watching the shadow in the dark corridor.',false)[0];
    const door={name:'Door',description:'Haunted wooden door'},wall={name:'Wall',description:'Cracked wall'},shadow={name:'Shadow creature',description:'A visible humanoid apparition'};
    const raw={...notes,assets:{...notes.assets,characters:[...notes.assets.characters,door],entities:[wall,shadow]}};
    const writer={generate:jest.fn().mockResolvedValue(response(raw))};
    const analyzed=await analyzeSegment(writer,'local',passage,[],undefined);
    expect(analyzed.assets.characters.map(a=>a.name)).toEqual(['Guard']);
    expect(analyzed.assets.entities.map(a=>a.name)).toEqual(['Shadow creature']);
    expect(analyzed.assets.objects).toEqual(expect.arrayContaining([door,wall]));
    const legacy=assembleStory('Envelope',[passage],[raw]);
    expect(storyAssets(legacy).objects).toEqual(expect.arrayContaining([door,wall]));
    expect(legacy.scenes[0].manuscript).toEqual(passage.manuscript);
    expect(characterAssetIssue('दरवाज़ा',legacy)).toContain('object or location');
    expect(characterAssetIssue('Wall',legacy)).toContain('object or location');
    expect(characterAssetIssue('Shadow creature',legacy)).toBeUndefined();
    const invalid={story:legacy,characters:[character,{...character,id:'CHAR002',name:'Door'}]};
    expect(()=>validateStage('characters',invalid,brief)).toThrow('object or location');
  });
  it('never silently discards an explicitly labelled supernatural speaker',async()=>{
    const passage=splitManuscript('Narrator: The door rattled inside the corridor and slowly came to life.\nDoor: Do not open the other door or you will never escape.',true)[0];
    const writer={generate:jest.fn().mockResolvedValue(response({...notes,assets:{...notes.assets,characters:[{name:'Door',description:'Speaking enchanted door'}]}}))};
    const result=await analyzeSegment(writer,'local',passage,[],undefined);
    expect(result.assets.characters.map(a=>a.name)).toContain('Door');
    const imported=assembleStory('Envelope',[passage],[result]);
    expect(characterAssetIssue('Door',imported)).toBeUndefined();
  });
  it('validates interleaved narration and dialogue when storyboard shots preserve the original chronology',()=>{
    const source=splitManuscript('Narrator: The guard walks carefully down the station platform in silence.\nGuard: Who has put my name on this letter?\nNarrator: He slowly turns towards the railway clock.',true)[0];
    const s=assembleStory('Envelope',[source],[notes]);
    const parts=manuscriptSpeech(source.manuscript,[character]);
    const screenplay={sceneId:source.id,environmentIds:[env.id],characterIds:[character.id],action:'Find letter',continuity:'night',...projectManuscript(parts)};
    const base={id:'SHOT001',durationSeconds:source.durationSeconds,environmentId:env.id,characterIds:[character.id],action:'Find letter',emotion:'Unease',framing:'medium' as const,camera:'static' as const,imagePrompt:'Guard opens envelope',motionPrompt:'Still',narration:parts.map(p=>p.text).join(' '),soundCues:[],continuity:'night',engine:'layered-2d' as const};
    const content:Content={story:s,characters:[character],environments:[env],screenplay:[screenplay],shots:[{sceneId:source.id,shots:[base]}]};
    expect(()=>validateStage('shots',content,{...brief,durationSeconds:source.durationSeconds},true)).not.toThrow();
    expect(requiredImportReferences(content)).toEqual(['environment:ENV001','character:CHAR001']);
  });
  it('pauses automatic preparation before GPU requests for a legacy approved incorrect cast',async()=>{
    const run={projectId:'project',mode:'automatic',source:{source:{format:'package',package:{story},files:['package.json']},segments:[]},analysis:[],claimToken:'token'};
    const plan={revision:3,brief,content:{story,characters:[{...character,name:'Wall'}]},references:{},approvedStages:['story','characters','environments','screenplay','shots'],handoffScriptId:null};
    const episodes={generateReference:jest.fn(),generate:jest.fn(),save:jest.fn(),handoff:jest.fn()};
    const prisma={episodePlan:{findUniqueOrThrow:jest.fn().mockResolvedValue(plan)}};
    const service=new StoryImportService(prisma as never,episodes as never,{} as never,{} as never,{} as never);
    const outcome=await (service as any).unit(run,'owner','channel');
    expect(outcome).toMatchObject({status:'WAITING_REVIEW',step:'characters',message:expect.stringContaining('object or location')});
    expect(episodes.generateReference).not.toHaveBeenCalled();
    expect(episodes.handoff).not.toHaveBeenCalled();
  });
  it('reuses an imported bible before generating and starts production only after handoff',async()=>{
    const run={projectId:'project',mode:'automatic',source:{source:{format:'package',package:{story,characters:[character]},files:['package.json']},segments:[]},analysis:[],claimToken:'token'};
    const plan={revision:3,brief,content:{story},references:{},approvedStages:['story'],handoffScriptId:null};
    const prisma={episodePlan:{findUniqueOrThrow:jest.fn().mockResolvedValue(plan)},episodeImport:{updateMany:jest.fn().mockResolvedValue({count:1})}};
    const episodes={save:jest.fn(),generate:jest.fn()};
    const workflow={latest:jest.fn().mockResolvedValue(null),start:jest.fn()};
    const service=new StoryImportService(prisma as never,episodes as never,{} as never,{} as never,workflow as never);
    const unit=(service as any).unit.bind(service);
    expect(await unit(run,'owner','channel')).toMatchObject({status:'QUEUED',step:'characters'});
    expect(episodes.save).toHaveBeenCalledWith('owner','channel','project','characters',{revision:3,data:[character]});
    expect(episodes.generate).not.toHaveBeenCalled();
    expect(workflow.start).not.toHaveBeenCalled();
    prisma.episodePlan.findUniqueOrThrow.mockResolvedValue({...plan,handoffScriptId:'script'});
    expect(await unit(run,'owner','channel')).toMatchObject({status:'COMPLETED'});
    expect(workflow.start).toHaveBeenCalledWith('owner','channel','project','HYBRID');
  });
});
