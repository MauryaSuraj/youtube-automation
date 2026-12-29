import { Component, Input } from '@angular/core';
export interface ResearchStrategy {
  researchRunId:string;ideaTitle:string;hook:string;audienceReason:string;thumbnailDirection:string;keywords:string[];themes:string[];
  strategyStatus:'matched'|'unmatched'|'editorial-only';editorialScore:number;evidenceFit:number|null;rankingScore:number;
  sources:{title:string;url:string;sourceType:string;observedAt:string|null;publishedAt:string|null;views:string|null;meanViewsPerDay:number|null;durationSeconds:number|null;matchTerms:string[];averageViewDuration:number|null;averageViewPercentage:number|null;ctrPercent:number|null;observedViewChange:number|null}[];
}
@Component({selector:'research-strategy',standalone:true,template:`
@if(strategy;as s){<details [open]="expanded"><summary>{{s.strategyStatus==='matched'?'Evidence-linked strategy':s.strategyStatus==='unmatched'?'No specific evidence match':'Editorial strategy'}} · {{s.rankingScore}} / 100</summary>
  <p>Creative estimate: {{s.editorialScore}} · Evidence fit: {{s.evidenceFit??'Not available'}}. Ranking is not expected views.</p>
  @if(s.hook){<p><strong>Opening hook:</strong> {{s.hook}}</p>}
  @if(s.audienceReason){<p><strong>Audience reason (estimate):</strong> {{s.audienceReason}}</p>}
  @if(s.thumbnailDirection){<p><strong>Thumbnail direction:</strong> {{s.thumbnailDirection}}</p>}
  @if(s.themes.length){<p><strong>Topics:</strong> {{s.themes.join(', ')}}</p>}
  @for(source of s.sources;track source.url){<div class="source"><a [href]="source.url" target="_blank" rel="noopener noreferrer">{{source.title}}</a><small>Matched: {{source.matchTerms.join(', ')}} · {{source.sourceType.replaceAll('-',' ')}}</small>
    <small>Views: {{source.views??'Unavailable'}} · Published: {{source.publishedAt?.slice(0,10)??'Unavailable'}} · Observed: {{source.observedAt?.slice(0,10)??'Unavailable'}}</small>
    @if(source.meanViewsPerDay!==null){<small>Average views/day since upload: {{source.meanViewsPerDay}} (not current growth)</small>}
    @if(source.averageViewDuration!==null){<small>Own-channel average watch: {{source.averageViewDuration}}s</small>}
  </div>}@empty{<p>There is no verified video with a specific theme or keyword match. This idea is based on editorial judgment.</p>}
  <small>Original production direction, not permission to copy a competitor or a guarantee of performance.</small>
</details>}
`,styles:[`details{background:#f8fafc;border:1px solid #dbe4ee;padding:10px;border-radius:8px;margin:8px 0}summary{font-weight:650;cursor:pointer;font-size:13px;color:#39456b}p,small{font-size:12px;color:#526078;line-height:1.5}.source{padding:8px 0;border-top:1px solid #e1e6ed}.source a,.source small{display:block;overflow-wrap:anywhere}.source a{font-size:13px;color:#5146be}`]})
export class ResearchStrategyComponent {
 @Input() strategy:ResearchStrategy|null|undefined;
 @Input() expanded=false;
}
