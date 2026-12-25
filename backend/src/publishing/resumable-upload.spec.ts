import { uploadVideo } from './resumable-upload';
import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

describe('YouTube resumable protocol (mock server)',()=>{
  const url='https://www.googleapis.com/upload/youtube/v3/videos?upload_id=example';
  let root:string, file:string;
  beforeEach(async()=>{root=await fs.mkdtemp(path.join(os.tmpdir(),'upload-test-'));file=path.join(root,'video.mp4');await fs.writeFile(file,Buffer.alloc(16));});
  afterEach(async()=>{jest.restoreAllMocks();await fs.rm(root,{recursive:true,force:true});});
  const make=()=>({file,token:'test',metadata:{title:'Original story',description:'A real story',tags:[],categoryId:'24'},madeForKids:false,syntheticContent:true,
    persistSession:jest.fn().mockResolvedValue(undefined),heartbeat:jest.fn().mockResolvedValue(undefined)});
  it('persists the session before uploading bytes',async()=>{
    const input=make();
    const mock=jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(null,{status:200,headers:{location:url}}))
      .mockImplementationOnce(async()=>{expect(input.persistSession).toHaveBeenCalledWith(url);return new Response(JSON.stringify({id:'abcdefghijk'}),{status:200});});
    await expect(uploadVideo(input)).resolves.toEqual({id:'abcdefghijk'});
    expect(mock.mock.calls[1][1]?.headers).toMatchObject({'Content-Range':'bytes 0-15/16'});
  });
  it('resumes the existing session without initiating another upload',async()=>{
    const mock=jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(null,{status:308,headers:{range:'bytes=0-7'}}))
      .mockResolvedValueOnce(new Response(JSON.stringify({id:'abcdefghijk'}),{status:200}));
    const input=make();
    await expect(uploadVideo({...input,session:url})).resolves.toEqual({id:'abcdefghijk'});
    expect(mock.mock.calls[0][0]).toBe(url);
    expect(mock.mock.calls[1][1]?.headers).toMatchObject({'Content-Range':'bytes 8-15/16'});
    expect(input.persistSession).not.toHaveBeenCalled();
  });
  it('does not start a new upload when a session expired',async()=>{
    const mock=jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response(null,{status:410}));
    await expect(uploadVideo({...make(),session:url})).rejects.toThrow('reconcile');
    expect(mock).toHaveBeenCalledTimes(1);
  });
});
