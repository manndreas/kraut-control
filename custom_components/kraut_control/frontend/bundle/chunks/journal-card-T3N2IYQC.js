// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
import{f as lt,g as ct}from"./chunk-HILBN6AJ.js";import{a as w}from"./chunk-YBHGN7UI.js";import"./chunk-T3VTMF36.js";import{a as st}from"./chunk-EAV545ZR.js";import{a as ot}from"./chunk-KDFBSNMC.js";import{a as tt,b as l,e as h,f as et,g as S,h as at,i as rt,j as nt,k as it}from"./chunk-ZAEQCDM7.js";import{a as Z,b as V}from"./chunk-EHKR5ERT.js";var Ct={seedling:"#84cc16",early_veg:"#22c55e",late_veg:"#10b981",stretch:"#0ea5e9",early_flower:"#f59e0b",late_flower:"#ec4899",drying:"#8b5cf6",curing:"#6366f1"};function Rt(r){return r&&Ct[r]||"#64748b"}function T(r){if(!r)return"";let i=Date.parse(r);if(!Number.isFinite(i)){let s=/^(\d{4}-\d{2}-\d{2})/.exec(r.trim());return s?s[1]:""}let t=new Date(i),e=t.getFullYear(),a=String(t.getMonth()+1).padStart(2,"0"),n=String(t.getDate()).padStart(2,"0");return`${e}-${a}-${n}`}function F(r,i){let t=/^(\d{4})-(\d{2})-(\d{2})$/.exec(r);if(!t)return r;let e=new Date(Number(t[1]),Number(t[2])-1,Number(t[3]),12,0,0);try{return new Intl.DateTimeFormat(i||"en",{month:"short",day:"2-digit"}).format(e)}catch{return`${t[3]}.${t[2]}.`}}function dt(r,i,t){let e=new Date(r,i,1,12,0,0);try{return new Intl.DateTimeFormat(t||"en",{month:"long",year:"numeric"}).format(e)}catch{return`${r}-${String(i+1).padStart(2,"0")}`}}function z(r){if(!r)return"";let i=Date.parse(r);if(!Number.isFinite(i))return"";let t=new Date(i),e=t.getFullYear(),a=String(t.getMonth()+1).padStart(2,"0"),n=String(t.getDate()).padStart(2,"0"),s=String(t.getHours()).padStart(2,"0"),p=String(t.getMinutes()).padStart(2,"0");return`${e}-${a}-${n}T${s}:${p}`}function B(r){let i=String(r||"").trim();if(!i)return null;let t=Date.parse(i);return Number.isFinite(t)?new Date(t).toISOString():null}var M=864e5;function K(r){if(!r.length)return null;let i=r[0],t=r[0],e=0;for(let a of r)a<i&&(i=a),a>t&&(t=a),e+=a;return{min:i,avg:e/r.length,max:t}}function ut(r,i,t,e,a=Date.now()){let n=i?[...i]:[],s=t?[...t]:[],p=e?[...e]:[],o=r.started_at?Date.parse(r.started_at):Number.NaN,d=r.finished_at?Date.parse(r.finished_at):Number.NaN,m=Number.isFinite(o)?o:Number.NaN,u=Number.isFinite(d)?d:r.status==="active"?a:Number.NaN,f=[];for(let c of n){let g=Date.parse(c.started_at);if(Number.isFinite(g)&&f.push(g),c.ended_at){let _=Date.parse(c.ended_at);Number.isFinite(_)&&f.push(_)}}for(let c of p){let g=Date.parse(c.timestamp_utc);Number.isFinite(g)&&f.push(g)}for(let c of s){let g=Date.parse(c.captured_at);Number.isFinite(g)&&f.push(g)}if(Number.isFinite(m)||(m=f.length?Math.min(...f):a-M),Number.isFinite(u)||(u=f.length?Math.max(...f,m+M):a),f.length){let c=Math.max(...f);c>u&&(u=c);let g=Math.min(...f);g<m&&(m=g)}let j=Math.max(M,u-m),D=Math.max(1,r.total_days||Math.ceil(j/M)),y=n.length?[...n].sort((c,g)=>Date.parse(c.started_at)-Date.parse(g.started_at)):r.active_phase?[{phase:r.active_phase,phase_label:r.active_phase_label||r.active_phase,started_at:new Date(m).toISOString(),ended_at:r.finished_at,duration_days:D}]:[],k=y.map((c,g)=>{let _=Date.parse(c.started_at),b=y[g+1],$=c.ended_at?Date.parse(c.ended_at):b?Date.parse(b.started_at):u,v=Number.isFinite(_)&&Number.isFinite($)?Math.max(M*.5,$-_):Math.max(1,c.duration_days??1)*M,R=typeof c.duration_days=="number"&&c.duration_days>0?c.duration_days:Math.max(1,Math.round(v/M));return{ph:c,weight:v,durDays:R}}),C=k.reduce((c,g)=>c+g.weight,0)||1,x=k.length<=8?6:3,O=k.map(c=>Math.max(x,c.weight/C*100)),St=O.reduce((c,g)=>c+g,0)||100,G=[],Y=0;for(let c=0;c<k.length;c+=1){let g=O[c]/St*100,_=k[c];G.push({phase:_.ph.phase,phaseLabel:_.ph.phase_label||_.ph.phase,color:Rt(_.ph.phase),startedAt:_.ph.started_at,endedAt:_.ph.ended_at,durationDays:_.durDays,startPct:Y,widthPct:g}),Y+=g}let N=new Map,q=(c,g,_,b,$)=>{let v=N.get(c),R=typeof _=="number"&&_>0?_:Math.max(1,Math.floor((g-m)/M)+1);return v?(g<v.firstTsMs&&(v.firstTsMs=g),b&&!v.phase&&(v.phase=b,v.phaseLabel=$)):(v={dateKey:c,runDay:R,phase:b,phaseLabel:$,firstTsMs:g,photoCount:0,noteCount:0,hasMilestone:!1,hasPhaseChange:!1,snapshots:[],temps:[],rhs:[],vpds:[],seenClimateKeys:new Set},N.set(c,v)),v},J=(c,g,_,b,$)=>{c.seenClimateKeys.has(g)||(c.seenClimateKeys.add(g),typeof _=="number"&&Number.isFinite(_)&&c.temps.push(_),typeof b=="number"&&Number.isFinite(b)&&c.rhs.push(b),typeof $=="number"&&Number.isFinite($)&&c.vpds.push($))};for(let c of s){let g=T(c.captured_at);if(!g)continue;let _=Date.parse(c.captured_at),b=q(g,Number.isFinite(_)?_:m,c.run_day,c.phase,c.phase_label);b.photoCount+=1,b.snapshots.push(c),J(b,`snap:${c.file_path}`,c.canopy_temp_c,c.canopy_rh_pct,c.leaf_vpd_kpa)}for(let c of p){let g=T(c.timestamp_utc);if(!g)continue;let _=Date.parse(c.timestamp_utc),b=q(g,Number.isFinite(_)?_:m,c.run_day,c.phase,c.phase_label);if(c.kind==="journal")b.noteCount+=1,c.category==="milestone"&&(b.hasMilestone=!0),J(b,`journal:${c.id}`,c.canopy_temp_c,c.canopy_rh_pct,c.leaf_vpd_kpa);else if(c.kind==="phase")b.hasPhaseChange=!0;else if(c.kind==="snapshot"){let $=c.file_path?`snap:${c.file_path}`:`tl:${c.id}`;J(b,$,c.canopy_temp_c,c.canopy_rh_pct,c.leaf_vpd_kpa)}}let W=[],Q=new Map,Dt=[...N.values()].sort((c,g)=>c.dateKey.localeCompare(g.dateKey));for(let c of Dt){let g=(c.firstTsMs-m)/j*100,_=Math.max(2,Math.min(98,g)),b=K(c.temps),$=K(c.rhs),v=K(c.vpds),R=Math.max(c.temps.length,c.rhs.length,c.vpds.length),Mt=R>0?{sampleCount:R,tempMin:b?b.min:null,tempAvg:b?b.avg:null,tempMax:b?b.max:null,rhMin:$?$.min:null,rhAvg:$?$.avg:null,rhMax:$?$.max:null,vpdMin:v?v.min:null,vpdAvg:v?v.avg:null,vpdMax:v?v.max:null}:null,X={dateKey:c.dateKey,runDay:c.runDay,phase:c.phase,phaseLabel:c.phaseLabel,positionPct:_,photoCount:c.photoCount,noteCount:c.noteCount,hasMilestone:c.hasMilestone,hasPhaseChange:c.hasPhaseChange,snapshots:c.snapshots,climateSummary:Mt};W.push(X),Q.set(c.dateKey,X)}return{startMs:m,endMs:u,startDateKey:T(new Date(m).toISOString()),endDateKey:T(new Date(u).toISOString()),totalDays:D,segments:G,days:W,daysByDate:Q}}function pt(r,i,t,e,a){let n=new Date(r,i,1),s=new Date(r,i+1,0).getDate(),p=(n.getDay()+6)%7,o=[];for(let u=0;u<p;u+=1)o.push({dateKey:null,dayNum:null,inRunRange:!1,bucket:null});let d=String(i+1).padStart(2,"0");for(let u=1;u<=s;u+=1){let f=String(u).padStart(2,"0"),j=`${r}-${d}-${f}`,D=(!e||j>=e)&&(!a||j<=a);o.push({dateKey:j,dayNum:u,inRunRange:D,bucket:t.get(j)??null})}let m=(7-o.length%7)%7;for(let u=0;u<m;u+=1)o.push({dateKey:null,dayNum:null,inRunRange:!1,bucket:null});return o}async function P(r,i,t,e){return await r.callWS({type:"call_service",domain:"kraut_control",service:i,target:{entity_id:t},service_data:e,return_response:!0})}async function ht(r,i,t,e){let a=e.plantCount.trim(),n=e.dryYieldGrams.trim();await P(r,"update_run_metadata",i,{run_id:t,run_name:e.runName.trim(),cultivar:e.cultivar.trim(),breeder:e.breeder.trim(),genetics_type:e.geneticsType||"photoperiod",substrate_note:e.substrateNote.trim(),plant_count:a===""?0:Math.max(0,Math.round(Number(a))),dry_yield_grams:n===""?0:Math.max(0,Number(n))})}async function mt(r,i,t){let e=B(t.noteTimestamp),a=t.isArchivedRun||!!e,n={text:t.text,category:t.category,attach_snapshot:!a&&t.photoMode==="capture",use_latest_snapshot:!a&&t.photoMode==="latest"};e&&(n.timestamp=e),t.isArchivedRun&&(n.run_id=t.runId);let s=await P(r,"add_journal_entry",i,n),o=(s?.response??s??{}).entry??{};return{snapshotStatus:String(o.snapshot_status||""),isoTimestamp:e}}async function gt(r,i,t,e,a){let n={entry_id:e.entryId,run_id:t,text:a,category:e.category},s=B(e.timestampLocal);s&&(n.timestamp=s),await P(r,"update_journal_entry",i,n)}async function _t(r,i,t,e){await P(r,"delete_journal_entry",i,{entry_id:e,run_id:t})}async function ft(r,i){await P(r,"capture_snapshot",i,{allow_dark:!1})}async function bt(r,i,t,e){await P(r,"delete_snapshot",i,{file_path:e,run_id:t})}var I={note:"#607d8b",watering_feeding:"#039be5",training:"#8e24aa",defoliation:"#43a047",transplant:"#8d6e63",ipm:"#fb8c00",milestone:"#fbc02d"};function E(r,i){if(!r)return"";let t=Date.parse(r);if(!Number.isFinite(t))return r.slice(0,16).replace("T"," ");try{return new Intl.DateTimeFormat(i||"en",{month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(t))}catch{return r.slice(0,16).replace("T"," ")}}function L(r){let i=[];return typeof r.canopy_temp_c=="number"&&Number.isFinite(r.canopy_temp_c)&&i.push(`${r.canopy_temp_c.toFixed(1)} \xB0C`),typeof r.canopy_rh_pct=="number"&&Number.isFinite(r.canopy_rh_pct)&&i.push(`${Math.round(r.canopy_rh_pct)}% RH`),typeof r.leaf_vpd_kpa=="number"&&Number.isFinite(r.leaf_vpd_kpa)&&i.push(`${r.leaf_vpd_kpa.toFixed(2)} kPa`),i.join(" \xB7 ")}function U(r,i,t,e,a){if(i===null)return null;let n=s=>e===0?String(Math.round(s)):s.toFixed(e);return r!==null&&t!==null&&n(r)!==n(t)?`${n(r)}\u2013${n(t)}${a} (\xD8 ${n(i)}${a})`:`${n(i)}${a}`}var Tt=4,Pt=64;var A=class{constructor(i){this._objectUrls=new Map;this._mediaExpiry=new Map;this._retriedPaths=new Set;this._fetchQueue=[];this._queuedPaths=new Set;this._inFlightPaths=new Set;this._mediaGeneration=0;this._visiblePaths=new Set;this._intersectionObserver=null;this._observedElementPaths=new WeakMap;this._host=i}teardown(){this._mediaGeneration+=1,this._fetchQueue.length=0,this._queuedPaths.clear(),this._inFlightPaths.clear(),this._retriedPaths.clear(),this._visiblePaths.clear(),this._intersectionObserver&&(this._intersectionObserver.disconnect(),this._intersectionObserver=null),this._observedElementPaths=new WeakMap,this._revokeObjectUrls()}observeOrHydrate(i){if(!this._host.isConnected()||!i?.found)return;let t=this._ensureIntersectionObserver();if(!t){this.hydratePayload(i);return}let e=this._host.getShadowRoot()?.querySelectorAll("[data-media-path]");if(e)for(let a of e){let n=a.getAttribute("data-media-path");if(!n)continue;let s=this._observedElementPaths.get(a);s!==n&&(s!==void 0&&t.unobserve(a),this._observedElementPaths.set(a,n),t.observe(a))}}hydratePayload(i){let t=new Set;for(let e of i.snapshots||[])e.image_url&&t.add(e.image_url);for(let e of i.timeline||[])e.image_url&&t.add(e.image_url);for(let e of t)this.enqueue(e)}enqueue(i,t){if(!this._host.getHass()||!this._host.isConnected()||!i)return;let e=!!t?.priority;if(!!!t?.forceRefresh&&this._isMediaFresh(i)){this._touchObjectUrl(i);return}if(!this._inFlightPaths.has(i)){if(this._queuedPaths.has(i)){if(e){let n=this._fetchQueue.indexOf(i);n>0&&(this._fetchQueue.splice(n,1),this._fetchQueue.unshift(i))}return}this._queuedPaths.add(i),e?this._fetchQueue.unshift(i):this._fetchQueue.push(i),this._drainFetchQueue()}}onImageError(i){!i||this._retriedPaths.has(i)||(this._retriedPaths.add(i),this.enqueue(i,{priority:!0,forceRefresh:!0}))}_revokeObjectUrls(){if(this._objectUrls.size===0)return;let i={...this._host.getMediaUrls()};for(let[t,e]of this._objectUrls.entries())typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(e),i[t]===e&&delete i[t],this._mediaExpiry.delete(t);this._objectUrls.clear(),this._host.setMediaUrls(i)}_isMediaFresh(i){if(!this._host.getMediaUrls()[i])return!1;let t=this._mediaExpiry.get(i);return t===void 0||Date.now()<t-2e4}_touchObjectUrl(i){let t=this._objectUrls.get(i);t!==void 0&&(this._objectUrls.delete(i),this._objectUrls.set(i,t))}_storeObjectUrl(i,t){let e=this._objectUrls.get(i);e&&(typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(e),this._objectUrls.delete(i)),this._objectUrls.set(i,t);let a={...this._host.getMediaUrls(),[i]:t},n=this._host.getProtectedPath();for(;this._objectUrls.size>64;){let s=null;for(let o of this._objectUrls.keys())if(o!==i&&o!==n&&!this._visiblePaths.has(o)){s=o;break}if(s===null){for(let o of this._objectUrls.keys())if(o!==i&&o!==n){s=o;break}}if(s===null)break;let p=this._objectUrls.get(s);this._objectUrls.delete(s),p&&typeof URL<"u"&&typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(p),a[s]===p&&delete a[s],this._mediaExpiry.delete(s)}this._mediaExpiry.delete(i),this._retriedPaths.delete(i),this._host.setMediaUrls(a)}_ensureIntersectionObserver(){return typeof IntersectionObserver!="function"?null:(this._intersectionObserver||(this._intersectionObserver=new IntersectionObserver(i=>{for(let t of i){let e=t.target.getAttribute("data-media-path");e&&(t.isIntersecting?(this._visiblePaths.add(e),this.enqueue(e)):this._visiblePaths.delete(e))}},{root:null,rootMargin:"200px 0px"})),this._intersectionObserver)}_drainFetchQueue(){if(!(!this._host.getHass()||!this._host.isConnected()))for(;this._inFlightPaths.size<4&&this._fetchQueue.length>0;){let i=this._fetchQueue.shift();if(this._queuedPaths.delete(i),this._inFlightPaths.has(i))continue;this._inFlightPaths.add(i);let t=this._mediaGeneration;this._fetchMediaPath(i,t).finally(()=>{this._inFlightPaths.delete(i),t===this._mediaGeneration&&this._host.isConnected()&&this._drainFetchQueue()})}}async _fetchMediaPath(i,t){let e=this._host.getHass();if(!e||t!==this._mediaGeneration||!this._host.isConnected())return null;try{if(typeof e.fetchWithAuth=="function"){let a=await e.fetchWithAuth(i);if(!a.ok||t!==this._mediaGeneration||!this._host.isConnected()||typeof URL>"u"||typeof URL.createObjectURL!="function")return null;let n=await a.blob();if(t!==this._mediaGeneration||!this._host.isConnected())return null;let s=URL.createObjectURL(n);return t!==this._mediaGeneration||!this._host.isConnected()?(typeof URL.revokeObjectURL=="function"&&URL.revokeObjectURL(s),null):(this._storeObjectUrl(i,s),s)}if(typeof e.callWS=="function"){let a=await e.callWS({type:"auth/sign_path",path:i,expires:300});if(t===this._mediaGeneration&&this._host.isConnected()&&a&&typeof a.path=="string"&&a.path)return this._mediaExpiry.set(i,Date.now()+300*1e3),this._retriedPaths.delete(i),this._host.setMediaUrls({...this._host.getMediaUrls(),[i]:a.path}),a.path}return null}catch{return null}}};function yt(r){if(!r.open||!r.draft)return h;let i=r.draft,t=r.labels;return l` <form class="jr-panel" data-edit-run-panel="true" @submit=${r.onSubmit} ><div class="jr-panel-head"><span>${t.edit_run_btn||"Edit run"} · ${r.run.run_id}</span><button type="button" class="jr-icon-btn" aria-label=${t.close||"Close"} @click=${r.onClose} ><ha-icon icon="mdi:close"></ha-icon></button></div><div class="jr-form-grid"><div class="jr-field"><label for="jr-meta-name">${t.run_name_label||"Run name"}</label><input id="jr-meta-name" class="jr-input" type="text" maxlength="120" .value=${i.runName} @input=${e=>r.onUpdateField("runName",e.target.value)} /></div><div class="jr-field"><label for="jr-meta-cultivar">${t.cultivar_label||"Cultivar / Strain"}</label><input id="jr-meta-cultivar" class="jr-input" type="text" maxlength="120" .value=${i.cultivar} @input=${e=>r.onUpdateField("cultivar",e.target.value)} /></div><div class="jr-field"><label for="jr-meta-breeder">${t.breeder_label||"Breeder"}</label><input id="jr-meta-breeder" class="jr-input" type="text" maxlength="120" .value=${i.breeder} @input=${e=>r.onUpdateField("breeder",e.target.value)} /></div><div class="jr-field"><label for="jr-meta-genetics">${t.genetics_label||"Genetics"}</label><select id="jr-meta-genetics" class="kc-select" .value=${i.geneticsType} @change=${e=>r.onUpdateField("geneticsType",e.target.value)} ><option value="photoperiod" ?selected=${i.geneticsType==="photoperiod"}> ${t.genetics_photoperiod||"Photoperiod"} </option><option value="autoflower" ?selected=${i.geneticsType==="autoflower"}> ${t.genetics_autoflower||"Autoflower"} </option></select></div><div class="jr-field"><label for="jr-meta-plants">${t.plant_count_label||"Plants"}</label><input id="jr-meta-plants" class="jr-input" type="number" min="0" max="500" step="1" .value=${i.plantCount} @input=${e=>r.onUpdateField("plantCount",e.target.value)} /></div><div class="jr-field"><label for="jr-meta-substrate">${t.substrate_note_label||"Substrate / Pot"}</label><input id="jr-meta-substrate" class="jr-input" type="text" maxlength="160" .value=${i.substrateNote} @input=${e=>r.onUpdateField("substrateNote",e.target.value)} /></div><div class="jr-field"><label for="jr-meta-yield">${t.dry_yield_label||"Dry yield (g)"}</label><input id="jr-meta-yield" class="jr-input" type="number" min="0" max="10000" step="0.1" .value=${i.dryYieldGrams} @input=${e=>r.onUpdateField("dryYieldGrams",e.target.value)} /></div></div><div class="jr-composer-foot"><div class="jr-form-btns"><button type="button" class="jr-chip-btn" @click=${r.onClose} > ${t.cancel_btn||"Cancel"} </button><button type="submit" class="jr-submit-btn" data-save-run-meta="true" ?disabled=${r.saving} > ${r.saving?t.saving||"Saving\u2026":t.save_changes_btn||"Save changes"} </button></div></div></form> `}function vt(r){if(!r.open)return h;let{payload:i,run:t}=r,e=r.labels,a=i.categories||[],n=t.status==="completed",s=n||!!r.noteTimestamp.trim(),p=!s&&!!i.can_capture_snapshot_now,o=!s&&!!i.has_camera,d=!s&&!!i.has_latest_snapshot,m=r.submitting||!r.noteText.trim()||!r.entityId;return l` <form class="jr-panel jr-composer" @submit=${r.onSubmit}><div class="jr-panel-head"><span>${e.new_entry_btn||"New entry"}</span><button type="button" class="jr-icon-btn" aria-label=${e.close||"Close"} @click=${r.onClose} ><ha-icon icon="mdi:close"></ha-icon></button></div><div class="jr-cat-pills" role="group" aria-label=${e.category_label||"Category"}> ${a.map(u=>{let f=I[u.id]||"#607d8b",j=r.category===u.id;return l`
            <button
              type="button"
              class="jr-cat-pill ${j?"is-selected":""}"
              style="--cat-color: ${f}"
              data-journal-cat=${u.id}
              aria-pressed=${j?"true":"false"}
              @click=${()=>r.onCategoryChange(u.id)}
            >
              <span class="jr-dot"></span>
              ${u.label}
            </button>
          `})} </div><textarea class="jr-textarea" id="jr-note-input" aria-label=${e.note_placeholder||"Grow journal note"} maxlength="1000" placeholder=${e.note_placeholder||"Add a quick grow note (feeding, training, observation)\u2026"} .value=${r.noteText} @input=${u=>r.onNoteTextChange(u.target?.value||"")} ></textarea><div class="jr-field"><label for="jr-composer-ts"> ${e.date_time_label||"Date & time (optional, for backdating)"} </label><input id="jr-composer-ts" class="jr-input" type="datetime-local" data-composer-timestamp="true" .value=${r.noteTimestamp} @input=${u=>r.onNoteTimestampChange(u.target?.value||"")} /><span class="jr-field-hint"> ${n?e.backdate_archived_hint||"Select a date & time within this archived run":e.date_time_now_hint||"Leave empty for now"} </span></div><div class="jr-composer-foot"><div class="jr-photo-opts"> ${p?l`
                <button
                  type="button"
                  class="jr-chip-btn ${r.photoMode==="capture"?"is-active":""}"
                  data-photo-mode="capture"
                  aria-pressed=${r.photoMode==="capture"?"true":"false"}
                  @click=${()=>r.onPhotoModeToggle("capture")}
                >
                  <ha-icon icon="mdi:camera-outline"></ha-icon>
                  ${e.attach_live_photo||"Attach live photo"}
                </button>
              `:o?l`
                  <span class="jr-guard-note" data-dark-guard="true">
                    <ha-icon icon="mdi:weather-night"></ha-icon>
                    ${i.dark_period_light_leak_guard?e.dark_guard_flowering||"Flowering dark period \u2014 live camera photo blocked":e.dark_guard_night||"Lights off \u2014 live photo disabled"}
                  </span>
                `:h} ${d?l`
                <button
                  type="button"
                  class="jr-chip-btn ${r.photoMode==="latest"?"is-active":""}"
                  data-photo-mode="latest"
                  aria-pressed=${r.photoMode==="latest"?"true":"false"}
                  @click=${()=>r.onPhotoModeToggle("latest")}
                >
                  <ha-icon icon="mdi:image-outline"></ha-icon>
                  ${e.link_latest_photo||"Link latest snapshot"}
                </button>
              `:h} </div><div class="jr-form-btns"><button type="button" class="jr-chip-btn" @click=${r.onClose} > ${e.cancel_btn||"Cancel"} </button><button type="submit" class="jr-submit-btn" ?disabled=${m}> ${r.submitting?e.saving||"Saving\u2026":e.add_btn||"Add entry"} </button></div></div></form> `}function xt(r){let i=r.lightbox;if(!i)return h;let t=r.labels,e=i.snapshotIndex!=null&&r.snapshots.length>1,a=!!i.filePath;return l` <div class="jr-lightbox-backdrop" role="dialog" aria-modal="true" aria-labelledby="jr-lb-title" @click=${n=>{n.target===n.currentTarget&&r.onClose()}} ><div class="jr-lightbox-dialog"><div class="jr-lightbox-head"><div><div class="jr-lightbox-title" id="jr-lb-title">${i.title}</div> ${i.subtitle?l`<div class="jr-lightbox-sub">${i.subtitle}</div>`:h} </div><div class="jr-lightbox-head-actions"> ${a?l`
                  <button
                    type="button"
                    class="jr-chip-btn is-danger"
                    data-lightbox-delete="true"
                    aria-label=${t.delete_snapshot_btn||"Delete photo"}
                    @click=${r.onToggleConfirmDelete}
                  >
                    <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                    ${t.delete_snapshot_btn||"Delete photo"}
                  </button>
                `:h} <button type="button" class="jr-chip-btn" data-close-lightbox="true" @click=${r.onClose} > ✕ ${t.close||"Close"} </button></div></div> ${a&&r.confirmDelete?l`
              <div class="jr-lightbox-confirm">
                <div class="jr-confirm-bar" data-confirm-lightbox-delete="true">
                  <span>${t.confirm_delete_snapshot||"Delete this photo permanently?"}</span>
                  <span class="jr-confirm-actions">
                    <button
                      type="button"
                      class="jr-chip-btn"
                      @click=${r.onCancelDelete}
                    >
                      ${t.cancel_btn||"Cancel"}
                    </button>
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-confirm-lightbox-yes="true"
                      ?disabled=${r.submitting}
                      @click=${()=>{i.filePath&&r.onConfirmDelete(i.filePath)}}
                    >
                      ${t.confirm_yes||"Delete"}
                    </button>
                  </span>
                </div>
              </div>
            `:h} <div class="jr-lightbox-stage"> ${r.mediaUrls[i.path]?l`<img
                src=${r.mediaUrls[i.path]}
                alt=${i.title}
                @error=${()=>r.onImageError(i.path)}
              />`:l`<div class="jr-thumb-placeholder">
                <ha-icon icon="mdi:camera-outline"></ha-icon>
              </div>`} </div> ${e?l`
              <div class="jr-lightbox-nav">
                <button
                  type="button"
                  class="jr-chip-btn"
                  @click=${()=>r.onStep(-1)}
                >
                  ← ${t.prev||"Previous"}
                </button>
                <span class="jr-lightbox-sub">
                  ${(i.snapshotIndex??0)+1} / ${r.snapshots.length}
                </span>
                <button
                  type="button"
                  class="jr-chip-btn"
                  @click=${()=>r.onStep(1)}
                >
                  ${t.next||"Next"} →
                </button>
              </div>
            `:h} </div></div> `}function $t(r){let{model:i,lang:t,labels:e}=r;if(!i.segments.length&&!i.days.length)return h;let a=e.day_prefix||"Day",n=e.days_unit||"d",s=(e.weekdays_short||"Mo,Tu,We,Th,Fr,Sa,Su").split(",").map(o=>o.trim()).filter(Boolean),p=r.calendarOpen?pt(r.calendarYear,r.calendarMonth0,i.daysByDate,i.startDateKey,i.endDateKey):[];return l` <div class="jr-macro-wrap" data-macro-timeline="true"><div class="jr-macro-head"><span class="jr-macro-head-left"><ha-icon icon="mdi:chart-timeline-variant"></ha-icon> ${e.timeline_bar_heading||"Grow Timeline"} · ${a} 1–${i.totalDays} </span><button type="button" class="jr-chip-btn ${r.calendarOpen?"is-active":""}" data-toggle-calendar="true" aria-expanded=${r.calendarOpen?"true":"false"} @click=${r.onToggleCalendar} ><ha-icon icon="mdi:calendar-month-outline"></ha-icon> ${e.calendar_toggle||"Calendar"} </button></div><div class="jr-macro-bar-wrap"><div class="jr-macro-bar" role="group" aria-label=${e.timeline_bar_heading||"Grow Timeline"}> ${i.segments.map(o=>{let d=r.selectedPhaseFilter===o.phase,m=r.selectedPhaseFilter!==null&&!d;return l`
              <button
                type="button"
                class="jr-macro-seg ${d?"is-selected":""} ${m?"is-dimmed":""}"
                style="width:${o.widthPct.toFixed(2)}%;background:${o.color}"
                data-macro-phase=${o.phase}
                aria-pressed=${d?"true":"false"}
                title=${`${o.phaseLabel} (${o.durationDays} ${n})`}
                @click=${()=>r.onTogglePhase(o.phase)}
              >
                ${o.widthPct>=14?o.phaseLabel:""}
              </button>
            `})} </div> ${i.days.length?l`
              <div class="jr-macro-markers">
                ${i.days.map(o=>{let d=o.hasMilestone?"is-milestone":o.photoCount>0&&o.noteCount===0?"is-photo":"",m=r.selectedDateKey===o.dateKey,u=`${a} ${o.runDay} (${F(o.dateKey,t)}) \xB7 ${o.photoCount} \u{1F4F7} \xB7 ${o.noteCount} \u{1F4DD}`;return l`
                    <button
                      type="button"
                      class="jr-marker-btn ${d} ${m?"is-selected":""}"
                      style="left:${o.positionPct.toFixed(2)}%"
                      data-macro-day=${o.dateKey}
                      aria-label=${u}
                      title=${u}
                      @click=${()=>r.onToggleDay(o.dateKey)}
                    ></button>
                  `})}
              </div>
            `:h} </div> ${i.segments.length?l`
            <div class="jr-macro-legend">
              ${i.segments.map(o=>{let d=r.selectedPhaseFilter===o.phase;return l`
                  <button
                    type="button"
                    class="jr-phase-pill ${d?"is-selected":""}"
                    data-legend-phase=${o.phase}
                    aria-pressed=${d?"true":"false"}
                    @click=${()=>r.onTogglePhase(o.phase)}
                  >
                    <span class="jr-dot" style="--cat-color:${o.color}"></span>
                    ${o.phaseLabel} · ${o.durationDays} ${n}
                  </button>
                `})}
            </div>
          `:h} ${i.days.length?l`
            <div class="jr-day-strip" role="group" aria-label=${e.day_summary_heading||"Daily summary"}>
              ${i.days.map(o=>{let d=r.selectedDateKey===o.dateKey;return l`
                  <button
                    type="button"
                    class="jr-day-chip ${d?"is-selected":""}"
                    data-day-chip=${o.dateKey}
                    aria-pressed=${d?"true":"false"}
                    @click=${()=>r.onToggleDay(o.dateKey)}
                  >
                    <span>${a} ${o.runDay} · ${F(o.dateKey,t)}</span>
                    <span class="jr-day-dots">
                      ${o.photoCount>0?l`<span class="jr-mini-dot is-photo"></span>`:h}
                      ${o.noteCount>0?l`<span class="jr-mini-dot is-note"></span>`:h}
                      ${o.hasMilestone?l`<span class="jr-mini-dot is-milestone"></span>`:h}
                    </span>
                  </button>
                `})}
            </div>
          `:h} ${r.calendarOpen?l`
            <div class="jr-cal-wrap" data-calendar-grid="true">
              <div class="jr-cal-nav">
                <button
                  type="button"
                  class="jr-icon-btn"
                  data-cal-prev="true"
                  aria-label=${e.prev_month||"Previous month"}
                  @click=${()=>r.onShiftCalendarMonth(-1)}
                >
                  <ha-icon icon="mdi:chevron-left"></ha-icon>
                </button>
                <span>
                  ${dt(r.calendarYear,r.calendarMonth0,t)}
                </span>
                <button
                  type="button"
                  class="jr-icon-btn"
                  data-cal-next="true"
                  aria-label=${e.next_month||"Next month"}
                  @click=${()=>r.onShiftCalendarMonth(1)}
                >
                  <ha-icon icon="mdi:chevron-right"></ha-icon>
                </button>
              </div>
              <div class="jr-cal-grid">
                ${s.map(o=>l`<div class="jr-cal-wd">${o}</div>`)}
                ${p.map(o=>{if(!o.dateKey||o.dayNum===null)return l`<div class="jr-cal-cell" aria-hidden="true"></div>`;let d=o.bucket,m=r.selectedDateKey===o.dateKey,u=["jr-cal-cell",o.inRunRange?"is-in-run":"",d?"has-activity":"",m?"is-selected":""].filter(Boolean).join(" ");return l`
                    <button
                      type="button"
                      class=${u}
                      ?disabled=${!d}
                      data-cal-day=${o.dateKey}
                      aria-pressed=${m?"true":"false"}
                      @click=${()=>{d&&r.onToggleDay(o.dateKey)}}
                    >
                      <span>${o.dayNum}</span>
                      ${d?l`
                            <span class="jr-day-dots">
                              ${d.photoCount>0?l`<span class="jr-mini-dot is-photo"></span>`:h}
                              ${d.noteCount>0?l`<span class="jr-mini-dot is-note"></span>`:h}
                              ${d.hasMilestone?l`<span class="jr-mini-dot is-milestone"></span>`:h}
                            </span>
                          `:h}
                    </button>
                  `})}
              </div>
            </div>
          `:h} </div> `}function kt(r){let{bucket:i,lang:t,labels:e}=r;if(!i)return h;let a=e.day_prefix||"Day",n=i.climateSummary,s=n?U(n.tempMin,n.tempAvg,n.tempMax,1," \xB0C"):null,p=n?U(n.rhMin,n.rhAvg,n.rhMax,0,"% RH"):null,o=n?U(n.vpdMin,n.vpdAvg,n.vpdMax,2," kPa"):null;return l` <div class="jr-day-summary" data-day-summary="true"><div class="jr-day-summary-head"><div class="jr-day-summary-title"><ha-icon icon="mdi:calendar-today"></ha-icon><span> ${a} ${i.runDay} · ${F(i.dateKey,t)} ${i.phaseLabel?` \xB7 ${i.phaseLabel}`:""} </span></div><button type="button" class="jr-chip-btn is-active" data-clear-day-filter="true" @click=${r.onClearDayFilter} > ${e.all_days_label||"All days"} ✕ </button></div><div class="jr-day-climate-grid"><span><strong> ${(e.day_photos_count||"{count} photo(s)").replace("{count}",String(i.photoCount))} </strong> · <strong> ${(e.day_notes_count||"{count} note(s)").replace("{count}",String(i.noteCount))} </strong></span> ${s||p||o?l`
              <span>
                ${e.day_climate_label||"Day climate"}:
                ${[s,p,o].filter(Boolean).join(" \xB7 ")}
              </span>
            `:l`<span>${e.day_no_climate||"No climate samples recorded on this day."}</span>`} </div> ${i.snapshots.length?l`
            <div class="jr-strip">
              ${i.snapshots.map(d=>{let m=r.allSnapshots.findIndex(f=>f.file_path===d.file_path),u=d.image_url?r.mediaUrls[d.image_url]:null;return l`
                  <button
                    type="button"
                    class="jr-thumb-card"
                    data-media-path=${d.image_url||h}
                    @click=${()=>{m>=0&&r.onOpenSnapshot(m)}}
                  >
                    ${u?l`<img
                          class="jr-thumb-img"
                          src=${u}
                          alt=${`${a} ${d.run_day}`}
                          @error=${()=>r.onImageError(d.image_url)}
                        />`:l`<div class="jr-thumb-placeholder">
                          <ha-icon icon="mdi:camera-outline"></ha-icon>
                        </div>`}
                    <div class="jr-thumb-meta">
                      ${E(d.captured_at,t)}
                    </div>
                  </button>
                `})}
            </div>
          `:h} </div> `}function jt(r){let{payload:i,run:t,snapshots:e,labels:a}=r,n=t.status==="active"&&!!i.has_camera;if(!e.length&&!t.timelapse_url&&!n)return h;let s=a.day_prefix||"Day",p=!!i.can_capture_snapshot_now,o=i.dark_period_light_leak_guard?a.dark_guard_flowering||"Flowering dark period \u2014 live camera photo blocked":a.dark_guard_night||"Lights off \u2014 live camera photo disabled";return l` <div class="jr-gallery-wrap"><div class="jr-subhead"><span class="jr-subhead-title"><ha-icon icon="mdi:camera-burst"></ha-icon> ${a.photos_heading||"Photo Timeline"} (${e.length}) </span><div class="jr-subhead-actions"> ${n?l`
                <button
                  type="button"
                  class="jr-chip-btn"
                  data-capture-snapshot="true"
                  ?disabled=${!p||r.capturingSnapshot}
                  @click=${r.onCaptureSnapshotNow}
                >
                  <ha-icon icon="mdi:camera-outline"></ha-icon>
                  ${r.capturingSnapshot?a.snapshot_capturing||"Capturing\u2026":a.snapshot_now_btn||"Snapshot now"}
                </button>
                ${p?h:l`
                      <kc-tooltip
                        label=${a.snapshot_now_btn||"Snapshot now"}
                        text=${o}
                      ></kc-tooltip>
                    `}
              `:h} ${t.timelapse_url?l`
                <button
                  type="button"
                  class="jr-chip-btn"
                  data-open-timelapse="true"
                  @click=${()=>r.onOpenTimelapse(t)}
                >
                  <ha-icon icon="mdi:play-circle-outline"></ha-icon>
                  ${a.play_timelapse||"Play Timelapse GIF"}
                </button>
              `:h} </div></div> ${e.length?l`
            <div class="jr-strip">
              ${e.map((d,m)=>{let u=d.image_url?r.mediaUrls[d.image_url]:null,f=L(d);return l`
                  <button
                    type="button"
                    class="jr-thumb-card"
                    data-snap-idx=${String(m)}
                    data-media-path=${d.image_url||h}
                    @click=${()=>r.onOpenSnapshot(m)}
                  >
                    ${u?l`<img
                          class="jr-thumb-img"
                          src=${u}
                          alt=${`${s} ${d.run_day} ${d.phase_label}`}
                          @error=${()=>r.onImageError(d.image_url)}
                        />`:l`<div class="jr-thumb-placeholder">
                          <ha-icon icon="mdi:camera-outline"></ha-icon>
                        </div>`}
                    <div class="jr-thumb-meta">
                      <strong>${s} ${d.run_day}</strong> · ${d.phase_label}
                    </div>
                    ${f?l`<div class="jr-thumb-meta">${f}</div>`:h}
                  </button>
                `})}
            </div>
          `:h} </div> `}var wt=tt` ha-card{container-type: inline-size;padding: 14px 16px;color: var(--primary-text-color);background: var(--kc-surface-card)}ha-icon{--mdc-icon-size: 16px;flex-shrink: 0}.jr-header{display: flex;justify-content: space-between;align-items: center;flex-wrap: wrap;gap: 8px;margin-bottom: 10px;padding-bottom: 8px;border-bottom: 1px solid var(--kc-divider)}.jr-title{font-size: var(--kc-card-title-size, 1rem);font-weight: 600;display: inline-flex;align-items: center;gap: 6px}.jr-toolbar{display: flex;flex-wrap: wrap;align-items: center;justify-content: space-between;gap: 8px;margin-bottom: 10px}.jr-run-controls{display: flex;flex-wrap: wrap;align-items: center;gap: 6px;flex: 1 1 280px;min-width: 0}.jr-select{flex: 1 1 200px;min-width: 0;font-weight: 600}.jr-actions-right{display: flex;flex-wrap: wrap;align-items: center;gap: 6px}.jr-dl-group{display: inline-flex;flex-wrap: wrap;align-items: center;gap: 4px}.jr-chip-btn{border: 1px solid var(--kc-border-strong);background: var(--kc-surface-subtle);color: var(--primary-text-color);border-radius: var(--kc-radius-pill);padding: 5px 11px;min-height: 34px;font-family: inherit;font-size: var(--kc-font-xs);font-weight: 600;cursor: pointer;display: inline-flex;align-items: center;gap: 5px;transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease}.jr-chip-btn:hover:not(:disabled){border-color: var(--primary-color, #03a9f4);color: var(--primary-color, #03a9f4)}.jr-chip-btn.is-active{background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);border-color: var(--primary-color, #03a9f4);color: var(--primary-color, #03a9f4)}.jr-chip-btn.is-primary{background: var(--primary-color, #03a9f4);border-color: var(--primary-color, #03a9f4);color: var(--text-primary-color, #fff)}.jr-chip-btn.is-primary:hover:not(:disabled){color: var(--text-primary-color, #fff);filter: brightness(1.06)}.jr-chip-btn.is-danger{color: var(--error-color, #d9534f);border-color: color-mix(in srgb, var(--error-color, #d9534f) 45%, transparent);background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent)}.jr-chip-btn.is-danger:hover:not(:disabled){background: var(--error-color, #d9534f);color: #fff}.jr-chip-btn:disabled{opacity: 0.5;cursor: not-allowed}.jr-icon-btn{border: 1px solid transparent;background: transparent;color: var(--secondary-text-color);border-radius: 50%;width: 32px;height: 32px;padding: 0;display: inline-flex;align-items: center;justify-content: center;cursor: pointer;transition: background-color 0.14s ease, color 0.14s ease}.jr-icon-btn:hover:not(:disabled){background: var(--kc-hover-bg);color: var(--primary-text-color)}.jr-icon-btn.is-danger:hover:not(:disabled){color: var(--error-color, #d9534f);background: color-mix(in srgb, var(--error-color, #d9534f) 12%, transparent)}.jr-icon-btn:disabled{opacity: 0.45;cursor: not-allowed}.jr-kpis{display: flex;flex-wrap: wrap;gap: 6px;margin-bottom: 8px}.jr-kpi{display: inline-flex;align-items: center;gap: 4px;padding: 3px 9px;border-radius: var(--kc-radius-pill);font-size: var(--kc-font-xs);font-weight: 600;background: var(--kc-surface-subtle);color: var(--secondary-text-color);border: 1px solid var(--kc-divider);font-variant-numeric: tabular-nums}.jr-kpi ha-icon{--mdc-icon-size: 14px}.jr-kpi.is-active-run{color: var(--success-color, #2e7d32);border-color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, transparent);background: color-mix(in srgb, var(--success-color, #2e7d32) 10%, transparent)}.jr-kpi.is-genetics{color: var(--primary-text-color);border-color: color-mix(in srgb, #10b981 38%, transparent);background: color-mix(in srgb, #10b981 11%, transparent)}.jr-kpi.is-genetics.is-auto{border-color: color-mix(in srgb, #8b5cf6 42%, transparent);background: color-mix(in srgb, #8b5cf6 12%, transparent)}.jr-kpi.is-efficiency{color: var(--success-color, #2e7d32);border-color: color-mix(in srgb, #22c55e 45%, transparent);background: color-mix(in srgb, #22c55e 12%, transparent)}.jr-meta-line{display: flex;flex-wrap: wrap;align-items: center;gap: 6px 12px;font-size: var(--kc-font-xs);color: var(--secondary-text-color);margin-bottom: 10px;padding: 6px 10px;border-radius: var(--kc-radius-s);background: var(--kc-surface-subtle)}.jr-meta-item{display: inline-flex;align-items: center;gap: 4px}.jr-meta-item strong{color: var(--primary-text-color);font-weight: 600}.jr-panel{padding: 12px;border-radius: var(--kc-radius-m);border: 1px solid var(--kc-divider);background: var(--kc-surface-subtle);margin-bottom: 12px;display: flex;flex-direction: column;gap: 10px}.jr-panel-head{display: flex;align-items: center;justify-content: space-between;gap: 8px;font-size: var(--kc-font-s);font-weight: 600;color: var(--primary-text-color)}.jr-form-grid{display: grid;grid-template-columns: 1fr;gap: 8px 12px}.jr-field{display: flex;flex-direction: column;gap: 4px}.jr-field label{font-size: var(--kc-font-xs);font-weight: 600;color: var(--secondary-text-color)}.jr-input{width: 100%;box-sizing: border-box;min-height: 38px;padding: 6px 10px;border-radius: var(--kc-radius-s);border: 1px solid var(--kc-border-strong);background: var(--kc-surface-card);color: var(--primary-text-color);font-family: inherit;font-size: var(--kc-font-s)}.jr-field-hint{font-size: var(--kc-font-xs);color: var(--secondary-text-color)}.jr-cat-pills{display: flex;flex-wrap: wrap;gap: 5px}.jr-cat-pill{border: 1px solid var(--kc-border-strong);background: var(--kc-surface-card);color: var(--secondary-text-color);border-radius: var(--kc-radius-pill);padding: 4px 10px;min-height: 30px;font-family: inherit;font-size: var(--kc-font-xs);font-weight: 600;cursor: pointer;display: inline-flex;align-items: center;gap: 5px}.jr-cat-pill.is-selected{color: var(--primary-text-color);border-color: var(--cat-color, var(--primary-color, #03a9f4));background: color-mix( in srgb, var(--cat-color, var(--primary-color, #03a9f4)) 16%, transparent )}.jr-dot{width: 7px;height: 7px;border-radius: 50%;background: var(--cat-color, var(--primary-color, #03a9f4));display: inline-block;flex-shrink: 0}.jr-textarea{width: 100%;box-sizing: border-box;min-height: 62px;max-height: 180px;resize: vertical;padding: 8px 10px;border-radius: var(--kc-radius-s);border: 1px solid var(--kc-border-strong);background: var(--kc-surface-card);color: var(--primary-text-color);font-family: inherit;font-size: var(--kc-font-s);line-height: 1.45}.jr-composer-foot{display: flex;flex-wrap: wrap;align-items: center;justify-content: space-between;gap: 8px}.jr-photo-opts{display: flex;flex-wrap: wrap;align-items: center;gap: 6px}.jr-form-btns{display: inline-flex;align-items: center;gap: 6px;margin-left: auto}.jr-guard-note{display: inline-flex;align-items: center;gap: 5px;font-size: var(--kc-font-xs);color: var(--secondary-text-color);padding: 4px 9px;border-radius: var(--kc-radius-s);background: color-mix(in srgb, var(--warning-color, #ff9800) 12%, transparent);border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 40%, transparent)}.jr-submit-btn{border: none;background: var(--primary-color, #03a9f4);color: var(--text-primary-color, #fff);border-radius: var(--kc-radius-pill);padding: 7px 15px;min-height: 36px;font-family: inherit;font-size: var(--kc-font-xs);font-weight: 600;cursor: pointer;display: inline-flex;align-items: center;gap: 5px}.jr-submit-btn:disabled{opacity: 0.5;cursor: not-allowed}.jr-feedback{font-size: var(--kc-font-xs);padding: 6px 10px;border-radius: var(--kc-radius-s);background: var(--kc-surface-subtle);color: var(--secondary-text-color);margin-bottom: 10px}.jr-feedback.is-ok{color: var(--success-color, #2e7d32)}.jr-feedback.is-warn{color: var(--warning-color, #e65100)}.jr-feedback.is-error{color: var(--error-color, #d9534f)}.jr-macro-wrap{margin-bottom: 12px;padding: 10px 12px;border-radius: var(--kc-radius-m);border: 1px solid var(--kc-divider);background: var(--kc-surface-subtle)}.jr-macro-head{display: flex;align-items: center;justify-content: space-between;flex-wrap: wrap;gap: 6px;margin-bottom: 8px;font-size: var(--kc-font-xs);font-weight: 600;color: var(--secondary-text-color)}.jr-macro-head-left{display: inline-flex;align-items: center;gap: 6px}.jr-macro-bar-wrap{position: relative;padding-bottom: 16px}.jr-macro-bar{display: flex;width: 100%;height: 28px;border-radius: 8px;overflow: hidden;background: var(--kc-divider);gap: 2px}.jr-macro-seg{border: none;padding: 0 6px;height: 100%;color: #fff;font-family: inherit;font-size: 0.75rem;font-weight: 700;cursor: pointer;display: flex;align-items: center;justify-content: center;overflow: hidden;white-space: nowrap;text-overflow: ellipsis;text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);transition: filter 0.14s ease, opacity 0.14s ease}.jr-macro-seg:hover{filter: brightness(1.08)}.jr-macro-seg.is-dimmed{opacity: 0.38}.jr-macro-seg.is-selected{box-shadow: inset 0 0 0 2px #fff}.jr-macro-markers{position: absolute;left: 0;right: 0;bottom: 0;height: 14px}.jr-marker-btn{position: absolute;top: 1px;transform: translateX(-50%);width: 12px;height: 12px;padding: 0;border-radius: 50%;border: 2px solid var(--kc-surface-card);background: var(--primary-color, #03a9f4);cursor: pointer;transition: transform 0.12s ease}.jr-marker-btn:hover, .jr-marker-btn.is-selected{transform: translateX(-50%) scale(1.3);z-index: 2}.jr-marker-btn.is-photo{background: #14b8a6}.jr-marker-btn.is-milestone{background: #f59e0b;width: 14px;height: 14px;top: 0}.jr-macro-legend{display: flex;flex-wrap: wrap;gap: 6px;margin-top: 6px}.jr-phase-pill{display: inline-flex;align-items: center;gap: 5px;border: 1px solid var(--kc-divider);background: var(--kc-surface-card);color: var(--secondary-text-color);border-radius: var(--kc-radius-pill);padding: 2px 8px;font-family: inherit;font-size: var(--kc-font-xs);font-weight: 600;cursor: pointer}.jr-phase-pill.is-selected{color: var(--primary-text-color);border-color: var(--primary-color, #03a9f4)}.jr-day-strip{display: flex;gap: 6px;overflow-x: auto;padding: 8px 0 2px;scrollbar-width: thin}.jr-day-chip{flex: 0 0 auto;border: 1px solid var(--kc-divider);background: var(--kc-surface-card);color: var(--primary-text-color);border-radius: var(--kc-radius-s);padding: 4px 9px;font-family: inherit;font-size: var(--kc-font-xs);font-weight: 600;cursor: pointer;display: inline-flex;align-items: center;gap: 6px;font-variant-numeric: tabular-nums}.jr-day-chip:hover{border-color: var(--primary-color, #03a9f4)}.jr-day-chip.is-selected{background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);border-color: var(--primary-color, #03a9f4);color: var(--primary-color, #03a9f4)}.jr-day-dots{display: inline-flex;align-items: center;gap: 3px}.jr-mini-dot{width: 6px;height: 6px;border-radius: 50%;display: inline-block}.jr-mini-dot.is-photo{background: #14b8a6}.jr-mini-dot.is-note{background: #03a9f4}.jr-mini-dot.is-milestone{background: #f59e0b}.jr-cal-wrap{margin-top: 10px;padding-top: 10px;border-top: 1px solid var(--kc-divider)}.jr-cal-nav{display: flex;align-items: center;justify-content: space-between;margin-bottom: 6px;font-size: var(--kc-font-s);font-weight: 600}.jr-cal-grid{display: grid;grid-template-columns: repeat(7, 1fr);gap: 4px}.jr-cal-wd{text-align: center;font-size: var(--kc-font-xs);font-weight: 600;color: var(--secondary-text-color);padding: 2px 0}.jr-cal-cell{min-height: 36px;border-radius: var(--kc-radius-s);border: 1px solid transparent;background: transparent;color: var(--secondary-text-color);font-family: inherit;font-size: var(--kc-font-xs);display: flex;flex-direction: column;align-items: center;justify-content: center;gap: 2px;padding: 3px 2px;cursor: default;font-variant-numeric: tabular-nums}.jr-cal-cell.is-in-run{background: var(--kc-surface-card);color: var(--primary-text-color);border-color: var(--kc-divider)}.jr-cal-cell.has-activity{cursor: pointer;font-weight: 700}.jr-cal-cell.has-activity:hover{border-color: var(--primary-color, #03a9f4)}.jr-cal-cell.is-selected{border-color: var(--primary-color, #03a9f4);background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);color: var(--primary-color, #03a9f4)}.jr-day-summary{margin-bottom: 12px;padding: 10px 12px;border-radius: var(--kc-radius-m);border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 40%, transparent);background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card));display: flex;flex-direction: column;gap: 8px}.jr-day-summary-head{display: flex;align-items: center;justify-content: space-between;flex-wrap: wrap;gap: 6px}.jr-day-summary-title{font-size: var(--kc-font-s);font-weight: 600;display: inline-flex;align-items: center;gap: 6px}.jr-day-climate-grid{display: flex;flex-wrap: wrap;gap: 8px 16px;font-size: var(--kc-font-xs);color: var(--secondary-text-color);font-variant-numeric: tabular-nums}.jr-day-climate-grid strong{color: var(--primary-text-color)}.jr-gallery-wrap{margin-bottom: 12px}.jr-subhead{display: flex;align-items: center;justify-content: space-between;flex-wrap: wrap;gap: 6px;margin-bottom: 8px;font-size: var(--kc-font-s);font-weight: 600;color: var(--secondary-text-color)}.jr-subhead-title{display: inline-flex;align-items: center;gap: 6px}.jr-subhead-actions{display: inline-flex;align-items: center;flex-wrap: wrap;gap: 6px}.jr-strip{display: flex;gap: 8px;overflow-x: auto;padding-bottom: 4px;scrollbar-width: thin}.jr-thumb-card{flex: 0 0 118px;border-radius: 9px;overflow: hidden;border: 1px solid var(--kc-divider);background: var(--kc-surface-subtle);cursor: pointer;padding: 0;text-align: left;color: var(--primary-text-color)}.jr-thumb-card:hover{border-color: var(--primary-color, #03a9f4)}.jr-thumb-img{width: 100%;height: 80px;object-fit: cover;display: block;background: rgba(127, 127, 127, 0.15)}.jr-thumb-placeholder{width: 100%;height: 80px;display: flex;align-items: center;justify-content: center;font-size: var(--kc-font-xs);color: var(--secondary-text-color);background: rgba(127, 127, 127, 0.12)}.jr-thumb-meta{padding: 4px 6px;font-size: 0.74rem;line-height: 1.25;color: var(--secondary-text-color);white-space: nowrap;overflow: hidden;text-overflow: ellipsis}.jr-run-notes{padding: 8px 10px;border-radius: var(--kc-radius-s);border-left: 3px solid var(--primary-color, #03a9f4);background: var(--kc-surface-subtle);font-size: var(--kc-font-s);margin-bottom: 10px;white-space: pre-wrap}.jr-filters{display: flex;flex-wrap: wrap;align-items: center;justify-content: space-between;gap: 6px;margin-bottom: 8px}.jr-filter-pills{display: flex;flex-wrap: wrap;align-items: center;gap: 5px}.jr-timeline{display: flex;flex-direction: column;gap: 0;position: relative}.jr-item{display: flex;gap: 10px;padding: 10px 8px 10px 11px;border-top: 1px solid var(--kc-divider);background: transparent;transition: background-color 0.15s ease}.jr-item:first-child{border-top: none}.jr-item:hover{background: var(--kc-hover-bg)}.jr-item.is-phase{border-left: 3px solid var(--success-color, #43a047)}.jr-item.is-journal{border-left: 3px solid var(--cat-color, var(--primary-color, #03a9f4))}.jr-item.is-snapshot{border-left: 3px solid #26a69a}.jr-item-body{flex: 1 1 auto;min-width: 0;display: flex;flex-direction: column;gap: 4px}.jr-item-top{display: flex;flex-wrap: wrap;align-items: center;justify-content: space-between;gap: 6px;font-size: var(--kc-font-xs);color: var(--secondary-text-color)}.jr-item-right{display: inline-flex;align-items: center;gap: 4px}.jr-badge{display: inline-flex;align-items: center;gap: 5px;padding: 2px 8px;border-radius: var(--kc-radius-pill);font-size: var(--kc-font-xs);font-weight: 600;background: var(--kc-surface-subtle);border: 1px solid var(--kc-divider);color: var(--primary-text-color)}.jr-badge ha-icon{--mdc-icon-size: 14px}.jr-item-text{font-size: var(--kc-font-m);line-height: var(--kc-lh-normal);color: var(--primary-text-color);white-space: pre-wrap;word-break: break-word}.jr-climate-line{font-size: var(--kc-font-xs);color: var(--secondary-text-color);font-variant-numeric: tabular-nums}.jr-confirm-bar{display: flex;flex-wrap: wrap;align-items: center;justify-content: space-between;gap: 8px;margin-top: 4px;padding: 6px 10px;border-radius: var(--kc-radius-s);background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent);border: 1px solid color-mix(in srgb, var(--error-color, #d9534f) 38%, transparent);font-size: var(--kc-font-xs);color: var(--primary-text-color)}.jr-confirm-actions{display: inline-flex;align-items: center;gap: 6px}.jr-inline-photo{flex: 0 0 76px;width: 76px;height: 56px;border-radius: 7px;overflow: hidden;border: 1px solid var(--kc-border-strong);padding: 0;cursor: pointer;background: rgba(127, 127, 127, 0.14);align-self: center}.jr-inline-photo img{width: 100%;height: 100%;object-fit: cover;display: block}.jr-empty{padding: 16px 10px;text-align: center;font-size: var(--kc-font-s);color: var(--secondary-text-color)}.jr-lightbox-backdrop{position: fixed;inset: 0;z-index: 9999;background: rgba(0, 0, 0, 0.82);display: flex;align-items: center;justify-content: center;padding: 16px}.jr-lightbox-dialog{max-width: min(920px, 96vw);max-height: 92vh;background: var(--ha-card-background, #1e1e1e);color: var(--primary-text-color, #fff);border-radius: 12px;overflow: hidden;display: flex;flex-direction: column;box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55)}.jr-lightbox-head{display: flex;align-items: center;justify-content: space-between;flex-wrap: wrap;gap: 10px;padding: 10px 14px;border-bottom: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15))}.jr-lightbox-head-actions{display: inline-flex;align-items: center;gap: 6px}.jr-lightbox-title{font-size: 0.92rem;font-weight: 600}.jr-lightbox-sub{font-size: 0.78rem;color: var(--secondary-text-color)}.jr-lightbox-stage{background: #000;display: flex;align-items: center;justify-content: center;max-height: 70vh;overflow: hidden}.jr-lightbox-stage img{max-width: 100%;max-height: 70vh;object-fit: contain;display: block}.jr-lightbox-nav{display: flex;justify-content: space-between;align-items: center;padding: 8px 14px;gap: 8px}.jr-lightbox-confirm{padding: 8px 14px;border-top: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15))}@container (min-width: 680px){.jr-form-grid{grid-template-columns: repeat(2, minmax(0, 1fr))}.jr-thumb-card{flex: 0 0 140px}.jr-thumb-img, .jr-thumb-placeholder{height: 92px}.jr-inline-photo{flex: 0 0 92px;width: 92px;height: 66px}}button:focus-visible, select:focus-visible, input:focus-visible, textarea:focus-visible{outline: var(--kc-focus-ring);outline-offset: 2px}`;var H=class extends et{constructor(){super();this._hass=null;this._loading=!1;this._fetchSeq=0;this._lastSignature="";this._retryAfterMs=0;this._mediaLoader=new A({getHass:()=>this._hass,isConnected:()=>this.isConnected,getShadowRoot:()=>this.shadowRoot,getProtectedPath:()=>this._lightbox?.path??null,getMediaUrls:()=>this._mediaUrls,setMediaUrls:t=>{this._mediaUrls=t}});this._lightboxTrigger=null;this._onKeyDownBound=t=>{t.key==="Escape"&&this._lightbox?(t.preventDefault(),this._closeLightbox()):t.key==="ArrowLeft"&&this._lightbox?.snapshotIndex!=null?(t.preventDefault(),this._stepLightbox(-1)):t.key==="ArrowRight"&&this._lightbox?.snapshotIndex!=null&&(t.preventDefault(),this._stepLightbox(1))};let t=new Date;this._config={},this._payload=null,this._selectedRunId=null,this._composerOpen=!1,this._category="note",this._noteText="",this._noteTimestamp="",this._photoMode="none",this._filter="all",this._newestFirst=!0,this._selectedDateKey=null,this._selectedPhaseFilter=null,this._calendarOpen=!1,this._calendarYear=t.getFullYear(),this._calendarMonth0=t.getMonth(),this._exportScope="run",this._editRunOpen=!1,this._runDraft=null,this._savingRun=!1,this._editingEntry=null,this._confirmDeleteEntryId=null,this._confirmDeleteSnapshotPath=null,this._confirmLightboxDelete=!1,this._capturingSnapshot=!1,this._submitting=!1,this._downloading=!1,this._feedbackText="",this._feedbackKind="",this._error=null,this._mediaUrls={},this._lightbox=null,this._wsSub=new st(this,{subscribeType:"kraut_control/subscribe_journal",fallbackType:"kraut_control/journal",onData:e=>{this._applyJournalPayload(e),this._loading=!1},onError:e=>{this._loading=!1,this._error=S(e),this._retryAfterMs=Date.now()+15e3}})}static{this.styles=[at,rt,nt,it,wt]}static{this.properties={_config:{state:!0},_payload:{state:!0},_selectedRunId:{state:!0},_composerOpen:{state:!0},_category:{state:!0},_noteText:{state:!0},_noteTimestamp:{state:!0},_photoMode:{state:!0},_filter:{state:!0},_newestFirst:{state:!0},_selectedDateKey:{state:!0},_selectedPhaseFilter:{state:!0},_calendarOpen:{state:!0},_calendarYear:{state:!0},_calendarMonth0:{state:!0},_exportScope:{state:!0},_editRunOpen:{state:!0},_runDraft:{state:!0},_savingRun:{state:!0},_editingEntry:{state:!0},_confirmDeleteEntryId:{state:!0},_confirmDeleteSnapshotPath:{state:!0},_confirmLightboxDelete:{state:!0},_capturingSnapshot:{state:!0},_submitting:{state:!0},_downloading:{state:!0},_feedbackText:{state:!0},_feedbackKind:{state:!0},_error:{state:!0},_mediaUrls:{state:!0},_lightbox:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-journal-card"}}connectedCallback(){super.connectedCallback(),typeof window<"u"&&window.addEventListener("keydown",this._onKeyDownBound),this._payload?.found&&this.updateComplete.then(()=>{this.isConnected&&this._observeOrHydrateMedia()})}updated(){this.isConnected&&this._payload?.found&&this._observeOrHydrateMedia()}disconnectedCallback(){super.disconnectedCallback(),typeof window<"u"&&window.removeEventListener("keydown",this._onKeyDownBound),this._teardownMediaLoader()}_teardownMediaLoader(){this._mediaLoader.teardown()}setConfig(t){this._config=t||{},this._lastSignature="",this._retryAfterMs=0,this._hass&&this._loadJournal(void 0,!0)}set hass(t){if(this._hass=t,!t)return;let e=this._stateSignature(t);(e!==this._lastSignature||!this._payload&&!this._loading&&Date.now()>=this._retryAfterMs)&&(this._lastSignature=e,this._loadJournal())}get hass(){return this._hass}getCardSize(){return 6}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return ot(this._hass,this._config.language)}_stateSignature(t){let e=this._resolvedLang(),a=this._payload?.status_entity_id||this._config.entity||"",n=this._payload?.phase_entity_id||"",s=a&&t.states?.[a]?.state||"",p=n&&t.states?.[n]?.state||"";return`${e}|${this._selectedRunId||""}|${s}|${p}`}_syncCalendarAnchor(t){let e=t.finished_at||t.started_at,a=e?Date.parse(e):Date.now(),n=Number.isFinite(a)?new Date(a):new Date;this._calendarYear=n.getFullYear(),this._calendarMonth0=n.getMonth()}_applyJournalPayload(t){let e=this._payload?.selected_run?.run_id||null,a=t.selected_run?.run_id||null;e&&a&&e!==a&&(this._teardownMediaLoader(),this._selectedDateKey=null,this._selectedPhaseFilter=null,this._editRunOpen=!1,this._editingEntry=null,this._confirmDeleteEntryId=null,this._confirmDeleteSnapshotPath=null),this._payload=t,this._error=null,this._retryAfterMs=0,t.found&&t.selected_run&&(this._selectedRunId=t.selected_run.run_id,(!e||e!==a)&&this._syncCalendarAnchor(t.selected_run),!t.can_capture_snapshot_now&&this._photoMode==="capture"&&(this._photoMode="none"),!t.has_latest_snapshot&&this._photoMode==="latest"&&(this._photoMode="none"),typeof IntersectionObserver!="function"&&this._hydrateMediaUrls(t)),this._hass&&(this._lastSignature=this._stateSignature(this._hass))}_syncPushSubscription(t,e=!1){if(!this._hass?.connection?.subscribeMessage)return!1;let a=this._resolvedLang(),n=t!==void 0?t:this._selectedRunId,s={language:a};this._config.growbox&&(s.growbox=this._config.growbox),this._config.entity&&(s.entity_id=this._config.entity),n&&(s.run_id=n);let p=`${a}|${this._config.growbox||""}|${this._config.entity||""}|${n||""}`;return this._wsSub.sync(this._hass,p,s),e&&this._wsSub.refresh(),!0}async _loadJournal(t,e=!1){if(this._syncPushSubscription(t,e)||!this._hass||typeof this._hass.callWS!="function"||!e&&this._loading&&t===void 0)return;let a=++this._fetchSeq;this._loading=!0;try{let n={type:"kraut_control/journal",language:this._resolvedLang()};this._config.growbox&&(n.growbox=this._config.growbox),this._config.entity&&(n.entity_id=this._config.entity);let s=t!==void 0?t:this._selectedRunId;s&&(n.run_id=s);let p=await this._hass.callWS(n);if(a!==this._fetchSeq)return;this._applyJournalPayload(p)}catch(n){if(a!==this._fetchSeq)return;this._error=S(n),this._retryAfterMs=Date.now()+15e3}finally{a===this._fetchSeq&&(this._loading=!1)}}_observeOrHydrateMedia(){this._mediaLoader.observeOrHydrate(this._payload)}_hydrateMediaUrls(t){this._mediaLoader.hydratePayload(t)}_enqueueMediaFetch(t,e){this._mediaLoader.enqueue(t,e)}_onImageError(t){this._mediaLoader.onImageError(t)}_onRunSwitch(t){let a=t.target?.value||null;this._selectedRunId=a,this._feedbackText="",this._feedbackKind="",this._composerOpen=!1,this._editRunOpen=!1,this._selectedDateKey=null,this._selectedPhaseFilter=null,this._editingEntry=null,this._confirmDeleteEntryId=null,this._confirmDeleteSnapshotPath=null,this._teardownMediaLoader(),this._loadJournal(a,!0)}_toggleComposer(t){this._composerOpen=!this._composerOpen,this._composerOpen&&(this._editRunOpen=!1,this._noteTimestamp=t.status==="completed"?z(t.finished_at||t.started_at):"",t.status==="completed"&&(this._photoMode="none"))}_toggleEditRun(t){this._editRunOpen=!this._editRunOpen,this._editRunOpen&&(this._composerOpen=!1,this._runDraft={runName:t.run_name||"",cultivar:t.cultivar||"",breeder:t.breeder||"",geneticsType:t.genetics_type||"photoperiod",plantCount:t.plant_count!=null?String(t.plant_count):"",substrateNote:t.substrate_note||"",dryYieldGrams:t.dry_yield_grams!=null?String(t.dry_yield_grams):""})}async _onSaveRunMetadata(t){t.preventDefault();let e=this._payload,a=e?.selected_run,n=this._runDraft,s=e?.status_entity_id||this._config.entity,p=e?.labels||{};if(!(!this._hass||!s||!a||!n||this._savingRun)){this._savingRun=!0,this._feedbackText="",this._feedbackKind="";try{await ht(this._hass,s,a.run_id,n),this._editRunOpen=!1,w(p.run_updated||"Run metadata saved.",{host:this,kind:"success"}),await this._loadJournal(a.run_id,!0)}catch(o){let d=S(o);this._feedbackText=`${p.save_error||"Could not save:"} ${d}`,this._feedbackKind="is-error"}finally{this._savingRun=!1}}}async _onSubmitEntry(t){t.preventDefault();let e=this._payload,a=e?.selected_run,n=e?.status_entity_id||this._config.entity,s=this._noteText.trim(),p=e?.labels||{};if(!(!this._hass||!n||!a||!s||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{let{snapshotStatus:o,isoTimestamp:d}=await mt(this._hass,n,{runId:a.run_id,isArchivedRun:a.status==="completed",text:s,category:this._category,noteTimestamp:this._noteTimestamp,photoMode:this._photoMode});if(this._noteText="",this._noteTimestamp="",this._photoMode="none",this._composerOpen=!1,o==="dark_period_flowering_guard"){let m=p.saved_photo_blocked_flower||"Entry saved \u2014 live photo blocked during flowering dark period.";this._feedbackText=m,this._feedbackKind="is-warn",w(m,{host:this,kind:"warning",durationMs:5500})}else if(o==="dark_period_guard"){let m=p.saved_photo_blocked_dark||"Entry saved \u2014 live photo skipped during lights-off.";this._feedbackText=m,this._feedbackKind="is-warn",w(m,{host:this,kind:"warning",durationMs:5500})}else o==="captured"?w(p.saved_with_photo||"Entry & photo saved.",{host:this,kind:"success"}):o==="skipped_backdated"||d?w(p.saved_backdated||"Backdated journal entry saved.",{host:this,kind:"success"}):w(p.saved_ok||"Entry saved.",{host:this,kind:"success"});await this._loadJournal(a.run_id,!0)}catch(o){let d=S(o);this._feedbackText=`${p.save_error||"Could not save entry:"} ${d}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}_startEditEntry(t){t.entry_id&&(this._confirmDeleteEntryId=null,this._editingEntry={entryId:t.entry_id,category:t.category||"note",text:t.text||"",timestampLocal:z(t.timestamp_utc)})}async _onSaveEntryEdit(t){t.preventDefault();let e=this._payload,a=e?.selected_run,n=this._editingEntry,s=e?.status_entity_id||this._config.entity,p=e?.labels||{};if(!this._hass||!s||!a||!n||this._submitting)return;let o=n.text.trim();if(o){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{await gt(this._hass,s,a.run_id,n,o),this._editingEntry=null,w(p.entry_updated||"Journal entry updated.",{host:this,kind:"success"}),await this._loadJournal(a.run_id,!0)}catch(d){let m=S(d);this._feedbackText=`${p.save_error||"Could not save entry:"} ${m}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onDeleteEntry(t){let e=this._payload,a=e?.selected_run,n=e?.status_entity_id||this._config.entity,s=e?.labels||{};if(!(!this._hass||!n||!a||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{await _t(this._hass,n,a.run_id,t),this._confirmDeleteEntryId=null,this._editingEntry?.entryId===t&&(this._editingEntry=null),w(s.entry_deleted||"Journal entry deleted.",{host:this,kind:"success"}),await this._loadJournal(a.run_id,!0)}catch(p){let o=S(p);this._feedbackText=`${s.delete_error||"Delete failed:"} ${o}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onCaptureSnapshotNow(){let t=this._payload,e=t?.selected_run,a=t?.status_entity_id||this._config.entity,n=t?.labels||{};if(!(!this._hass||!a||!e||!t?.can_capture_snapshot_now||this._capturingSnapshot)){this._capturingSnapshot=!0,this._feedbackText="",this._feedbackKind="";try{await ft(this._hass,a),w(n.snapshot_captured||"Snapshot captured.",{host:this,kind:"success"}),await this._loadJournal(e.run_id,!0)}catch(s){let p=S(s);this._feedbackText=`${n.snapshot_capture_error||"Snapshot failed:"} ${p}`,this._feedbackKind="is-error"}finally{this._capturingSnapshot=!1}}}async _onDeleteSnapshot(t){let e=this._payload,a=e?.selected_run,n=e?.status_entity_id||this._config.entity,s=e?.labels||{};if(!(!this._hass||!n||!a||!t||this._submitting)){this._submitting=!0,this._feedbackText="",this._feedbackKind="";try{await bt(this._hass,n,a.run_id,t),this._confirmDeleteSnapshotPath=null,this._confirmLightboxDelete=!1,this._lightbox?.filePath===t&&this._closeLightbox(),w(s.snapshot_deleted||"Photo deleted.",{host:this,kind:"success"}),await this._loadJournal(a.run_id,!0)}catch(p){let o=S(p);this._feedbackText=`${s.delete_error||"Delete failed:"} ${o}`,this._feedbackKind="is-error"}finally{this._submitting=!1}}}async _onDownloadReport(t){let e=this._payload,a=e?.status_entity_id||this._config.entity,n=e?.selected_run,s=e?.labels||{};if(!(!this._hass||!n||this._downloading)){this._downloading=!0,this._feedbackText=s.downloading||"Preparing report\u2026",this._feedbackKind="";try{let p=this._exportScope==="all"&&(e?.runs?.length??0)>1,o=p?"all":n.status==="active"?"current":n.run_id,d;if(t==="zip"){let u=p?e?.export_zip_all_url||(e?.entry_id?`/api/kraut_control/export_zip/${e.entry_id}/all`:""):n.export_zip_url||e?.export_zip_url||(e?.entry_id?`/api/kraut_control/export_zip/${e.entry_id}/${n.run_id}`:"");d=(await lt(this._hass,{url:u,growboxName:e.growbox||"Growbox",runSelection:o})).filename}else{if(!a)return;d=(await ct(this._hass,{entityId:a,growboxName:e.growbox||"Growbox",runSelection:o,format:t})).filename}let m=(s.downloaded||"Downloaded {filename}").replace("{filename}",d);this._feedbackText="",this._feedbackKind="",w(m,{host:this,kind:"success"})}catch(p){let o=S(p);this._feedbackText=`${s.download_error||"Download failed:"} ${o}`,this._feedbackKind="is-error"}finally{this._downloading=!1}}}_setLightbox(t){if(!this._lightbox){let e=this.shadowRoot?.activeElement||(typeof document<"u"?document.activeElement:null);this._lightboxTrigger=e}this._confirmLightboxDelete=!1,this._lightbox=t,this.updateComplete.then(()=>{this.shadowRoot?.querySelector('[data-close-lightbox="true"]')?.focus?.()})}_closeLightbox(){this._lightbox=null,this._confirmLightboxDelete=!1;let t=this._lightboxTrigger;this._lightboxTrigger=null,t&&typeof t.focus=="function"&&this.updateComplete.then(()=>t.focus())}_openSnapshotLightbox(t){let a=(this._payload?.snapshots||[])[t];if(!a?.image_url)return;this._enqueueMediaFetch(a.image_url,{priority:!0});let s=(this._payload?.labels||{}).day_prefix||"Day",p=L(a),o=E(a.captured_at,this._resolvedLang());this._setLightbox({path:a.image_url,filePath:a.file_path||null,title:`${s} ${a.run_day} \xB7 ${a.phase_label}`,subtitle:[o,p].filter(Boolean).join(" \xB7 "),snapshotIndex:t})}_openPhotoUrlLightbox(t){if(!t.image_url)return;let a=(this._payload?.snapshots||[]).findIndex(d=>d.image_url===t.image_url);if(a>=0){this._openSnapshotLightbox(a);return}this._enqueueMediaFetch(t.image_url,{priority:!0});let s=(this._payload?.labels||{}).day_prefix||"Day",p=L(t),o=E(t.timestamp_utc,this._resolvedLang());this._setLightbox({path:t.image_url,filePath:t.file_path||t.snapshot_path||null,title:`${s} ${t.run_day??1} \xB7 ${t.phase_label}`,subtitle:[o,p].filter(Boolean).join(" \xB7 "),snapshotIndex:null})}_openTimelapseLightbox(t){if(!t.timelapse_url)return;this._enqueueMediaFetch(t.timelapse_url,{priority:!0});let e=this._payload?.labels||{};this._setLightbox({path:t.timelapse_url,filePath:null,title:`${e.timelapse_title||"Run Timelapse"} \xB7 ${t.run_id}`,subtitle:`${t.snapshot_count} ${e.photos_unit||"photos"}`,snapshotIndex:null})}_stepLightbox(t){let e=this._lightbox,a=this._payload?.snapshots||[];if(!e||e.snapshotIndex==null||a.length<2)return;let n=(e.snapshotIndex+t+a.length)%a.length;this._openSnapshotLightbox(n)}_runOptionLabel(t,e){let a=t.status==="active"?e.status_active||"Active":e.status_completed||"Archived",n=t.run_name?` \u2014 ${t.run_name}`:"";return`${t.run_id}${n} (${a} \xB7 ${t.total_days} ${e.days_unit||"d"})`}_geneticsLabel(t,e){let a=String(t||"").trim().toLowerCase();return a?a==="autoflower"?e.genetics_autoflower||"Autoflower":a==="photoperiod"?e.genetics_photoperiod||"Photoperiod":t||null:null}_shiftCalendarMonth(t){let e=new Date(this._calendarYear,this._calendarMonth0+t,1);this._calendarYear=e.getFullYear(),this._calendarMonth0=e.getMonth()}_toggleDaySelection(t){this._selectedDateKey=this._selectedDateKey===t?null:t}_togglePhaseSelection(t){this._selectedPhaseFilter=this._selectedPhaseFilter===t?null:t}_renderEditRunPanel(t,e){return yt({open:this._editRunOpen,draft:this._runDraft,saving:this._savingRun,run:t,labels:e,onClose:()=>{this._editRunOpen=!1},onUpdateField:(a,n)=>{this._runDraft&&(this._runDraft={...this._runDraft,[a]:n})},onSubmit:a=>{this._onSaveRunMetadata(a)}})}_renderComposer(t,e,a){return vt({open:this._composerOpen,payload:t,run:e,entityId:t.status_entity_id||this._config.entity,category:this._category,noteText:this._noteText,noteTimestamp:this._noteTimestamp,photoMode:this._photoMode,submitting:this._submitting,labels:a,onClose:()=>{this._composerOpen=!1},onCategoryChange:n=>{this._category=n},onNoteTextChange:n=>{this._noteText=n},onNoteTimestampChange:n=>{this._noteTimestamp=n,n.trim()&&(this._photoMode="none")},onPhotoModeToggle:n=>{this._photoMode=this._photoMode===n?"none":n},onSubmit:n=>{this._onSubmitEntry(n)}})}_renderMacroTimeline(t,e){return $t({model:t,lang:this._resolvedLang(),labels:e,calendarOpen:this._calendarOpen,calendarYear:this._calendarYear,calendarMonth0:this._calendarMonth0,selectedPhaseFilter:this._selectedPhaseFilter,selectedDateKey:this._selectedDateKey,onToggleCalendar:()=>{this._calendarOpen=!this._calendarOpen},onTogglePhase:a=>this._togglePhaseSelection(a),onToggleDay:a=>this._toggleDaySelection(a),onShiftCalendarMonth:a=>this._shiftCalendarMonth(a)})}_renderDaySummary(t,e){return kt({bucket:t,allSnapshots:this._payload?.snapshots||[],mediaUrls:this._mediaUrls,lang:this._resolvedLang(),labels:e,onClearDayFilter:()=>{this._selectedDateKey=null},onOpenSnapshot:a=>this._openSnapshotLightbox(a),onImageError:a=>this._onImageError(a)})}_renderGallery(t,e,a,n){return jt({payload:t,run:e,snapshots:a,mediaUrls:this._mediaUrls,capturingSnapshot:this._capturingSnapshot,labels:n,onCaptureSnapshotNow:()=>{this._onCaptureSnapshotNow()},onOpenTimelapse:s=>this._openTimelapseLightbox(s),onOpenSnapshot:s=>this._openSnapshotLightbox(s),onImageError:s=>this._onImageError(s)})}_renderTimelineItem(t,e,a){let n=this._resolvedLang(),s=E(t.timestamp_utc,n),p=a.day_prefix||"Day",o=L(t),d=t.image_url?this._mediaUrls[t.image_url]:null;if(t.kind==="phase"){let y=t.duration_days!=null?`${t.duration_days} ${a.days_unit||"d"}`:a.phase_ongoing||"ongoing";return l` <div class="jr-item is-phase" data-timeline-kind="phase"><div class="jr-item-body"><div class="jr-item-top"><span class="jr-badge"><ha-icon icon="mdi:sprout-outline"></ha-icon> ${t.phase_label} · ${y} </span><span>${s}</span></div> ${t.custom_recipe_name?l`<div class="jr-climate-line">
                  ${a.recipe_label||"Recipe"}: ${t.custom_recipe_name}
                </div>`:h} </div></div> `}if(t.kind==="snapshot"){let y=t.file_path||"",k=!!y&&this._confirmDeleteSnapshotPath===y;return l` <div class="jr-item is-snapshot" data-timeline-kind="snapshot"><div class="jr-item-body"><div class="jr-item-top"><span class="jr-badge"><ha-icon icon="mdi:camera-outline"></ha-icon> ${p} ${t.run_day??1} · ${t.phase_label} </span><span class="jr-item-right"><span>${s}</span> ${y?l`
                      <button
                        type="button"
                        class="jr-icon-btn is-danger"
                        data-delete-snapshot=${y}
                        aria-label=${a.delete_snapshot_btn||"Delete photo"}
                        title=${a.delete_snapshot_btn||"Delete photo"}
                        @click=${()=>{this._confirmDeleteSnapshotPath=k?null:y}}
                      >
                        <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                      </button>
                    `:h} </span></div> ${o?l`<div class="jr-climate-line">${o}</div>`:h} ${k?l`
                  <div class="jr-confirm-bar" data-confirm-delete-snapshot=${y}>
                    <span>${a.confirm_delete_snapshot||"Delete this photo permanently?"}</span>
                    <span class="jr-confirm-actions">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${()=>{this._confirmDeleteSnapshotPath=null}}
                      >
                        ${a.cancel_btn||"Cancel"}
                      </button>
                      <button
                        type="button"
                        class="jr-chip-btn is-danger"
                        data-confirm-snapshot-yes=${y}
                        ?disabled=${this._submitting}
                        @click=${()=>this._onDeleteSnapshot(y)}
                      >
                        ${a.confirm_yes||"Delete"}
                      </button>
                    </span>
                  </div>
                `:h} </div> ${t.image_url?l`
                <button
                  type="button"
                  class="jr-inline-photo"
                  data-media-path=${t.image_url}
                  aria-label=${a.open_photo||"Open photo"}
                  @click=${()=>this._openPhotoUrlLightbox(t)}
                >
                  ${d?l`<img
                        src=${d}
                        alt=${t.phase_label}
                        @error=${()=>this._onImageError(t.image_url)}
                      />`:l`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
                </button>
              `:h} </div> `}let m=I[t.category||"note"]||"#607d8b",u=t.entry_id||"",f=!!u&&this._editingEntry?.entryId===u,j=!!u&&this._confirmDeleteEntryId===u,D=e.categories||[];return l` <div class="jr-item is-journal" style="--cat-color: ${m}" data-timeline-kind="journal" data-entry-id=${u||h} ><div class="jr-item-body"><div class="jr-item-top"><span class="jr-badge"><span class="jr-dot" style="--cat-color: ${m}"></span> ${t.category_label||t.category} · ${p} ${t.run_day??1} · ${t.phase_label} </span><span class="jr-item-right"><span>${s}</span> ${u?l`
                    <button
                      type="button"
                      class="jr-icon-btn"
                      data-edit-entry=${u}
                      aria-label=${a.edit_entry_btn||"Edit entry"}
                      title=${a.edit_entry_btn||"Edit entry"}
                      @click=${()=>{f?this._editingEntry=null:this._startEditEntry(t)}}
                    >
                      <ha-icon icon="mdi:pencil-outline"></ha-icon>
                    </button>
                    <button
                      type="button"
                      class="jr-icon-btn is-danger"
                      data-delete-entry=${u}
                      aria-label=${a.delete_entry_btn||"Delete entry"}
                      title=${a.delete_entry_btn||"Delete entry"}
                      @click=${()=>{this._editingEntry=null,this._confirmDeleteEntryId=j?null:u}}
                    >
                      <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                    </button>
                  `:h} </span></div> ${f&&this._editingEntry?l`
                <form
                  class="jr-panel"
                  data-edit-entry-form=${u}
                  @submit=${this._onSaveEntryEdit}
                >
                  <div class="jr-cat-pills">
                    ${D.map(y=>{let k=I[y.id]||"#607d8b",C=this._editingEntry?.category===y.id;return l`
                        <button
                          type="button"
                          class="jr-cat-pill ${C?"is-selected":""}"
                          style="--cat-color: ${k}"
                          data-edit-cat=${y.id}
                          @click=${()=>{this._editingEntry&&(this._editingEntry={...this._editingEntry,category:y.id})}}
                        >
                          <span class="jr-dot"></span>
                          ${y.label}
                        </button>
                      `})}
                  </div>
                  <textarea
                    class="jr-textarea"
                    data-edit-text=${u}
                    maxlength="1000"
                    .value=${this._editingEntry.text}
                    @input=${y=>{this._editingEntry&&(this._editingEntry={...this._editingEntry,text:y.target.value})}}
                  ></textarea>
                  <div class="jr-field">
                    <label>${a.date_time_label||"Date & time"}</label>
                    <input
                      class="jr-input"
                      type="datetime-local"
                      data-edit-ts=${u}
                      .value=${this._editingEntry.timestampLocal}
                      @input=${y=>{this._editingEntry&&(this._editingEntry={...this._editingEntry,timestampLocal:y.target.value})}}
                    />
                  </div>
                  <div class="jr-composer-foot">
                    <div class="jr-form-btns">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${()=>{this._editingEntry=null}}
                      >
                        ${a.cancel_btn||"Cancel"}
                      </button>
                      <button
                        type="submit"
                        class="jr-submit-btn"
                        data-save-entry-edit=${u}
                        ?disabled=${this._submitting||!this._editingEntry.text.trim()}
                      >
                        ${a.save_changes_btn||"Save changes"}
                      </button>
                    </div>
                  </div>
                </form>
              `:l`<div class="jr-item-text">${t.text}</div>`} ${o?l`<div class="jr-climate-line">${o}</div>`:h} ${j?l`
                <div class="jr-confirm-bar" data-confirm-delete-entry=${u}>
                  <span>${a.confirm_delete_entry||"Delete this journal entry?"}</span>
                  <span class="jr-confirm-actions">
                    <button
                      type="button"
                      class="jr-chip-btn"
                      @click=${()=>{this._confirmDeleteEntryId=null}}
                    >
                      ${a.cancel_btn||"Cancel"}
                    </button>
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-confirm-entry-yes=${u}
                      ?disabled=${this._submitting}
                      @click=${()=>this._onDeleteEntry(u)}
                    >
                      ${a.confirm_yes||"Delete"}
                    </button>
                  </span>
                </div>
              `:h} </div> ${t.image_url?l`
              <button
                type="button"
                class="jr-inline-photo"
                data-media-path=${t.image_url}
                aria-label=${a.open_photo||"Open photo"}
                @click=${()=>this._openPhotoUrlLightbox(t)}
              >
                ${d?l`<img
                      src=${d}
                      alt=${t.phase_label}
                      @error=${()=>this._onImageError(t.image_url)}
                    />`:l`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
              </button>
            `:h} </div> `}_renderLightbox(t){return xt({lightbox:this._lightbox,snapshots:this._payload?.snapshots||[],mediaUrls:this._mediaUrls,confirmDelete:this._confirmLightboxDelete,submitting:this._submitting,labels:t,onClose:()=>this._closeLightbox(),onToggleConfirmDelete:()=>{this._confirmLightboxDelete=!this._confirmLightboxDelete},onCancelDelete:()=>{this._confirmLightboxDelete=!1},onConfirmDelete:e=>{this._onDeleteSnapshot(e)},onStep:e=>this._stepLightbox(e),onImageError:e=>this._onImageError(e)})}render(){let t=this._payload,e=t?.labels||{},a=this._config.show_header!==!1;if(this._error)return l`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;if(!t)return l`<ha-card><div class="jr-empty">${e.loading||"Loading journal\u2026"}</div></ha-card>`;if(!t.found||!t.selected_run)return l` <ha-card><div class="jr-empty"> ${t.empty_message||e.empty_no_growbox||"No loaded KrautControl growbox found."} </div></ha-card> `;let n=t.selected_run,s=t.runs||[n],p=ut(n,t.phases,t.snapshots,t.timeline),o=this._selectedDateKey?p.daysByDate.get(this._selectedDateKey):void 0,m=(t.timeline||[]).filter(x=>!(this._filter!=="all"&&x.kind!==this._filter||this._selectedPhaseFilter&&x.phase!==this._selectedPhaseFilter||this._selectedDateKey&&T(x.timestamp_utc)!==this._selectedDateKey)),u=this._newestFirst?m:[...m].reverse(),f=this._downloading||!(t.status_entity_id||this._config.entity),j=!!(n.export_zip_url||t.export_zip_url||t.entry_id),D=this._geneticsLabel(n.genetics_type,e),y=String(n.genetics_type||"").trim().toLowerCase()==="autoflower",k=[];n.cultivar&&k.push(l`<span class="jr-meta-item"><strong>${n.cultivar}</strong></span>`),n.breeder&&k.push(l`<span class="jr-meta-item">${n.breeder}</span>`),typeof n.plant_count=="number"&&n.plant_count>0&&k.push(l`<span class="jr-meta-item">${n.plant_count} ${e.plants_unit||"plants"}</span>`),n.substrate_note&&k.push(l`<span class="jr-meta-item">${n.substrate_note}</span>`);let C=this._selectedPhaseFilter?p.segments.find(x=>x.phase===this._selectedPhaseFilter)?.phaseLabel||this._selectedPhaseFilter:null;return l` <ha-card> ${a?l`
              <div class="jr-header">
                <div class="jr-title">
                  <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  ${e.title||"Grow Journal & Timeline"} · ${t.growbox}
                </div>
              </div>
            `:h} <div class="jr-toolbar"><div class="jr-run-controls"><select class="jr-select kc-select" id="jr-run-select" aria-label=${e.run_switcher_label||"Select grow run"} .value=${n.run_id} @change=${this._onRunSwitch} > ${s.map(x=>l`
                  <option value=${x.run_id} ?selected=${x.run_id===n.run_id}>
                    ${this._runOptionLabel(x,e)}
                  </option>
                `)} </select><button type="button" class="jr-chip-btn ${this._editRunOpen?"is-active":""}" data-toggle-edit-run="true" aria-expanded=${this._editRunOpen?"true":"false"} @click=${()=>this._toggleEditRun(n)} ><ha-icon icon="mdi:pencil-outline"></ha-icon> ${e.edit_run_btn||"Edit run"} </button></div><div class="jr-actions-right"><button type="button" class="jr-chip-btn is-primary" data-toggle-composer="true" aria-expanded=${this._composerOpen?"true":"false"} @click=${()=>this._toggleComposer(n)} ><ha-icon icon=${this._composerOpen?"mdi:minus":"mdi:plus"}></ha-icon> ${e.new_entry_btn||"New entry"} </button><div class="jr-dl-group"> ${s.length>1?l`
                    <button
                      type="button"
                      class="jr-chip-btn ${this._exportScope==="all"?"is-active":""}"
                      data-export-scope="true"
                      aria-pressed=${this._exportScope==="all"?"true":"false"}
                      @click=${()=>{this._exportScope=this._exportScope==="all"?"run":"all"}}
                    >
                      ${this._exportScope==="all"?e.export_scope_all||"All runs":e.export_scope_run||"This run"}
                    </button>
                  `:h} <button type="button" class="jr-chip-btn" data-journal-export="markdown" ?disabled=${f} @click=${()=>this._onDownloadReport("markdown")} ><ha-icon icon="mdi:download-outline"></ha-icon> MD </button><button type="button" class="jr-chip-btn" data-journal-export="json" ?disabled=${f} @click=${()=>this._onDownloadReport("json")} ><ha-icon icon="mdi:download-outline"></ha-icon> JSON </button> ${j?l`
                    <button
                      type="button"
                      class="jr-chip-btn"
                      data-journal-export="zip"
                      ?disabled=${this._downloading}
                      @click=${()=>this._onDownloadReport("zip")}
                    >
                      <ha-icon icon="mdi:folder-zip-outline"></ha-icon>
                      ${e.export_zip_btn||"ZIP"}
                    </button>
                    <kc-tooltip
                      label=${e.export_zip_btn||"ZIP"}
                      text=${e.export_zip_tooltip||"ZIP bundle with Markdown, JSON, photos & timelapse"}
                    ></kc-tooltip>
                  `:h} </div></div></div><div class="jr-kpis"><span class="jr-kpi ${n.status==="active"?"is-active-run":""}"><ha-icon icon=${n.status==="active"?"mdi:check-circle-outline":"mdi:archive-check-outline"} ></ha-icon> ${n.status==="active"?n.active_phase_label||e.status_active||"Active":e.status_completed||"Archived"} </span> ${D?l`
                <span
                  class="jr-kpi is-genetics ${y?"is-auto":""}"
                  data-genetics-badge="true"
                  data-genetics-type=${String(n.genetics_type||"")}
                >
                  <ha-icon
                    icon=${y?"mdi:sprout":"mdi:sun-clock-outline"}
                  ></ha-icon>
                  ${D}
                </span>
              `:h} <span class="jr-kpi">${e.day_prefix||"Day"} ${n.total_days}</span> ${n.flower_days>0?l`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:flower-outline"></ha-icon>
                  ${n.flower_days} ${e.days_unit||"d"}
                </span>
              `:h} <span class="jr-kpi"><ha-icon icon="mdi:flash-outline"></ha-icon> ${n.total_energy_kwh} kWh </span> ${typeof n.dry_yield_grams=="number"&&n.dry_yield_grams>0?l`
                <span class="jr-kpi" data-yield-badge="true">
                  <ha-icon icon="mdi:scale-balance"></ha-icon>
                  ${n.dry_yield_grams} ${e.yield_unit||"g dry"}
                </span>
              `:h} ${typeof n.yield_grams_per_kwh=="number"&&Number.isFinite(n.yield_grams_per_kwh)?l`
                <span class="jr-kpi is-efficiency" data-efficiency-badge="true">
                  ${n.yield_grams_per_kwh.toFixed(2)} g/kWh
                </span>
              `:h} ${n.average_stability_score!=null?l`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:shield-check-outline"></ha-icon>
                  ${n.average_stability_score}%
                </span>
              `:h} <span class="jr-kpi"><ha-icon icon="mdi:note-text-outline"></ha-icon> ${n.journal_count} </span><span class="jr-kpi"><ha-icon icon="mdi:camera-outline"></ha-icon> ${n.snapshot_count} </span></div> ${k.length?l`<div class="jr-meta-line" data-run-meta-line="true">${k}</div>`:h} ${this._renderEditRunPanel(n,e)} ${this._renderComposer(t,n,e)} ${this._feedbackText&&(this._feedbackKind==="is-error"||this._feedbackKind==="is-warn")?l`<div
              class="jr-feedback kc-alert ${this._feedbackKind}"
              role=${this._feedbackKind==="is-error"?"alert":"status"}
            >
              <span>${this._feedbackText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label="Dismiss"
                @click=${()=>{this._feedbackText="",this._feedbackKind=""}}
              >
                ✕
              </button>
            </div>`:this._feedbackText?l`<div class="jr-feedback ${this._feedbackKind}" role="status">
                ${this._feedbackText}
              </div>`:h} ${this._renderMacroTimeline(p,e)} ${this._renderDaySummary(o,e)} ${n.notes?l`<div class="jr-run-notes">
              <strong>${e.closing_notes||"Closing notes"}:</strong> ${n.notes}
            </div>`:h} ${this._renderGallery(t,n,t.snapshots||[],e)} <div class="jr-filters"><div class="jr-filter-pills"> ${[["all",e.filter_all||"All"],["journal",e.filter_notes||"Notes"],["phase",e.filter_phases||"Phases"],["snapshot",e.filter_photos||"Photos"]].map(([x,O])=>l`
                <button
                  type="button"
                  class="jr-chip-btn ${this._filter===x?"is-active":""}"
                  data-filter=${x}
                  aria-pressed=${this._filter===x?"true":"false"}
                  @click=${()=>{this._filter=x}}
                >
                  ${O}
                </button>
              `)} ${C?l`
                  <button
                    type="button"
                    class="jr-chip-btn is-active"
                    data-clear-phase-filter="true"
                    @click=${()=>{this._selectedPhaseFilter=null}}
                  >
                    ${C} ✕
                  </button>
                `:h} </div><button type="button" class="jr-chip-btn" data-toggle-sort="true" aria-pressed=${this._newestFirst?"true":"false"} @click=${()=>{this._newestFirst=!this._newestFirst}} > ${this._newestFirst?`\u2193 ${e.sort_newest||"Newest"}`:`\u2191 ${e.sort_oldest||"Oldest"}`} </button></div> ${u.length?l`
              <div class="jr-timeline">
                ${u.map(x=>this._renderTimelineItem(x,t,e))}
              </div>
            `:l`<div class="jr-empty">${e.empty_timeline||"No journal entries or milestones yet."}</div>`} </ha-card> ${this._renderLightbox(e)} `}};Z("kraut-control-journal-card",H);V({type:"kraut-control-journal-card",name:"KrautControl Grow Journal & Photo Timeline",description:"Run switcher, editable run metadata, backdatable grow notes with automatic climate context, two-level interactive phase/calendar timeline, authenticated camera snapshot gallery, and MD/JSON/ZIP downloads.",preview:!0});export{H as KrautControlJournalCard,Pt as MAX_CACHED_OBJECT_URLS,Tt as MAX_CONCURRENT_MEDIA_FETCHES,L as formatClimateContext,E as formatJournalTimestamp};
