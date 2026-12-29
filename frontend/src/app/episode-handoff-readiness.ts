const requiredStages=['story','characters','environments','screenplay','shots'] as const;

type ReferenceKind='character'|'environment';
type Entity={id:string;name:string};
type HandoffPlan={
  approvedStages:string[];
  handoffScriptId:string|null;
  references:Record<string,{approved:boolean}>;
  content:{
    characters?:Entity[];
    environments?:Entity[];
    shots?:{shots:{environmentId:string;characterIds:string[];engine?:string;layers?:{characterId:string;view?:string;lipSync?:string;blink?:string}[]}[]}[];
  };
};

export type RequiredEpisodeReference={
  key:string;
  id:string;
  name:string;
  kind:ReferenceKind;
  stage:'characters'|'environments';
  status:'missing'|'review'|'approved';
};

/** Match the backend's rule: require exactly the references used by storyboard
 * shots, not every unused entry in the bibles. This is a UI preflight only;
 * server-side data, file integrity and revision validation still apply. */
export function episodeHandoffReadiness(plan:HandoffPlan|null){
  const required=new Map<string,RequiredEpisodeReference>();
  const add=(kind:ReferenceKind,id:string,view?:string)=>{
    const key=kind+':'+id+(view&&view!=='base'?':'+view:'');
    if(required.has(key)||!plan)return;
    const stage=kind==='character'?'characters':'environments';
    const name=plan.content[stage]?.find(entity=>entity.id===id)?.name??id;
    const existing=plan.references[key];
    required.set(key,{key,id,name:name+(view&&view!=='base'?' · '+view:''),kind,stage,status:!existing?'missing':existing.approved?'approved':'review'});
  };
  for(const group of plan?.content.shots??[]){
    for(const shot of group.shots){
      add('environment',shot.environmentId);
      for(const id of shot.characterIds)add('character',id);
      if(shot.engine==='layered-2d')for(const layer of shot.layers??[]){add('character',layer.characterId,layer.view);if(layer.lipSync==='amplitude')add('character',layer.characterId,'speaking');if(layer.blink==='sprite')add('character',layer.characterId,'blink');}
    }
  }
  const references=[...required.values()];
  const missing=references.filter(ref=>ref.status!=='approved');
  const stagesComplete=requiredStages.every(stage=>plan?.approvedStages.includes(stage));
  return {references,missing,stagesComplete,approvedCount:references.length-missing.length,
    canHandoff:!!plan&&!plan.handoffScriptId&&stagesComplete&&references.length>0&&missing.length===0};
}
