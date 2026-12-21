import React from 'react';
import type {TemplateShot as Shot} from '../common/template-story';

const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const clamp=(x:number)=>Math.max(0,Math.min(1,x));
const ease=(x:number)=>x*x*(3-2*x);
const Rabbit=({x,y,hop=0,look=0}:{x:number;y:number;hop?:number;look?:number})=><g transform={`translate(${x},${y-hop})`}>
  <ellipse cy="9" rx="32" ry="7" fill="#132e29" opacity=".16"/>
  <g stroke="#563a35" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
    <ellipse cx="-13" cy="-75" rx="10" ry="32" transform="rotate(-13 -13 -75)" fill="#f9ead2"/>
    <ellipse cx="10" cy="-76" rx="10" ry="31" transform="rotate(13 10 -76)" fill="#f9ead2"/>
    <ellipse cx="-13" cy="-76" rx="4.5" ry="23" transform="rotate(-13 -13 -76)" fill="#e5a4ab" stroke="none"/>
    <ellipse cx="10" cy="-76" rx="4.5" ry="23" transform="rotate(13 10 -76)" fill="#e5a4ab" stroke="none"/>
    <ellipse cx="0" cy="-19" rx="23" ry="29" fill="#e9d5ba"/>
    <circle cx="-22" cy="-18" r="9" fill="#f9ead2"/>
    <ellipse cx="-12" cy="1" rx="12" ry="7" fill="#f9ead2"/>
    <ellipse cx="13" cy="1" rx="12" ry="7" fill="#f9ead2"/>
    <circle cx="0" cy="-54" r="29" fill="#f9ead2"/>
    <circle cx={-9+look} cy="-58" r="3.1" fill="#312821" stroke="none"/>
    <circle cx={10+look} cy="-58" r="3.1" fill="#312821" stroke="none"/>
    <path d="M-4 -47Q0 -42 4 -47" fill="none"/>
    <ellipse cx="-17" cy="-48" rx="5" ry="2.5" fill="#e6a1a6" stroke="none"/>
    <ellipse cx="17" cy="-48" rx="5" ry="2.5" fill="#e6a1a6" stroke="none"/>
    <path d="M-23 -27Q-6 -13 21 -27L19 -19Q0 -7 -20 -19Z" fill="#317d76"/>
  </g>
</g>;
const Fox=({x,y,hop=0}:{x:number;y:number;hop?:number})=><g transform={`translate(${x},${y-hop})`}>
  <ellipse cy="10" rx="30" ry="7" fill="#132e29" opacity=".16"/>
  <g stroke="#633b32" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 -4Q55 2 67 -20Q76 -41 58 -46Q55 -25 33 -29Z" fill="#c96543"/>
    <path d="M58 -46Q79 -43 66 -19L54 -21Q61 -35 58 -46Z" fill="#f6e9cc"/>
    <ellipse cy="-20" rx="24" ry="28" fill="#c96543"/>
    <ellipse cy="-16" rx="14" ry="18" fill="#f6e9cc" stroke="none"/>
    <ellipse cx="-12" cy="2" rx="11" ry="7" fill="#9f4838"/>
    <ellipse cx="13" cy="2" rx="11" ry="7" fill="#9f4838"/>
    <path d="M-26 -61L-30 -98L-4 -74M25 -61L28 -98L4 -74" fill="#c96543"/>
    <path d="M-24 -76L-26 -88L-15 -76M23 -76L24 -88L14 -76" fill="#f6d8be"/>
    <path d="M-31 -61Q-28 -83 0 -80Q28 -83 31 -61L23 -46L0 -34L-23 -46Z" fill="#d57848"/>
    <path d="M-30 -57Q-16 -61 0 -42Q16 -61 30 -57L22 -45L0 -35L-22 -45Z" fill="#f6e9cc" stroke="none"/>
    <circle cx="-10" cy="-63" r="3" fill="#312821" stroke="none"/><circle cx="10" cy="-63" r="3" fill="#312821" stroke="none"/>
    <path d="M-5 -44Q0 -39 5 -44Z" fill="#4c342c"/>
    <path d="M-17 -30Q0 -19 17 -30" stroke="#3e7287" strokeWidth="8"/>
  </g>
</g>;
const Prop=({type,x,y,scale=1}:{type:Shot['prop'];x:number;y:number;scale?:number})=><g transform={`translate(${x},${y}) scale(${scale})`} stroke="#855439" strokeWidth="2" strokeLinejoin="round">
  {type==='apple'?<><path d="M0 -17C-31 -29 -35 8 -12 16Q0 22 12 16C35 8 31 -29 0 -17Z" fill="#df674d"/><path d="M0 -16Q-3 -26 4 -30M2 -23Q18 -35 20 -20Q6 -17 2 -23" fill="#77a36b"/></>:type==='gift'?<><rect x="-19" y="-13" width="38" height="29" rx="4" fill="#eac178"/><rect x="-22" y="-19" width="44" height="10" rx="3" fill="#ed8c70"/><path d="M0 -19V16M0 -19Q-25 -35 -20 -23Q-14 -14 0 -19Q25 -35 20 -23Q14 -14 0 -19" fill="none" strokeWidth="4"/></>:<path d="M0 -23L7 -7L24 -5L11 7L14 23L0 14L-14 23L-11 7L-24 -5L-7 -7Z" fill="#f2ca61"/>}
