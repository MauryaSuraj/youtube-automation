import { Component } from '@angular/core';
@Component({standalone:true,template:`<div class="page"><header><p>COMING IN NEXT PHASE</p><h1>Publishing</h1></header><div class="card">YouTube publishing is not implemented in this phase.</div></div>`,styles:[`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px}.card{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}`]})
export class PublishingPageComponent{}
@Component({standalone:true,template:`<div class="page"><header><p>COMING IN NEXT PHASE</p><h1>Analytics</h1></header><div class="card">YouTube analytics will be added after publishing integration.</div></div>`,styles:[`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px}.card{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}`]})
export class AnalyticsPageComponent{}
@Component({standalone:true,template:`<div class="page"><header><p>SYSTEM</p><h1>Settings</h1></header><div class="card">Configure environment variables in Docker Compose and .env.</div></div>`,styles:[`.page{padding:28px 32px}.page header p{color:#929bab;font-size:10px}.card{background:#fff;border:1px solid #e7ebf2;border-radius:10px;padding:18px}`]})
export class SettingsPageComponent{}
