import { deflateSync } from 'node:zlib';

export type CharacterDerivedView='front'|'three-quarter'|'profile'|'back'|'fear'|'anger'|'pose';
export type CharacterPoseView=CharacterDerivedView|'side-full';
export type LayeredPoseView='front'|'side-full'|'back'|'pose';

export const CHARACTER_VIEW_SETTINGS:Record<CharacterDerivedView,{weight:number;endAt:number;pose?:CharacterPoseView;controlStrength?:number}>={
  front:{weight:0.55,endAt:0.75,pose:'front',controlStrength:0.9},
  'three-quarter':{weight:0.56,endAt:0.65,pose:'three-quarter',controlStrength:.75},
  profile:{weight:0.40,endAt:0.55,pose:'profile',controlStrength:.85},
  back:{weight:0.25,endAt:0.45,pose:'back',controlStrength:0.85},
  fear:{weight:0.55,endAt:0.65,pose:'fear',controlStrength:.65},
  anger:{weight:0.55,endAt:0.65,pose:'anger',controlStrength:.65},
  pose:{weight:0.55,endAt:0.75,pose:'pose',controlStrength:0.9},
};

type Point=[number,number]|null;
type RGB=[number,number,number];
// COCO/OpenPose-18 joint order, normalized to the intended vertical production canvas.
// Anatomical right/left swap screen positions between front and rear.
// These are original schematic conditioning maps, not images of the cast.
const portrait=(nose:Point,rightEye:Point,leftEye:Point,rightEar:Point,leftEar:Point,shoulderRight:Point,shoulderLeft:Point):Point[]=>[nose,[.50,.58],shoulderRight,null,null,shoulderLeft,null,null,null,null,null,null,null,null,rightEye,leftEye,rightEar,leftEar];
const POSES:Record<CharacterPoseView,Point[]>={
  'three-quarter':portrait([.42,.35],[.40,.28],[.52,.28],null,[.63,.35],[.27,.65],[.78,.62]),
  profile:portrait([.33,.36],null,[.46,.28],null,[.63,.36],[.40,.65],[.69,.65]),
  fear:portrait([.50,.35],[.40,.28],[.60,.28],[.29,.35],[.71,.35],[.18,.66],[.82,.66]),
  anger:portrait([.50,.35],[.40,.29],[.60,.29],[.29,.35],[.71,.35],[.18,.66],[.82,.66]),
  front:[[.50,.125],[.50,.205],[.39,.235],[.34,.365],[.32,.48],[.61,.235],[.66,.365],[.68,.48],[.445,.48],[.43,.685],[.42,.895],[.555,.48],[.57,.685],[.58,.895],[.48,.113],[.52,.113],[.45,.126],[.55,.126]],
  'side-full':[[.43,.125],[.50,.205],[.48,.235],[.47,.365],[.46,.48],[.54,.235],[.56,.36],[.57,.48],[.49,.48],[.48,.685],[.47,.895],[.53,.48],[.55,.685],[.55,.895],[.47,.113],null,[.53,.126],null],
  back:[null,[.50,.205],[.61,.235],[.66,.365],[.68,.48],[.39,.235],[.34,.365],[.32,.48],[.555,.48],[.57,.685],[.58,.895],[.445,.48],[.43,.685],[.42,.895],null,null,null,null],
  pose:[[.46,.155],[.47,.235],[.36,.26],[.32,.40],[.42,.52],[.59,.257],[.65,.40],[.60,.53],[.42,.51],[.56,.64],[.52,.855],[.54,.51],[.72,.62],[.72,.85],[.445,.143],[.48,.143],[.415,.158],[.505,.158]],
};
const LIMBS:Array<[number,number]>=[[1,2],[1,5],[2,3],[3,4],[5,6],[6,7],[1,8],[8,9],[9,10],[1,11],[11,12],[12,13],[1,0],[0,14],[14,16],[0,15],[15,17],[2,16],[5,17]];
const COLORS:RGB[]=[[255,0,0],[255,85,0],[255,170,0],[255,255,0],[170,255,0],[85,255,0],[0,255,0],[0,255,85],[0,255,170],[0,255,255],[0,170,255],[0,85,255],[0,0,255],[85,0,255],[170,0,255],[255,0,255],[255,0,170],[255,0,85]];
function crc32(data:Buffer){let crc=0xffffffff;for(const byte of data){crc^=byte;for(let n=0;n<8;n++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function chunk(type:string,data:Buffer){const name=Buffer.from(type),payload=Buffer.concat([name,data]);const len=Buffer.alloc(4),checksum=Buffer.alloc(4);len.writeUInt32BE(data.length);checksum.writeUInt32BE(crc32(payload));return Buffer.concat([len,payload,checksum]);}

/** A valid RGB pose-conditioning PNG at exactly the sampler canvas size. */
export function characterPosePng(view:CharacterPoseView,width:number,height:number,scale=1):Buffer{
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<64||height<64||width>1024||height>1536)throw new Error('Unsupported character pose canvas');
  if(!Number.isFinite(scale)||scale<.7||scale>1)throw new Error('Unsupported pose scale');
  const p=POSES[view].map(j=>j?[Math.round((.5+(j[0]-.5)*scale)*width),Math.round((.5+(j[1]-.5)*scale)*height)] as [number,number]:null);
  const raster=Buffer.alloc(height*(1+width*3)),stride=1+width*3,radius=Math.max(3,Math.round(width/128));
  function dot(x:number,y:number,r:number,color:RGB){
    for(let yy=Math.max(0,y-r);yy<=Math.min(height-1,y+r);yy++)for(let xx=Math.max(0,x-r);xx<=Math.min(width-1,x+r);xx++){
      if((xx-x)**2+(yy-y)**2>r*r)continue;const i=yy*stride+1+xx*3;raster[i]=color[0];raster[i+1]=color[1];raster[i+2]=color[2];
    }
  }
  LIMBS.forEach(([a,b],i)=>{const start=p[a],end=p[b];if(!start||!end)return;const n=Math.max(Math.abs(end[0]-start[0]),Math.abs(end[1]-start[1]),1);const color=COLORS[i%COLORS.length].map(v=>Math.round(v*.65)) as RGB;for(let k=0;k<=n;k++)dot(Math.round(start[0]+(end[0]-start[0])*k/n),Math.round(start[1]+(end[1]-start[1])*k/n),radius,color);});
  p.forEach((j,i)=>{if(j)dot(j[0],j[1],radius+1,COLORS[i%COLORS.length]);});
  // Standard open-pose face landmark dots (schematic, not a face reconstruction).
  // Use normalized close-up landmarks for fear/anger; body joints remain the conditioning map.
  if(view==='fear'||view==='anger'){
    const faceDot=(x:number,y:number)=>dot(Math.round(x*width),Math.round(y*height),Math.max(1,Math.round(width/260)),[255,255,255]);
    const ellipse=(cx:number,cy:number,rx:number,ry:number,count:number)=>{for(let i=0;i<count;i++){const t=2*Math.PI*i/count;faceDot(cx+rx*Math.cos(t),cy+ry*Math.sin(t));}};
    for(let i=0;i<17;i++){const t=Math.PI*i/16;faceDot(.5+.22*Math.cos(t),.32+.20*Math.sin(t));}
    for(let i=0;i<5;i++){const x=i/4;faceDot(.34+.12*x,.22+(view==='anger' ? .025*x : -.025*x));faceDot(.66-.12*x,.22+(view==='anger' ? .025*x : -.025*x));}
    ellipse(.40,.28,.062,view==='fear' ? .033 : .015,6);ellipse(.60,.28,.062,view==='fear' ? .033 : .015,6);
    for(let i=0;i<4;i++)faceDot(.50,.29+i*.026);
    for(let i=0;i<5;i++)faceDot(.46+i*.02,.38-.008*Math.abs(i-2));
    ellipse(.50,.44,.085,view==='fear' ? .037 : .009,12);ellipse(.50,.44,.055,view==='fear' ? .021 : .004,8);
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raster)),chunk('IEND',Buffer.alloc(0))]);
}
