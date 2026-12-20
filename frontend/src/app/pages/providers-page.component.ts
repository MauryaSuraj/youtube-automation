import { Component, inject, OnInit, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
@Component({standalone:true,template:`<div class="page"><header><p>AI INFRASTRUCTURE</p><h1>Models & Providers</h1></header><div class="grid"><article><strong>Ollama</strong><small>Installed text models</small>@for(model of models();track model.name){<small>{{model.name}}{{model.isDefault?' · default':''}}</small>}@empty{<small>No models available.</small>}@if(error()){<small role="alert">{{error()}}</small>}</article><article><strong>ComfyUI</strong><small>Image generation</small></article><article><strong>eSpeak NG</strong><small>CPU voice generation</small></article></div></div>`,styles:[`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.grid article{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:16px}.grid strong,.grid small{display:block}.grid small{color:#738096;margin-top:5px}`]})
export class ProvidersPageComponent {
  private readonly http = inject(HttpClient);
  readonly models = signal<Array<{name:string;isDefault:boolean}>>([]);
  readonly error = signal('');
  constructor(){this.http.get<Array<{name:string;isDefault:boolean}>>('http://localhost:3000/api/v1/ai/models',{withCredentials:true}).subscribe({next:models=>this.models.set(models),error:()=>this.error.set('Could not load installed models.')});}
}
