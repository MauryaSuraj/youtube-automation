import { Brief, Content, ContentSchema, validateStage, STAGES } from './episode.schema';
import { requireCreativeQuality } from './creative-quality';

/** Original, deliberately small benchmark — not the approved Platform Number 0 canon. */
export function cinematicPilot(language:string,aspectRatio:Brief['aspectRatio']):{brief:Brief;content:Content}{
  const brief:Brief={premise:'एक सुनसान स्टेशन पर अरविंद देखता है कि आधी रात को आने वाली ट्रेन में कोई यात्री नहीं है, फिर भी उसके अंदर से उसका नाम पुकारा जाता है।',genre:'Psychological horror',durationSeconds:45,style:'Cinematic realistic Indian railway thriller, muted indigo night, sodium-orange practical lights, restrained acting',language,aspectRatio};
  const content=ContentSchema.parse({
    story:{
      title:'आधी रात की आखिरी ट्रेन',logline:'सुनसान स्टेशन पर अरविंद एक खाली ट्रेन में अपना नाम सुनता है।',
      treatment:'रात में अरविंद आखिरी ट्रेन का इंतजार करता है। स्टेशन की घड़ी रुकी हुई है। धुंध में एक ट्रेन आती है और उसके दरवाजे खुलते हैं। अंदर कोई नहीं है, फिर भी कोई अरविंद का नाम पुकारता है। वह पीछे हट जाता है। ट्रेन चली जाती है और घड़ी फिर चलने लगती है। तभी स्टेशन के पीछे से वही आवाज़ फिर सुनाई देती है।',
      ending:'अरविंद ट्रेन में नहीं चढ़ता। ट्रेन जाने के बाद भी वही आवाज़ उसके पीछे से सुनाई देती है।',
      rules:['रुकी हुई घड़ी एक असामान्य घटना का संकेत है।'],
      clues:[{setup:'स्टेशन की घड़ी रुकी है।',payoff:'ट्रेन जाने पर घड़ी फिर चलने लगती है।'}],
      scenes:[
        {id:'SC001',title:'आखिरी ट्रेन',durationSeconds:20,event:'अरविंद सुनसान स्टेशन पर रुकी हुई घड़ी देखता है। धुंध से ट्रेन की रोशनी निकलती है और ट्रेन उसके सामने रुकती है।',purpose:'असामान्य घटना और स्थान स्थापित करना',emotion:'बेचैनी'},
        {id:'SC002',title:'किसने पुकारा?',durationSeconds:25,event:'ट्रेन के खाली डिब्बे से अरविंद अपना नाम सुनता है। वह पीछे हटता है। ट्रेन जाती है, लेकिन आवाज़ उसके पीछे से फिर आती है।',purpose:'खतरे का खुलासा और अंतिम डर',emotion:'भय'},
      ],
    },
    characters:[{id:'CHAR001',name:'अरविंद मिश्रा',role:'Ordinary North Indian commuter',age:'32-year-old adult man',appearance:'Oval face, slightly angular jaw, tired dark brown eyes, light even stubble, small mole under right cheekbone, average lean build',clothing:'Charcoal zip-front winter jacket over grey sweater, dark navy jeans, worn brown shoes, olive canvas backpack',hairstyle:'Short black hair, left side part',skinTone:'Warm medium-brown',personality:'Reserved, observant, frightened but restrained',voice:'Natural conversational Hindi, restrained anxiety',voiceModel:'hi_IN-pratham-medium',expressions:['Neutral','Fear'],poses:['Standing','Facing away']}],
    environments:[{id:'ENV001',name:'Abandoned Indian railway platform at midnight',description:'Long empty concrete platform, old steel canopy, wet platform edge, railway tracks, antique station clock, dark empty ticket office',lighting:'Dim sodium-orange lamps against cool indigo fog',palette:'Indigo, charcoal, amber',timeOfDay:'Midnight',props:['Antique station clock','Steel canopy','Empty train'],continuity:'Same canopy, platform edge and lights; retain night lighting and wet ground'}],
    screenplay:[],shots:[],
  });
  type PilotShot={duration:number;cast:boolean;framing:'wide'|'medium'|'close-up'|'detail'|'over-the-shoulder';camera:'static'|'slow-push'|'slow-pull'|'pan-left'|'pan-right';action:string;prompt:string;spoken:string;emotion:string;engine?:'ltx';cue?:'wind'|'clock-tick'|'electrical-hum'|'footstep'};
  const scenes:PilotShot[][]=[
    [
      {duration:5,cast:false,framing:'wide',camera:'slow-push',action:'Reveal the isolated platform in the fog',prompt:'Empty Indian railway platform at midnight, wet concrete and distant orange lamps receding into fog, no people',spoken:'रात के बारह बज चुके थे। स्टेशन पर अरविंद के अलावा कोई नहीं था।',emotion:'isolation',cue:'wind'},
      {duration:5,cast:false,framing:'detail',camera:'static',action:'Isolate stopped station clock',prompt:'Close detail of the antique wall clock beneath the steel canopy, hands pointing at twelve, fog behind',spoken:'उसने घड़ी देखी। उसकी सुइयाँ बारह पर रुकी थीं।',emotion:'unease'},
      {duration:5,cast:false,framing:'wide',camera:'static',action:'Distant train headlight materializes behind fog',prompt:'Low trackside wide shot, one distant train headlight emerging from blue mist, no people',spoken:'तभी दूर धुंध में एक रोशनी दिखाई दी।',emotion:'anticipation',engine:'ltx',cue:'electrical-hum'},
      {duration:5,cast:true,framing:'medium',camera:'slow-push',action:'Arvind watches the approaching train, arms relaxed',prompt:'Single man in charcoal jacket from waist up, looking offscreen toward approaching train, restrained worry, platform lights behind',spoken:'अरविंद ने राहत की साँस ली। उसे लगा, आखिरी ट्रेन आ गई है।',emotion:'uncertain'},
    ],
    [
      {duration:5,cast:false,framing:'wide',camera:'pan-right',action:'Reveal open doors and empty carriage',prompt:'Side view of a stationary old passenger train beside the wet platform, one open door, vacant dim interior, no people',spoken:'ट्रेन उसके सामने रुकी। दरवाजा खुला, लेकिन अंदर कोई नहीं था।',emotion:'suspense'},
      {duration:6,cast:true,framing:'close-up',camera:'static',action:'Arvind freezes and listens to his name',prompt:'Tight head-and-shoulders portrait, Arvind looking toward train with startled eyes, hands outside frame, blue fog and amber light',spoken:'अचानक डिब्बे के अंदर से किसी ने उसका नाम पुकारा।',emotion:'fear'},
      {duration:7,cast:false,framing:'detail',camera:'slow-pull',action:'Clock resumes after the train has gone',prompt:'Detail of the same station clock and bare dark track beyond the canopy, empty platform, train absent',spoken:'वह पीछे हट गया। ट्रेन चली गई। घड़ी फिर चलने लगी।',emotion:'temporary relief',cue:'clock-tick'},
      {duration:7,cast:true,framing:'over-the-shoulder',camera:'static',action:'Arvind faces the empty ticket office behind him',prompt:'Rear shoulder of one man in charcoal jacket at frame edge, dark empty ticket office beyond, no other people',spoken:'तभी उसके ठीक पीछे से वही आवाज़ फिर आई। इस बार ट्रेन वहाँ नहीं थी।',emotion:'dread'},
    ],
  ];
  for(const [i,group] of scenes.entries()){
    const sceneId=content.story!.scenes[i].id;
    content.screenplay!.push({sceneId,environmentIds:['ENV001'],characterIds:['CHAR001'],narration:group.map(s=>s.spoken).join(' '),dialogues:[],action:content.story!.scenes[i].event,continuity:'Arvind retains the same clothing; the station remains at midnight.'});
    content.shots!.push({sceneId,shots:group.map((s,index)=>({id:sceneId+'-SH'+String(index+1).padStart(2,'0'),durationSeconds:s.duration,environmentId:'ENV001',characterIds:s.cast?['CHAR001']:[],framing:s.framing,characterView:'auto',camera:s.camera,action:s.action,emotion:s.emotion,imagePrompt:s.prompt,motionPrompt:s.engine?'Very slow gentle headlight advance; keep tracks and structures stable, no bodies or deformation.':'Restrained camera-only movement; keep the image stable.',narration:s.spoken,soundCues:s.cue?[{description:s.cue,offsetSeconds:0,effect:s.cue}]:[],continuity:'Same railway platform at midnight; maintain lighting and wardrobe',engine:s.engine??'still-motion'}))});
  }
  const checked=ContentSchema.parse(content);
  for(const stage of STAGES){validateStage(stage,checked,brief,true);requireCreativeQuality(checked,brief,stage);}
  return {brief,content:checked};
}
