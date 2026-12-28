import {z} from 'zod';

const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>{const d=new Date(v+'T00:00:00Z');return Number.isFinite(+d)&&d.toISOString().slice(0,10)===v});
export const ManualAudienceSchema=z.object({startDate:date,endDate:date,ctrPercent:z.number().min(0).max(100).optional(),first30Percent:z.number().min(0).max(100).optional(),notes:z.string().trim().max(1500).optional()}).strict().refine(v=>v.startDate<=v.endDate&&v.endDate<=new Date().toISOString().slice(0,10),'Use an ordered historical date range');
const metric=z.number().finite().nonnegative();
export const AudienceReportSchema=z.object({source:z.literal('youtube-analytics'),observedAt:z.string(),startDate:date,endDate:date,
  averageViewDuration:metric.optional(),averageViewPercentage:metric.optional(),estimatedMinutesWatched:metric.optional(),
  retention:z.array(z.object({position:z.number().min(0).max(1),watchRatio:metric})).max(100),
  first30:z.object({seconds:metric,watchRatio:metric}).optional(),retentionUnavailable:z.boolean().optional()}).strict();
export type Report= z.infer<typeof AudienceReportSchema>;
type Table={columnHeaders?:{name:string}[];rows?:unknown[][]};
export function reportFields(table:Table){
  const row=table.rows?.[0]??[],read=(name:string)=>{const v=row[table.columnHeaders?.findIndex(h=>h.name===name)??-1];return metric.safeParse(v).success?v as number:undefined};
  return {averageViewDuration:read('averageViewDuration'),averageViewPercentage:read('averageViewPercentage'),estimatedMinutesWatched:read('estimatedMinutesWatched')};
}
export function retentionFields(table:Table,duration:number|undefined){
  const columns=table.columnHeaders??[],i=columns.findIndex(h=>h.name==='elapsedVideoTimeRatio'),j=columns.findIndex(h=>h.name==='audienceWatchRatio');
  const rows=(table.rows??[]).flatMap(row=>{
    const result=z.object({position:z.number().min(0).max(1),watchRatio:metric}).safeParse({position:row[i],watchRatio:row[j]});
    return result.success?[result.data]:[];
  }).sort((a,b)=>a.position-b.position).slice(0,100);
  const target=duration&&duration>=30?30/duration:undefined;
  const near=target!==undefined?rows.reduce<typeof rows[number]|undefined>((best,r)=>!best||Math.abs(r.position-target)<Math.abs(best.position-target)?r:best,undefined):undefined;
  return {retention:rows,...(near&&duration&&Math.abs(near.position-target!)<=.0101?{first30:{seconds:Math.round(near.position*duration*10)/10,watchRatio:near.watchRatio}}:{})};
}
export function secondsFromDuration(value:string|undefined){
  const m=/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value??'');
  return m?Number(m[1]??0)*3600+Number(m[2]??0)*60+Number(m[3]??0):undefined;
}
export function researchAudience(value:unknown){
  const source=value as {report?:unknown;manual?:unknown}|null;
  const parsed=AudienceReportSchema.safeParse(source?.report),manual=ManualAudienceSchema.safeParse(source?.manual);
  const cutoff=new Date(Date.now()-30*86400000).toISOString().slice(0,10);
  return {...(parsed.success&&parsed.data.endDate>=cutoff?{youtubeAnalytics:{startDate:parsed.data.startDate,endDate:parsed.data.endDate,averageViewDuration:parsed.data.averageViewDuration,averageViewPercentage:parsed.data.averageViewPercentage,first30:parsed.data.first30}}:{}),
    ...(manual.success&&manual.data.endDate>=cutoff?{creatorEnteredStudioMetrics:{startDate:manual.data.startDate,endDate:manual.data.endDate,ctrPercent:manual.data.ctrPercent,first30Percent:manual.data.first30Percent}}:{})};
}
