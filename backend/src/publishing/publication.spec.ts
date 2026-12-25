import { encryptSecret,decryptSecret } from './secret-box';
import { fallbackSeo, PublishRequestSchema, SeoSchema } from './publication.schema';
import { nextUploadOffset, validateUploadLocation } from './resumable-upload';
describe('publication contracts',()=>{
  const prior=process.env.YOUTUBE_TOKEN_KEY;
  beforeEach(()=>{process.env.YOUTUBE_TOKEN_KEY='21'.repeat(32);});
  afterEach(()=>{if(prior===undefined)delete process.env.YOUTUBE_TOKEN_KEY;else process.env.YOUTUBE_TOKEN_KEY=prior;});
  it('encrypts per-channel credentials and rejects a different context',()=>{
    const secret=encryptSecret('refresh-token','channel-a');
    expect(secret).not.toContain('refresh-token');
    expect(decryptSecret(secret,'channel-a')).toBe('refresh-token');
    expect(()=>decryptSecret(secret,'channel-b')).toThrow();
    expect(encryptSecret('refresh-token','channel-a')).not.toBe(secret);
  });
  it('requires explicit audience and future scheduling',()=>{
    expect(PublishRequestSchema.safeParse({mode:'PRIVATE',syntheticContent:true}).success).toBe(false);
    expect(PublishRequestSchema.safeParse({mode:'SCHEDULED',madeForKids:false,syntheticContent:true,publishAt:'2020-01-01T00:00:00Z'}).success).toBe(false);
    expect(PublishRequestSchema.safeParse({mode:'PRIVATE',madeForKids:false,syntheticContent:true}).success).toBe(true);
  });
  it('uses honest bounded metadata from actual script data',()=>{
    expect(SeoSchema.parse(fallbackSeo('Original कहानी','एक चिड़िया ने उड़ना सीखा।',['bird','bird'],true))).toMatchObject({tags:['bird'],categoryId:'24'});
  });
  it('constrains upload session hosts and validates resume offsets',()=>{
    expect(validateUploadLocation('https://www.googleapis.com/upload/youtube/v3/videos?upload_id=x')).toContain('upload_id=x');
    expect(()=>validateUploadLocation('https://evil.example/upload/youtube/v3/videos')).toThrow();
    expect(nextUploadOffset('bytes=0-9',100)).toBe(10);
    expect(()=>nextUploadOffset('bytes=1-9',100)).toThrow();
    expect(()=>nextUploadOffset('bytes=0-1000',100)).toThrow();
  });
});
