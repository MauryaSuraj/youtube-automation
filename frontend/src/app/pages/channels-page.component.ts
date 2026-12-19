import { Component, inject, OnInit, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ChannelContextService } from '../channel-context.service';

interface Channel { id:string;name:string;language:string;niche:string|null;status:'ACTIVE'|'PAUSED'|'ARCHIVED' }

@Component({
  standalone:true,
  imports:[ReactiveFormsModule],
  template:`<div class="page"><header><p>CHANNEL MANAGEMENT</p><h1>My Channels</h1></header>
    <form [formGroup]="form" (ngSubmit)="create()"><input formControlName="name" placeholder="Channel name"><input formControlName="language" placeholder="Language"><input formControlName="niche" placeholder="Niche"><button [disabled]="form.invalid">Create channel</button></form>
    <div class="grid">@for(c of channels();track c.id){<article [class.selected]="context.selectedChannelId()===c.id"><button (click)="context.selectChannel(c.id)"><strong>{{c.name}}</strong><small>{{c.language}} · {{c.niche||'No niche'}}</small></button><span>{{c.status}}</span></article>}@empty{<div class="empty">No channels</div>}</div>
  </div>`,
  styles:[`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px;letter-spacing:1.4px;font-weight:800;margin:0 0 5px}h1{margin:0 0 20px}
  form{display:grid;grid-template-columns:2fr 1fr 1.5fr auto;gap:8px;margin-bottom:14px}input,button{padding:10px;border:1px solid #e7ebf2;border-radius:8px}button{border:0;background:#6558dc;color:#fff}
  .grid{display:grid;gap:8px}.grid article{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:12px;display:flex;justify-content:space-between}
  .grid article.selected{border-color:#8d84e8}.grid article button{background:transparent;border:0;text-align:left;color:inherit}.grid strong,.grid small{display:block}.grid small{color:#738096;margin-top:4px}.grid span{font-size:10px;color:#738096}`],
})
export class ChannelsPageComponent implements OnInit {
  private http=inject(HttpClient); private fb=inject(FormBuilder); readonly context=inject(ChannelContextService);
  readonly channels=signal<Channel[]>([]);
  readonly form=this.fb.nonNullable.group({name:['',[Validators.required]],language:['en',[Validators.required]],niche:['']});
  ngOnInit(){this.load()}
  load(){this.http.get<Channel[]>('http://localhost:3000/api/v1/channels',{withCredentials:true}).subscribe(v=>{this.channels.set(v);this.context.setChannels(v)})}
  create(){const t=this.context.csrfToken();this.http.post<Channel>('http://localhost:3000/api/v1/channels',this.form.getRawValue(),{withCredentials:true,headers:new HttpHeaders({'X-CSRF-Token':t})}).subscribe(()=>{this.form.reset({name:'',language:'en',niche:''});this.load()})}
}
