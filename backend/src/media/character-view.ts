import { deflateSync } from 'node:zlib';

export type CharacterDerivedView='front'|'three-quarter'|'profile'|'back'|'fear'|'anger'|'pose';
export type CharacterPoseView='front'|'back'|'pose';

export const CHARACTER_VIEW_SETTINGS:Record<CharacterDerivedView,{weight:number;endAt:number;pose?:CharacterPoseView;controlStrength?:number}>={
  front:{weight:0.55,endAt:0.75,pose:'front',controlStrength:0.9},
  'three-quarter':{weight:0.68,endAt:0.8},
  profile:{weight:0.50,endAt:0.65},
  back:{weight:0.25,endAt:0.45,pose:'back',controlStrength:0.85},
  fear:{weight:0.72,endAt:0.85},
  anger:{weight:0.70,endAt:0.85},
  pose:{weight:0.55,endAt:0.75,pose:'pose',controlStrength:0.9},
};

type Point=[number,number]|null;
type RGB=[number,number,number];
// COCO/OpenPose-18 joint order, normalized to the intended vertical production canvas.
// Anatomical right/left swap screen positions between front and rear.
// These are original schematic conditioning maps, not images of the cast.
const POSES:Record<CharacterPoseView,Point[]>={
  front:[[.50,.125],[.50,.205],[.39,.235],[.34,.365],[.32,.48],[.61,.235],[.66,.365],[.68,.48],[.445,.48],[.43,.685],[.42,.895],[.555,.48],[.57,.685],[.58,.895],[.48,.113],[.52,.113],[.45,.126],[.55,.126]],
  back:[null,[.50,.205],[.61,.235],[.66,.365],[.68,.48],[.39,.235],[.34,.365],[.32,.48],[.555,.48],[.57,.685],[.58,.895],[.445,.48],[.43,.685],[.42,.895],null,null,null,null],
  pose:[[.46,.155],[.47,.235],[.36,.26],[.32,.40],[.42,.52],[.59,.257],[.65,.40],[.60,.53],[.42,.51],[.56,.64],[.52,.855],[.54,.51],[.72,.62],[.72,.85],[.445,.143],[.48,.143],[.415,.158],[.505,.158]],
};
const LIMBS:Array<[number,number]>=[[1,2],[1,5],[2,3],[3,4],[5,6],[6,7],[1,8],[8,9],[9,10],[1,11],[11,12],[12,13],[1,0],[0,14],[14,16],[0,15],[15,17],[2,16],[5,17]];
const COLORS:RGB[]=[[255,0,0],[255,85,0],[255,170,0],[255,255,0],[170,255,0],[85,255,0],[0,255,0],[0,255,85],[0,255,170],[0,255,255],[0,170,255],[0,85,255],[0,0,255],[85,0,255],[170,0,255],[255,0,255],[255,0,170],[255,0,85]];
function crc32(data:Buffer){let crc=0xffffffff;for(const byte of data){crc^=byte;for(let n=0;n<8;n++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
function chunk(type:string,data:Buffer){const name=Buffer.from(type),payload=Buffer.concat([name,data]);const len=Buffer.alloc(4),checksum=Buffer.alloc(4);len.writeUInt32BE(data.length);checksum.writeUInt32BE(crc32(payload));return Buffer.concat([len,payload,checksum]);}

/** A valid RGB pose-conditioning PNG at exactly the sampler canvas size. */
export function characterPosePng(view:CharacterPoseView,width:number,height:number):Buffer{
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<64||height<64||width>1024||height>1536)throw new Error('Unsupported character pose canvas');
  const p=POSES[view].map(j=>j?[Math.round(j[0]*width),Math.round(j[1]*height)] as [number,number]:null);
  const raster=Buffer.alloc(height*(1+width*3)),stride=1+width*3,radius=Math.max(3,Math.round(width/128));
  function dot(x:number,y:number,r:number,color:RGB){
    for(let yy=Math.max(0,y-r);yy<=Math.min(height-1,y+r);yy++)for(let xx=Math.max(0,x-r);xx<=Math.min(width-1,x+r);xx++){
      if((xx-x)**2+(yy-y)**2>r*r)continue;const i=yy*stride+1+xx*3;raster[i]=color[0];raster[i+1]=color[1];raster[i+2]=color[2];
    }
  }
  LIMBS.forEach(([a,b],i)=>{const start=p[a],end=p[b];if(!start||!end)return;const n=Math.max(Math.abs(end[0]-start[0]),Math.abs(end[1]-start[1]),1);const color=COLORS[i%COLORS.length].map(v=>Math.round(v*.65)) as RGB;for(let k=0;k<=n;k++)dot(Math.round(start[0]+(end[0]-start[0])*k/n),Math.round(start[1]+(end[1]-start[1])*k/n),radius,color);});
  p.forEach((j,i)=>{if(j)dot(j[0],j[1],radius+1,COLORS[i%COLORS.length]);});
  const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raster)),chunk('IEND',Buffer.alloc(0))]);
}
