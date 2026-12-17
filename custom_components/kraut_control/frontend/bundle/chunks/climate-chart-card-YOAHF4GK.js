// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
import{a as rt,b as A,c as at}from"./chunk-KDFBSNMC.js";import{a as tt,b as f,c as w,e as b,f as et,g as D,h as it}from"./chunk-ZAEQCDM7.js";import{a as J,b as Q}from"./chunk-EHKR5ERT.js";var M=400,k=160,O=90,nt=300*1e3,st={"6h":6,"24h":24,"7d":168},H={vpd:"#0ea5e9",temp:"#f59e0b",rh:"#3b82f6"};function T(r){if(typeof r=="number")return Number.isFinite(r)?Math.abs(r)<1e12?r*1e3:r:null;if(typeof r=="string"){let n=r.trim();if(!n)return null;let t=Number(n);if(Number.isFinite(t))return Math.abs(t)<1e12?t*1e3:t;let i=Date.parse(n);return Number.isFinite(i)?i:null}return null}function S(r){if(typeof r=="number")return Number.isFinite(r)?r:null;if(typeof r=="string"){let n=r.trim();if(!n||n==="unknown"||n==="unavailable"||n==="none")return null;let t=Number(n);return Number.isFinite(t)?t:null}return null}function ot(r,n){if(!r||typeof r!="object")return[];let t=r[n];if(!Array.isArray(t))return[];let i=[];for(let a of t){if(!a||typeof a!="object")continue;let c=a,o="s"in c?c.s:c.state,h=S(o);if(h===null)continue;let d=c.lu??c.lc??c.last_updated??c.last_changed??null,u=T(d);u!==null&&i.push({t:u,v:h})}i.sort((a,c)=>a.t-c.t);let e=[];for(let a of i)e.length>0&&e[e.length-1].t===a.t?e[e.length-1]=a:e.push(a);return e}function ct(r,n){if(!r||typeof r!="object")return[];let t=r[n];if(!Array.isArray(t))return[];let i=[];for(let e of t){if(!e||typeof e!="object")continue;let a=e,c=T(a.start??a.end??null);if(c===null)continue;let o=S(a.mean),h=S(a.state),d=o??h;if(d===null)continue;let u={t:c,v:d},l=S(a.min),m=S(a.max);l!==null&&m!==null&&(u.min=Math.min(l,d),u.max=Math.max(m,d)),i.push(u)}return i.sort((e,a)=>e.t-a.t),i}function lt(r,n=O){if(r.length<=n*2||n<2)return[...r];let t=r[0],i=r[r.length-1],e=r.length-2,a=Math.max(1,n-1),c=e/a,o=[t];for(let h=0;h<a;h++){let d=1+Math.floor(h*c),u=Math.min(r.length-1,1+Math.floor((h+1)*c));if(d>=u)continue;let l=d,m=d;for(let p=d+1;p<u;p++)r[p].v<r[l].v&&(l=p),r[p].v>r[m].v&&(m=p);l===m?o.push(r[l]):l<m?o.push(r[l],r[m]):o.push(r[m],r[l])}return o.push(i),o}function ht(r,n,t){if(!t||n<=r)return[];if(Array.isArray(t.dark_intervals)){let u=[];for(let l of t.dark_intervals){if(!Array.isArray(l)||l.length<2)continue;let m=T(l[0]),p=T(l[1]);if(m===null||p===null||p<=m)continue;let $=Math.max(m,r),C=Math.min(p,n);C>$&&u.push({startMs:$,endMs:C})}return u.sort((l,m)=>l.startMs-m.startMs),u}let i=t.photoperiod;if(!i)return[];if(i.mode==="continuous_dark"||i.hours_on<=0)return[{startMs:r,endMs:n}];if(i.mode==="continuous_light"||i.hours_on>=24)return[];let e=864e5,a=(i.tz_offset_minutes??0)*6e4,c=(i.lights_on_minutes%1440+1440)%1440*6e4,o=Math.max(0,Math.min(24,i.hours_on))*36e5,h=Math.floor((r+a)/e)*e-a-e,d=[];for(let u=h;u<=n+e;u+=e){let l=u+c,m=l+o,p=l+e,$=Math.max(m,r),C=Math.min(p,n);C>$&&d.push({startMs:$,endMs:C})}return d}function dt(r,n,t){if(n<=r)return[];let i=[],e=r;for(let a of t){let c=Math.max(a.startMs,r),o=Math.min(a.endMs,n);o<=c||(c>e&&i.push({startMs:e,endMs:c,isDark:!1}),i.push({startMs:c,endMs:o,isDark:!0}),e=Math.max(e,o))}return e<n&&i.push({startMs:e,endMs:n,isDark:!1}),i}function mt(r,n){for(let t of n)if(r>=t.startMs&&r<=t.endMs)return!0;return!1}function Tt(r){if(!Number.isFinite(r)||r<=0)return 1;let t=10**Math.floor(Math.log10(r)),i=r/t,e=1;return i<=1?e=1:i<=2?e=2:i<=2.5?e=2.5:i<=5?e=5:e=10,e*t}function ut(r,n,t){let i=[];for(let p of n)i.push(p.v),p.min!==void 0&&i.push(p.min),p.max!==void 0&&i.push(p.max);if(t&&(r==="vpd"&&t.vpd_kpa?i.push(t.vpd_kpa[0],t.vpd_kpa[1]):r==="temp"?i.push(t.day_temp_c[0],t.day_temp_c[1],t.night_temp_c[0],t.night_temp_c[1]):r==="rh"&&i.push(t.rh_pct[0],t.rh_pct[1],t.hard_max_rh_pct)),i.length===0)return r==="vpd"?{min:.4,max:1.8,ticks:[.4,.8,1.2,1.6]}:r==="temp"?{min:18,max:28,ticks:[18,20,22,24,26,28]}:{min:40,max:80,ticks:[40,50,60,70,80]};let e=Math.min(...i),a=Math.max(...i),c=r==="vpd"?.6:r==="temp"?6:20;if(a-e<c){let p=(e+a)/2;e=p-c/2,a=p+c/2}let o=(a-e)*.12;e-=o,a+=o,r==="vpd"?e=Math.max(0,e):r==="rh"&&(e=Math.max(0,e),a=Math.min(100,a));let h=Tt((a-e)/4),d=r==="vpd"||r==="rh"?Math.max(0,Math.floor(e/h)*h):Math.floor(e/h)*h,u=r==="rh"?Math.min(100,Math.ceil(a/h)*h):Math.ceil(a/h)*h,l=[],m=r==="vpd"?2:1;for(let p=d;p<=u+h*.001;p+=h){let $=Number(p.toFixed(m));if((l.length===0||l[l.length-1]!==$)&&l.push($),l.length>8)break}return{min:l[0]??d,max:l[l.length-1]??u,ticks:l}}function pt(r,n){if(r.length===0)return-1;let t=0,i=r.length-1;for(;t<i;){let e=t+i>>1;r[e].t<n?t=e+1:i=e}if(t>0){let e=Math.abs(r[t-1].t-n),a=Math.abs(r[t].t-n);if(e<=a)return t-1}return t}function ft(r,n,t,i=!0){if(r===null||!Number.isFinite(r)||!t)return"neutral";let e=null;return n==="vpd"?e=t.vpd_kpa:n==="temp"?e=i?t.day_temp_c:t.night_temp_c:n==="rh"&&(e=t.rh_pct),e?r<e[0]?"below":r>e[1]?"above":"in_range":"neutral"}function _t(r){if(r&&typeof r=="object"&&r.code==="unknown_command")return!0;let n=D(r).toLowerCase();return n.includes("unknown command")||n.includes("unknown_command")||n.includes("recorder")}function y(r,n,t){let i=r.toFixed(t);return A(n)?i.replace(".",","):i}function L(r,n,t){return r===null||!Number.isFinite(r)?"\u2014":n==="vpd"?`${y(r,t,2)} kPa`:n==="temp"?`${y(r,t,1)} \xB0C`:`${y(r,t,0)} %`}function I(r,n,t){return n==="vpd"?`${y(r[0],t,2)}\u2013${y(r[1],t,2)} kPa`:n==="temp"?`${y(r[0],t,1)}\u2013${y(r[1],t,1)} \xB0C`:`${y(r[0],t,0)}\u2013${y(r[1],t,0)} %`}function gt(r,n,t){let i=A(t)?"de-DE":"en-GB",e=new Date(r);return n==="7d"?new Intl.DateTimeFormat(i,{weekday:"short",day:"numeric"}).format(e):new Intl.DateTimeFormat(i,{hour:"2-digit",minute:"2-digit",hour12:!1}).format(e)}function vt(r,n,t){let i=A(t)?"de-DE":"en-GB",e=new Date(r);return n==="7d"?new Intl.DateTimeFormat(i,{weekday:"short",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hour12:!1}).format(e):new Intl.DateTimeFormat(i,{hour:"2-digit",minute:"2-digit",hour12:!1}).format(e)}var xt=tt` ha-card{padding: 12px 14px 14px;color: var(--primary-text-color)}.cc-head{display: flex;align-items: center;justify-content: space-between;gap: 8px;margin-bottom: 10px}.cc-title{display: inline-flex;align-items: center;gap: 8px;font-size: var(--kc-card-title-size, 1rem);font-weight: 600;color: var(--primary-text-color)}.cc-title ha-icon{--mdc-icon-size: 20px;color: var(--primary-color, #03a9f4)}.cc-tabs{display: grid;grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));gap: 6px;margin-bottom: 10px}.cc-tab{appearance: none;display: flex;flex-direction: column;align-items: flex-start;gap: 2px;padding: 7px 10px;border-radius: var(--kc-radius-m, 10px);border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.24));background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));color: var(--primary-text-color);font-family: inherit;cursor: pointer;text-align: left;transition: border-color 0.15s ease, background-color 0.15s ease}.cc-tab:hover{background: var(--kc-hover-bg)}.cc-tab.is-active{border-color: var(--cc-accent, var(--primary-color, #03a9f4));background: color-mix( in srgb, var(--cc-accent, var(--primary-color, #03a9f4)) 12%, transparent )}.cc-tab-top{display: inline-flex;align-items: center;gap: 5px;font-size: var(--kc-font-xs, 0.78rem);font-weight: 600;color: var(--secondary-text-color);line-height: 1.2}.cc-tab.is-active .cc-tab-top{color: var(--primary-text-color)}.cc-tab-val{font-size: var(--kc-font-m, 0.875rem);font-weight: 700;font-variant-numeric: tabular-nums;color: var(--primary-text-color);line-height: 1.25}.cc-status-dot{width: 7px;height: 7px;border-radius: 50%;display: inline-block;flex-shrink: 0;background: var(--secondary-text-color)}.cc-status-dot.is-in_range{background: #22c55e}.cc-status-dot.is-above{background: #f59e0b}.cc-status-dot.is-below{background: #3b82f6}.cc-toolbar{display: flex;align-items: center;justify-content: space-between;flex-wrap: wrap;gap: 6px 10px;margin-bottom: 8px}.cc-target-summary{font-size: var(--kc-font-xs, 0.78rem);color: var(--secondary-text-color);font-variant-numeric: tabular-nums;line-height: 1.3}.cc-ranges{display: inline-flex;align-items: center;gap: 3px;padding: 2px;border-radius: var(--kc-radius-pill, 999px);background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2))}.cc-range-btn{appearance: none;border: none;background: transparent;color: var(--secondary-text-color);font-family: inherit;font-size: var(--kc-font-xs, 0.78rem);font-weight: 600;padding: 3px 9px;min-height: 26px;border-radius: var(--kc-radius-pill, 999px);cursor: pointer;transition: background-color 0.14s ease, color 0.14s ease}.cc-range-btn:hover{color: var(--primary-text-color)}.cc-range-btn.is-active{background: var(--primary-color, #03a9f4);color: #fff}.cc-chart-shell{display: grid;grid-template-columns: 42px 1fr;grid-template-rows: 168px auto;column-gap: 6px;row-gap: 4px;align-items: stretch}.cc-y-axis{position: relative;height: 168px;user-select: none}.cc-y-tick{position: absolute;right: 0;transform: translateY(-50%);font-size: var(--kc-font-xs, 0.78rem);color: var(--secondary-text-color);font-variant-numeric: tabular-nums;line-height: 1;white-space: nowrap}.cc-plot-wrap{position: relative;height: 168px;border-radius: var(--kc-radius-s, 6px);overflow: visible;touch-action: pan-y;cursor: crosshair}.cc-plot-svg{display: block;width: 100%;height: 100%;border-radius: var(--kc-radius-s, 6px);background: color-mix( in srgb, var(--secondary-background-color, rgba(127, 127, 127, 0.08)) 65%, transparent );border: 1px solid var(--kc-divider, rgba(127, 127, 127, 0.2));box-sizing: border-box}.cc-x-axis{grid-column: 2;display: flex;justify-content: space-between;align-items: center;font-size: var(--kc-font-xs, 0.78rem);color: var(--secondary-text-color);font-variant-numeric: tabular-nums;user-select: none;padding: 0 2px}.cc-dot-marker{position: absolute;width: 9px;height: 9px;border-radius: 50%;background: var(--cc-accent, #0ea5e9);border: 2px solid var(--ha-card-background, var(--card-background-color, #fff));box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.25);transform: translate(-50%, -50%);pointer-events: none;z-index: 3}.cc-dot-marker.is-live{width: 7px;height: 7px;border-width: 1.5px}.cc-tooltip{position: absolute;top: 6px;z-index: 5;pointer-events: none;min-width: 132px;max-width: 196px;padding: 7px 9px;border-radius: var(--kc-radius-s, 6px);background: var(--ha-card-background, var(--card-background-color, #1c1c1c));border: 1px solid var(--kc-border-strong, rgba(127, 127, 127, 0.4));box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);font-size: var(--kc-font-xs, 0.78rem);line-height: 1.35;color: var(--primary-text-color)}.cc-tt-time{display: flex;align-items: center;justify-content: space-between;gap: 6px;color: var(--secondary-text-color);font-variant-numeric: tabular-nums;margin-bottom: 2px}.cc-tt-val{font-size: var(--kc-font-m, 0.875rem);font-weight: 700;font-variant-numeric: tabular-nums}.cc-tt-meta{color: var(--secondary-text-color);font-variant-numeric: tabular-nums}.cc-legend{display: flex;flex-wrap: wrap;align-items: center;gap: 6px 14px;margin-top: 8px;font-size: var(--kc-font-xs, 0.78rem);color: var(--secondary-text-color)}.cc-leg-item{display: inline-flex;align-items: center;gap: 5px}.cc-swatch{width: 11px;height: 11px;border-radius: 3px;display: inline-block;flex-shrink: 0}.cc-swatch.is-band{background: rgba(34, 197, 94, 0.24);border: 1px solid rgba(34, 197, 94, 0.65)}.cc-swatch.is-dark{background: rgba(99, 102, 241, 0.18);border: 1px solid rgba(99, 102, 241, 0.45)}.cc-swatch.is-minmax{background: color-mix( in srgb, var(--cc-accent, #0ea5e9) 24%, transparent );border: 1px solid color-mix(in srgb, var(--cc-accent, #0ea5e9) 55%, transparent)}.cc-swatch.is-ceil{width: 14px;height: 0;border-radius: 0;border-top: 2px dashed rgba(239, 68, 68, 0.85)}.cc-empty-box{display: flex;align-items: center;gap: 8px;padding: 14px 12px;border-radius: var(--kc-radius-m, 10px);background: var(--kc-surface-subtle, rgba(127, 127, 127, 0.08));border: 1px dashed var(--kc-divider, rgba(127, 127, 127, 0.3));font-size: var(--kc-font-s, 0.8125rem);color: var(--secondary-text-color);line-height: 1.4}.cc-empty-box ha-icon{--mdc-icon-size: 18px;flex-shrink: 0}.cc-error{font-size: var(--kc-font-s, 0.8125rem);color: var(--error-color, #d9534f);margin-top: 6px}`;var z=class extends et{constructor(){super();this._hass=null;this._lastMetaKey="";this._lastLiveKey="";this._lastSeriesKey="";this._metaSeq=0;this._seriesSeq=0;this._retryAfterMs=0;this._metricChosenByUser=!1;this._timerId=null;this._config={},this._meta=null,this._metric="vpd",this._range="24h",this._series=[];let t=Date.now();this._windowEndMs=t,this._windowStartMs=t-24*36e5,this._loadingMeta=!1,this._loadingSeries=!1,this._recorderUnavailable=!1,this._error=null,this._hoverIdx=null,this._liveTick=0}static{this.styles=[it,xt]}static{this.properties={_config:{state:!0},_meta:{state:!0},_metric:{state:!0},_range:{state:!0},_series:{state:!0},_windowStartMs:{state:!0},_windowEndMs:{state:!0},_loadingMeta:{state:!0},_loadingSeries:{state:!0},_recorderUnavailable:{state:!0},_error:{state:!0},_hoverIdx:{state:!0},_liveTick:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-climate-chart-card",default_metric:"vpd",default_range:"24h",show_header:!0}}connectedCallback(){super.connectedCallback(),this._timerId===null&&(this._timerId=setInterval(()=>{this._meta?.found&&this._fetchSeries(!0)},nt),at(this._timerId))}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},(this._config.default_metric==="vpd"||this._config.default_metric==="temp"||this._config.default_metric==="rh")&&(this._metric=this._config.default_metric,this._metricChosenByUser=!1),(this._config.default_range==="6h"||this._config.default_range==="24h"||this._config.default_range==="7d")&&(this._range=this._config.default_range),this._lastMetaKey="",this._lastSeriesKey="",this._retryAfterMs=0,this._hoverIdx=null,this._hass&&this._maybeRefreshMeta()}set hass(t){if(this._hass=t,!t)return;let i=this._computeLiveKey();i!==this._lastLiveKey&&(this._lastLiveKey=i,this._liveTick+=1),this._maybeRefreshMeta()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return rt(this._hass,this._config.language)}_lbl(t,i){return this._meta?.labels?.[t]??i}_computeMetaKey(){let t=this._resolvedLang(),i=this._config.growbox||"",e=this._config.entity||"",a=this._hass?.states,c=this._meta?.entities?.phase||"",o=this._meta?.entities?.status||e,h=c&&a?a[c]?.state??"":"",d=o&&a?String(a[o]?.attributes?.is_lights_on??""):"";return`${t}|${i}|${e}|${h}|${d}`}_computeLiveKey(){let t=this._hass?.states,i=this._meta?.entities;if(!t||!i)return"";let e=i.vpd?t[i.vpd]?.state??"":"",a=i.temp?t[i.temp]?.state??"":"",c=i.rh?t[i.rh]?.state??"":"";return`${e}|${a}|${c}`}_availableMetrics(){let t=this._meta?.entities,i=[];return t?.vpd&&i.push("vpd"),t?.temp&&i.push("temp"),t?.rh&&i.push("rh"),i}_liveValueFor(t){let i=this._meta?.entities?.[t];if(i&&this._hass?.states?.[i]){let a=S(this._hass.states[i]?.state);if(a!==null)return a}let e=this._meta?.live;return e?t==="vpd"?e.vpd_kpa??null:t==="temp"?e.temp_c??null:e.rh_pct??null:null}async _maybeRefreshMeta(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeMetaKey();if(t===this._lastMetaKey&&(this._meta!==null||this._loadingMeta||Date.now()<this._retryAfterMs))return;this._lastMetaKey=t;let i=++this._metaSeq;this._loadingMeta=!0,this._error=null;try{let e={type:"kraut_control/climate_targets",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox),this._config.entity&&(e.entity_id=this._config.entity);let a=await this._hass.callWS(e);if(i!==this._metaSeq)return;if(this._meta=a,this._retryAfterMs=0,this._lastMetaKey=this._computeMetaKey(),this._lastLiveKey=this._computeLiveKey(),a.found){let c=this._availableMetrics();c.length>0&&!c.includes(this._metric)?this._metric=c[0]:!this._metricChosenByUser&&!this._config.default_metric&&this._metric==="vpd"&&!a.targets?.vpd_kpa&&c.includes("temp")&&(this._metric="temp"),await this._fetchSeries(!1)}}catch(e){if(i!==this._metaSeq)return;this._error=D(e),this._retryAfterMs=Date.now()+15e3}finally{i===this._metaSeq&&(this._loadingMeta=!1)}}async _fetchSeries(t){if(!this._hass||typeof this._hass.callWS!="function"||!this._meta?.found)return;let i=this._meta.entities?.[this._metric];if(!i){this._series=[];return}let e=`${i}|${this._range}`;if(!t&&e===this._lastSeriesKey&&this._series.length>0)return;this._lastSeriesKey=e;let a=++this._seriesSeq;this._loadingSeries=!0,this._recorderUnavailable=!1,this._error=null,this._hoverIdx=null;let c=this._meta.server_now_utc?T(this._meta.server_now_utc)??Date.now():Date.now(),o=Math.max(c,Date.now()),h=o-st[this._range]*36e5;this._windowStartMs=h,this._windowEndMs=o;try{let d;if(this._range==="7d"){let u=await this._hass.callWS({type:"recorder/statistics_during_period",start_time:new Date(h).toISOString(),end_time:new Date(o).toISOString(),statistic_ids:[i],period:"hour",types:["mean","min","max","state"]});if(a!==this._seriesSeq)return;d=ct(u,i)}else{let u=await this._hass.callWS({type:"history/history_during_period",start_time:new Date(h).toISOString(),end_time:new Date(o).toISOString(),entity_ids:[i],minimal_response:!0,no_attributes:!0,significant_changes_only:!1});if(a!==this._seriesSeq)return;d=lt(ot(u,i),O)}this._series=d}catch(d){if(a!==this._seriesSeq)return;this._series=[],_t(d)?this._recorderUnavailable=!0:this._error=D(d)}finally{a===this._seriesSeq&&(this._loadingSeries=!1)}}_selectMetric(t){this._metric!==t&&(this._metric=t,this._metricChosenByUser=!0,this._hoverIdx=null,this._fetchSeries(!1))}_selectRange(t){this._range!==t&&(this._range=t,this._hoverIdx=null,this._fetchSeries(!1))}_effectiveSeries(){let t=[...this._series],i=this._liveValueFor(this._metric);if(i!==null&&t.length>0){let e=t[t.length-1],a=Math.max(this._windowEndMs,e.t);a-e.t>15e3&&t.push({t:a,v:i})}return t}_handlePointer(t,i){if(i.length===0)return;let e=t.currentTarget;if(!e)return;let a=e.getBoundingClientRect();if(a.width<=0)return;let c=Math.max(0,Math.min(1,(t.clientX-a.left)/a.width)),o=this._windowStartMs+c*(this._windowEndMs-this._windowStartMs);this._hoverIdx=pt(i,o)}_handlePlotKeydown(t,i){if(i.length!==0){if(t.key==="Escape"){this._hoverIdx=null;return}t.key==="ArrowLeft"?(t.preventDefault(),this._hoverIdx=this._hoverIdx===null?i.length-1:Math.max(0,this._hoverIdx-1)):t.key==="ArrowRight"&&(t.preventDefault(),this._hoverIdx=this._hoverIdx===null?0:Math.min(i.length-1,this._hoverIdx+1))}}_renderTargetSummary(t){let i=this._meta?.targets;if(!i)return"";let e=this._lbl("target_prefix","Target");if(this._metric==="vpd")return i.vpd_kpa?`${e}: ${I(i.vpd_kpa,"vpd",t)}`:"";if(this._metric==="rh")return`${e}: ${I(i.rh_pct,"rh",t)}`;let a=this._lbl("day_short","Day"),c=this._lbl("night_short","Night"),o=I(i.day_temp_c,"temp",t),h=I(i.night_temp_c,"temp",t);return o===h?`${e}: ${o}`:`${a} ${o} \xB7 ${c} ${h}`}_renderChart(t){let i=this._meta,e=this._effectiveSeries(),a=H[this._metric];if(this._recorderUnavailable)return f` <div class="cc-empty-box" data-state="recorder-unavailable"><ha-icon icon="mdi:database-off-outline"></ha-icon><span> ${this._lbl("recorder_unavailable","History unavailable \u2014 enable the Home Assistant Recorder integration to display climate charts.")} </span></div> `;if(this._loadingSeries&&e.length===0)return f` <div class="cc-empty-box" data-state="loading"><ha-icon icon="mdi:chart-line"></ha-icon><span>${this._lbl("loading","Loading climate history\u2026")}</span></div> `;if(e.length===0)return f` <div class="cc-empty-box" data-state="empty"><ha-icon icon="mdi:chart-timeline-variant"></ha-icon><span> ${this._lbl("no_history","No history data yet \u2014 waiting for Recorder samples.")} </span></div> `;let c=this._windowStartMs,o=Math.max(this._windowEndMs,e[e.length-1].t),h=Math.max(1,o-c),d=ut(this._metric,e,i.targets),u=Math.max(1e-4,d.max-d.min),l=s=>Math.max(0,Math.min(M,(s-c)/h*M)),m=s=>Math.max(0,Math.min(k,k-(s-d.min)/u*k)),p=ht(c,o,i),$=dt(c,o,p),C=[],g=i.targets;if(g)if(this._metric==="temp")for(let s of $){let _=s.isDark?g.night_temp_c:g.day_temp_c,v=l(s.startMs),E=l(s.endMs),K=m(_[1]),Z=m(_[0]);E>v&&Z>K&&C.push({x:v,w:E-v,yTop:K,h:Z-K,isNight:s.isDark})}else{let s=this._metric==="vpd"?g.vpd_kpa:g.rh_pct;if(s){let _=m(s[1]),v=m(s[0]);v>_&&C.push({x:0,w:M,yTop:_,h:v-_,isNight:!1})}}let B=e.map((s,_)=>`${_===0?"M":"L"}${l(s.t).toFixed(1)},${m(s.v).toFixed(1)}`).join(" "),bt=l(e[0].t).toFixed(1),U=e[e.length-1],Y=l(U.t),yt=m(U.v),kt=Y.toFixed(1),$t=`${B} L${kt},${k} L${bt},${k} Z`,j=this._range==="7d"&&e.some(s=>s.min!==void 0&&s.max!==void 0),N="";if(j){let s=e.map((v,E)=>`${E===0?"M":"L"}${l(v.t).toFixed(1)},${m(v.max??v.v).toFixed(1)}`),_=[...e].reverse().map(v=>`L${l(v.t).toFixed(1)},${m(v.min??v.v).toFixed(1)}`);N=`${s.join(" ")} ${_.join(" ")} Z`}let F=this._metric==="rh"&&g?g.hard_max_rh_pct:null,P=F!==null&&F>=d.min&&F<=d.max?m(F):null,x=this._hoverIdx!==null&&this._hoverIdx>=0&&this._hoverIdx<e.length?e[this._hoverIdx]:null,R=x?l(x.t):0,Ct=x?m(x.v):0,q=x?mt(x.t,p):!1,V=g?this._metric==="vpd"?g.vpd_kpa:this._metric==="rh"?g.rh_pct:q?g.night_temp_c:g.day_temp_c:null,Mt=R>M*.55,W=[],G=5;for(let s=0;s<G;s++){let _=c+h*s/(G-1);W.push(gt(_,this._range,t))}let wt=this._metric==="vpd"?1:0,X=`cc-area-${this._metric}`,St=this._metric==="temp"&&g&&(g.day_temp_c[0]!==g.night_temp_c[0]||g.day_temp_c[1]!==g.night_temp_c[1]);return f` <div class="cc-chart-shell" style="--cc-accent:${a}"><div class="cc-y-axis" aria-hidden="true"> ${d.ticks.map(s=>{let _=(d.max-s)/u*100;return f`
              <span class="cc-y-tick" style="top:${_.toFixed(1)}%">
                ${y(s,t,wt)}
              </span>
            `})} </div><div class="cc-plot-wrap" tabindex="0" role="img" aria-label="${this._lbl(`tab_${this._metric}`,this._metric)} (${this._range})" @pointermove=${s=>this._handlePointer(s,e)} @pointerdown=${s=>this._handlePointer(s,e)} @pointerleave=${()=>{this._hoverIdx=null}} @pointercancel=${()=>{this._hoverIdx=null}} @keydown=${s=>this._handlePlotKeydown(s,e)} ><svg class="cc-plot-svg" viewBox="0 0 ${M} ${k}" preserveAspectRatio="none" ><defs><linearGradient id=${X} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color=${a} stop-opacity="0.24" /><stop offset="100%" stop-color=${a} stop-opacity="0.01" /></linearGradient></defs> ${p.map(s=>{let _=l(s.startMs),v=l(s.endMs);return w`
                <rect
                  class="cc-dark-band"
                  x=${_.toFixed(1)}
                  y="0"
                  width=${Math.max(0,v-_).toFixed(1)}
                  height=${k}
                  fill="rgba(99, 102, 241, 0.11)"
                />
              `})} ${d.ticks.map(s=>{let _=m(s);return w`
                <line
                  x1="0"
                  y1=${_.toFixed(1)}
                  x2=${M}
                  y2=${_.toFixed(1)}
                  stroke="rgba(127, 127, 127, 0.22)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
              `})} ${C.map(s=>w`
                <rect
                  class="cc-target-band ${s.isNight?"is-night":"is-day"}"
                  x=${s.x.toFixed(1)}
                  y=${s.yTop.toFixed(1)}
                  width=${s.w.toFixed(1)}
                  height=${s.h.toFixed(1)}
                  fill="rgba(34, 197, 94, 0.17)"
                />
                <line
                  x1=${s.x.toFixed(1)}
                  y1=${s.yTop.toFixed(1)}
                  x2=${(s.x+s.w).toFixed(1)}
                  y2=${s.yTop.toFixed(1)}
                  stroke="rgba(34, 197, 94, 0.55)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
                <line
                  x1=${s.x.toFixed(1)}
                  y1=${(s.yTop+s.h).toFixed(1)}
                  x2=${(s.x+s.w).toFixed(1)}
                  y2=${(s.yTop+s.h).toFixed(1)}
                  stroke="rgba(34, 197, 94, 0.55)"
                  stroke-width="1"
                  vector-effect="non-scaling-stroke"
                />
              `)} ${P!==null?w`
                  <line
                    class="cc-hard-max-line"
                    x1="0"
                    y1=${P.toFixed(1)}
                    x2=${M}
                    y2=${P.toFixed(1)}
                    stroke="rgba(239, 68, 68, 0.85)"
                    stroke-width="1.5"
                    stroke-dasharray="5 4"
                    vector-effect="non-scaling-stroke"
                  />
                `:b} ${N?w`
                  <path
                    class="cc-minmax-area"
                    d=${N}
                    fill=${a}
                    fill-opacity="0.18"
                  />
                `:b} <path class="cc-area" d=${$t} fill="url(#${X})" /><path class="cc-line" d=${B} fill="none" stroke=${a} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" /> ${x?w`
                  <line
                    class="cc-crosshair"
                    x1=${R.toFixed(1)}
                    y1="0"
                    x2=${R.toFixed(1)}
                    y2=${k}
                    stroke="var(--primary-text-color)"
                    stroke-opacity="0.45"
                    stroke-width="1"
                    stroke-dasharray="3 3"
                    vector-effect="non-scaling-stroke"
                  />
                `:b} </svg> ${x?f`
                <span
                  class="cc-dot-marker is-hover"
                  style="left:${(R/M*100).toFixed(2)}%;top:${(Ct/k*100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
                <div
                  class="cc-tooltip"
                  style=${Mt?"left: 8px;":"right: 8px;"}
                >
                  <div class="cc-tt-time">
                    <span>${vt(x.t,this._range,t)}</span>
                    <span>
                      ${q?`\u263E ${this._lbl("tooltip_night","Night")}`:`\u2600 ${this._lbl("tooltip_day","Day")}`}
                    </span>
                  </div>
                  <div class="cc-tt-val">
                    ${L(x.v,this._metric,t)}
                  </div>
                  ${x.min!==void 0&&x.max!==void 0?f`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_min_max","Range")}:
                          ${L(x.min,this._metric,t)} –
                          ${L(x.max,this._metric,t)}
                        </div>
                      `:b}
                  ${V?f`
                        <div class="cc-tt-meta">
                          ${this._lbl("tooltip_target","Target")}:
                          ${I(V,this._metric,t)}
                        </div>
                      `:b}
                </div>
              `:f`
                <span
                  class="cc-dot-marker is-live"
                  style="left:${(Y/M*100).toFixed(2)}%;top:${(yt/k*100).toFixed(2)}%;"
                  aria-hidden="true"
                ></span>
              `} </div><div class="cc-x-axis" aria-hidden="true"> ${W.map(s=>f`<span>${s}</span>`)} </div></div><div class="cc-legend" style="--cc-accent:${a}"> ${C.length>0?f`
              <span class="cc-leg-item">
                <span class="cc-swatch is-band"></span>
                <span>
                  ${St?this._lbl("legend_day_night_band","Current target band (day / night)"):this._lbl("legend_target_band","Current target band")}
                </span>
              </span>
            `:b} ${p.length>0?f`
              <span class="cc-leg-item">
                <span class="cc-swatch is-dark"></span>
                <span>${this._lbl("legend_dark_period","Dark period")}</span>
              </span>
            `:b} ${P!==null?f`
              <span class="cc-leg-item">
                <span class="cc-swatch is-ceil"></span>
                <span>
                  ${g?.akf_cap_active?this._lbl("legend_akf_max_rh","Mold / AKF ceiling"):this._lbl("legend_hard_max_rh","Mold ceiling")}
                </span>
              </span>
            `:b} ${j?f`
              <span class="cc-leg-item">
                <span class="cc-swatch is-minmax"></span>
                <span>${this._lbl("legend_min_max","Min\u2013Max range")}</span>
              </span>
            `:b} </div> `}render(){this._liveTick;let t=this._config.show_header!==!1,i=this._meta?.language||this._resolvedLang();if(!this._meta)return this._error?f` <ha-card><div class="cc-error">${this._error}</div></ha-card> `:f` <ha-card><div class="cc-empty-box"><ha-icon icon="mdi:chart-line"></ha-icon><span>${this._lbl("loading","Loading climate history\u2026")}</span></div></ha-card> `;if(!this._meta.found)return f` <ha-card><div class="cc-empty-box"><ha-icon icon="mdi:information-outline"></ha-icon><span>${this._meta.empty_message||"No growbox found."}</span></div></ha-card> `;let e=this._availableMetrics();if(e.length===0)return f` <ha-card><div class="cc-empty-box"><ha-icon icon="mdi:thermometer-off"></ha-icon><span> ${this._lbl("no_sensors","No canopy climate sensors configured.")} </span></div></ha-card> `;let a=this._meta.photoperiod?.is_lights_on??!0,c=this._renderTargetSummary(i);return f` <ha-card> ${t?f`
              <div class="cc-head">
                <span class="cc-title">
                  <ha-icon icon="mdi:chart-bell-curve-cumulative"></ha-icon>
                  <span>${this._lbl("heading","Climate history")}</span>
                </span>
              </div>
            `:b} <div class="cc-tabs" role="tablist"> ${e.map(o=>{let h=this._liveValueFor(o),d=ft(h,o,this._meta?.targets,a),u=this._metric===o,l=this._lbl(`tab_${o}`,o==="vpd"?"Leaf VPD":o==="temp"?"Temp":"RH");return f`
              <button
                type="button"
                role="tab"
                class="cc-tab ${u?"is-active":""}"
                style="--cc-accent:${H[o]}"
                aria-selected=${u?"true":"false"}
                data-metric=${o}
                @click=${()=>this._selectMetric(o)}
              >
                <span class="cc-tab-top">
                  <span
                    class="cc-status-dot is-${d}"
                    title=${this._lbl(`status_${d}`,"")}
                  ></span>
                  <span>${l}</span>
                </span>
                <span class="cc-tab-val">
                  ${L(h,o,i)}
                </span>
              </button>
            `})} </div><div class="cc-toolbar"><span class="cc-target-summary">${c}</span><div class="cc-ranges" role="group"> ${["6h","24h","7d"].map(o=>{let h=this._range===o;return f`
                <button
                  type="button"
                  class="cc-range-btn ${h?"is-active":""}"
                  aria-pressed=${h?"true":"false"}
                  data-range=${o}
                  @click=${()=>this._selectRange(o)}
                >
                  ${this._lbl(`range_${o}`,o)}
                </button>
              `})} </div></div> ${this._renderChart(i)} ${this._error?f`<div class="cc-error">${this._error}</div>`:b} </ha-card> `}};J("kraut-control-climate-chart-card",z);Q({type:"kraut-control-climate-chart-card",name:"KrautControl Climate History",description:"Interactive Leaf VPD, Temperature, and Humidity trend chart with green target bands and dark-period shading.",preview:!1,documentationURL:"https://github.com/hahn-andreas/kraut-control/blob/main/docs/DASHBOARD.md"});export{z as KrautControlClimateChartCard,ft as classifyMetricStatus,ut as computeYDomain,lt as downsampleSeries,pt as findNearestPointIndex,_t as isRecorderUnavailableError,mt as isTimestampDark,ot as parseHistorySeries,ct as parseStatisticsSeries,ht as resolveDarkIntervals,dt as splitLightAndDarkSegments,T as toEpochMs};
