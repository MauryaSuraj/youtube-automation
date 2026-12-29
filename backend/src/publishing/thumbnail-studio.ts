import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {promises as fs} from 'node:fs';
import {tmpdir} from 'node:os';
import * as path from 'node:path';
import {z} from 'zod';
const exec=promisify(execFile);
export const ThumbnailDesignSchema=z.object({
  layout:z.enum(['left','right','bottom']),
  headline:z.string().trim().min(1).max(64).refine(v=>!/[\u0000-\u0009\u000b-\u001f\u007f]/u.test(v)&&v.split('\n').length<=2,'Use one or two readable lines'),
  accent:z.enum(['white','amber','red']),
}).strict();
export const ThumbnailApprovalSchema=z.object({design:ThumbnailDesignSchema,previewSha256:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const SavedThumbnailSchema=z.object({design:ThumbnailDesignSchema,renderProjectId:z.string(),sourceSha256:z.string().regex(/^[a-f0-9]{64}$/),imageSha256:z.string().regex(/^[a-f0-9]{64}$/),approvedAt:z.string()}).strict();
export type ThumbnailDesign=z.infer<typeof ThumbnailDesignSchema>;
const digest=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
const safeText=(s:string)=>s.replace(/\\/g,'＼').replace(/\{/g,'｛').replace(/\}/g,'｝').replace(/\n/g,'\\N');
/** Make an original layout from the project's own approved frame, never from competitor artwork.
 * libass shapes Devanagari through the same font stack used for the video captions. */
export async function composeThumbnail(frame:Buffer,input:unknown){
  const d=ThumbnailDesignSchema.parse(input);
  if(frame.length>12*1024*1024||frame[0]!==255||frame[1]!==216||frame[2]!==255)throw new Error('Invalid approved JPEG frame');
  const dir=await fs.mkdtemp(path.join(tmpdir(),'creator-thumb-'));
  try{
    await fs.writeFile(path.join(dir,'frame.jpg'),frame);
    const bottom=d.layout==='bottom',left=d.layout==='left';
    const accent={white:'&H00FFFFFF',amber:'&H0038D4FF',red:'&H006B6BFF'}[d.accent];
    const alignment=bottom?2:left?4:6,fontSize=d.headline.length>40?52:68;
    // Side layouts reserve ~50% of the shot for the headline; wrap text automatically.
    const margins=bottom?[65,65,45]:left?[52,655,42]:[655,52,42];
    const ass=['[Script Info]','ScriptType: v4.00+','PlayResX: 1280','PlayResY: 720','WrapStyle: 0','ScaledBorderAndShadow: yes','[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      ['Style: Headline','Noto Sans Devanagari',fontSize,accent,accent,'&H00101010','&H80000000',-1,0,0,0,100,100,0,0,1,3,2,alignment,...margins,1].join(','),
      '[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text','Dialogue: 0,0:00:00.00,0:00:02.00,Headline,,0,0,0,,'+safeText(d.headline),''].join('\n');
    await fs.writeFile(path.join(dir,'headline.ass'),ass);
    const panel=bottom?'x=0:y=464:w=1280:h=256':left?'x=0:y=0:w=640:h=720':'x=640:y=0:w=640:h=720';
    await exec('ffmpeg',['-hide_banner','-nostdin','-v','error','-y','-threads','1','-protocol_whitelist','file,pipe','-i','frame.jpg','-filter_threads','1','-vf','scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1,drawbox='+panel+':color=0x111827@0.78:t=fill,ass=headline.ass','-frames:v','1','-threads','1','-q:v','3','thumbnail.jpg'],{cwd:dir,timeout:30000,maxBuffer:65536});
    const bytes=await fs.readFile(path.join(dir,'thumbnail.jpg'));
    if(!bytes.length||bytes.length>2*1024*1024)throw new Error('Thumbnail exceeds the upload limit');
    return {bytes,sourceSha256:digest(frame),imageSha256:digest(bytes)};
  }finally{await fs.rm(dir,{recursive:true,force:true})}
}