</g>;
const tree=(x:number,y:number,scale:number,color:string)=><g key={x} transform={`translate(${x},${y}) scale(${scale})`}><path d="M-5 0L-2 -96L5 -96L11 0Z" fill="#735645"/><path d="M-51 -60Q-75 -117 -28 -128Q-16 -175 20 -146Q63 -149 53 -112Q86 -81 40 -66Q0 -43 -51 -60Z" fill={color}/><path d="M-32 -84Q-30 -114 -12 -119M16 -82Q36 -94 35 -116" fill="none" stroke="#fff" opacity=".16" strokeWidth="6" strokeLinecap="round"/></g>;

export const TemplateFrame:React.FC<Shot & {frame:number;durationInFrames:number}>=props=>{
  const {frame,durationInFrames}=props;
  const t=clamp(frame/Math.max(1,durationInFrames-1)),e=ease(t),wobble=Math.sin(t*Math.PI*6);
  const {setting,prop,action}=props;
  const palette=setting==='snow'?{sky:'#bbdbe4',hill:'#d4e8ec',ground:'#e6f0ef',tree:'#61968f',sun:'#f4f7ef'}:setting==='sunset'?{sky:'#f2ad8a',hill:'#d78d78',ground:'#c5aa80',tree:'#738b6b',sun:'#fff1bb'}:{sky:'#a8d0c6',hill:'#8db69a',ground:'#bad0a0',tree:'#6c997b',sun:'#f8e3a3'};
  let rx=88,fx=390,stepX=330,hop=0,foxHop=0,px=245,py=370;
  if(action==='discover'){rx=mix(34,88,e);hop=10*Math.abs(wobble);py=370+4*Math.sin(t*Math.PI*4);}
  if(action==='approach'){rx=mix(88,166,e);hop=8*Math.abs(wobble);}
  if(action==='struggle'){rx=166;hop=40*Math.sin(Math.PI*t)**2;}
  if(action==='help'){rx=166;fx=mix(350,278,e);stepX=mix(330,197,e);foxHop=3*Math.abs(wobble);}
  if(action==='share'){rx=mix(166,197,ease(clamp(t*2)));hop=mix(0,29,ease(clamp(t*2)));fx=278;stepX=197;if(t>.5){px=mix(245,237,ease((t-.5)*2));py=mix(370,434,ease((t-.5)*2));}}
  if(action==='celebrate'){rx=174;fx=279;stepX=197;px=226;py=435;hop=12*Math.abs(wobble);foxHop=12*Math.abs(wobble);}
  return <svg xmlns="http://www.w3.org/2000/svg" width="384" height="640" viewBox="0 0 384 640">
    <defs><linearGradient id="sky" x1="0%" y1="0%" x2="0%" y2="100%"><stop stopColor={palette.sky}/><stop offset="1" stopColor="#f8dfb3"/></linearGradient><linearGradient id="field" x1="0%" y1="0%" x2="0%" y2="100%"><stop stopColor={palette.ground}/><stop offset="1" stopColor={setting==='snow'?'#c5deda':'#769e74'}/></linearGradient></defs>
    <rect width="384" height="640" fill="url(#sky)"/>
    <circle cx="290" cy="106" r="42" fill={palette.sun} opacity=".9"/>
    <g opacity=".55" fill="#fff7e8" transform={`translate(${t*9},0)`}><ellipse cx="69" cy="122" rx="42" ry="11"/><ellipse cx="52" cy="113" rx="22" ry="17"/><ellipse cx="90" cy="115" rx="25" ry="16"/><ellipse cx="205" cy="186" rx="45" ry="10"/><ellipse cx="211" cy="176" rx="24" ry="18"/></g>
    <path d="M0 335Q44 224 112 269Q169 174 230 267Q298 224 384 304V640H0Z" fill={palette.hill}/>
    <path d="M0 400Q113 325 193 379Q287 321 384 377V640H0Z" fill="url(#field)"/>
    {tree(34,402,.84,palette.tree)}{tree(350,397,.98,palette.tree)}{tree(302,346,.58,palette.tree)}
    <path d="M0 528Q208 481 384 534V640H0Z" fill="#f0d7a6" opacity=".35"/>
    <g fill="#fff4d6" opacity=".7">{Array.from({length:18},(_,i)=><ellipse key={i} cx={(i*83)%377} cy={535+(i*31)%95} rx="2.7" ry="1.4"/>)}</g>
    <g stroke="#795d45" strokeWidth="2"><path d="M220 498L221 393Q244 385 265 393L266 498Z" fill="#977454"/><ellipse cx="243" cy="391" rx="28" ry="8" fill="#d4b48b"/><path d="M230 405V482M251 405V489" stroke="#bb9873"/></g>
    {(action==='help'||action==='share'||action==='celebrate')&&<g transform={`translate(${stepX},489)`} stroke="#795d45" strokeWidth="2"><rect x="-20" y="-1" width="40" height="13" rx="4" fill="#c3905f"/><path d="M-14 12V22M14 12V22" strokeWidth="5"/></g>}
    <Prop type={prop} x={px} y={py} scale={.88}/>
    <Rabbit x={rx} y={510} hop={hop} look={2}/>
    {(action==='help'||action==='share'||action==='celebrate')&&<Fox x={fx} y={510} hop={foxHop}/>}
    {(action==='discover'||action==='celebrate')&&Array.from({length:action==='celebrate'?12:4},(_,i)=>{
      const a=i*Math.PI*2/(action==='celebrate'?12:4)+t*.7,r=action==='celebrate'?40+38*t:29;
      return <g key={i} transform={`translate(${px+Math.cos(a)*r},${py+Math.sin(a)*r}) rotate(${i*30+t*90})`} opacity={.55+.45*Math.sin(Math.PI*t)}><path d="M0 -5L1.5 -1.5L5 0L1.5 1.5L0 5L-1.5 1.5L-5 0L-1.5 -1.5Z" fill="#fff2c5"/></g>
    })}
  </svg>;
};
