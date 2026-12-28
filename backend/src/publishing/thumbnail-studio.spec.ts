import {composeThumbnail,ThumbnailDesignSchema} from './thumbnail-studio';
import {execFileSync} from 'node:child_process';
import {promises as fs} from 'node:fs';
import {tmpdir} from 'node:os';
import * as path from 'node:path';
describe('original thumbnail studio',()=>{
  it('renders deterministic distinct variants from the project frame with Hindi headlines',async()=>{
    const dir=await fs.mkdtemp(path.join(tmpdir(),'thumb-test-'));
    try{
      const file=path.join(dir,'frame.jpg');
      execFileSync('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=teal:s=640x360','-frames:v','1','-threads','1',file]);
      const frame=await fs.readFile(file);
      const d={layout:'left',headline:'प्लेटफॉर्म नंबर 0',accent:'amber'};
      const a=await composeThumbnail(frame,d),b=await composeThumbnail(frame,d),c=await composeThumbnail(frame,{...d,layout:'right'});
      expect(a.sourceSha256).toBe(c.sourceSha256);expect(a.imageSha256).toBe(b.imageSha256);expect(a.imageSha256).not.toBe(c.imageSha256);
      expect(a.bytes.length).toBeLessThan(2*1024*1024);
      const result=path.join(dir,'variant.jpg');await fs.writeFile(result,a.bytes);
      const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_entries','stream=width,height','-of','json',result]).toString());
      expect(probe.streams[0]).toMatchObject({width:1280,height:720});
    }finally{await fs.rm(dir,{recursive:true,force:true});}
  },30000);
  it('rejects unsafe inputs and oversized text',()=>{expect(ThumbnailDesignSchema.safeParse({layout:'../file',headline:'x',accent:'red'}).success).toBe(false);expect(ThumbnailDesignSchema.safeParse({layout:'left',headline:'x'.repeat(65),accent:'red'}).success).toBe(false);});
});
