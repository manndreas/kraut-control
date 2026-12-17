// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
import{a as k}from"./chunk-EAV545ZR.js";import{a as w,c as S}from"./chunk-KDFBSNMC.js";import{a as f,b as c,e as d,f as m,g as p,h as b,j as y,k as x}from"./chunk-ZAEQCDM7.js";import{a as g,b as _}from"./chunk-EHKR5ERT.js";var K=6e4;function M(r,i){let t=i.trim();if(!t)return r||"/";if(t.startsWith("/"))return t;let e=(r||"").replace(/\/+$/,"").split("/").filter(Boolean);return e.length>=2?`/${e.slice(0,-1).join("/")}/${t}`:e.length===1?`/${e[0]}/${t}`:`/${t}`}function j(r){let i=r.labels??{},t=Math.max(1,Number(r.run_day??1)),a=Math.max(0,Number(r.snapshot_count??0)),e=Math.max(0,Number(r.journal_count??0)),n=[(i.day_count??"Day {count}").replace("{count}",String(t))];if(r.has_camera||a>0){let o=a===1?i.photo_singular??"{count} photo":i.photo_plural??"{count} photos";n.push(o.replace("{count}",String(a)))}let s=e===1?i.note_singular??"{count} note":i.note_plural??"{count} notes";return n.push(s.replace("{count}",String(e))),n.join(" \xB7 ")}function T(r){let i=r.labels??{},t=Math.max(0,Number(r.devices_total??0)),a=Math.max(0,Number(r.devices_active??0)),e=Math.max(0,Number(r.devices_paused??0));if(t===0)return i.no_devices??"Offsets & tuning";let n=(i.active_count??"{count} active").replace("{count}",String(a)),s=(i.paused_count??"{count} paused").replace("{count}",String(e));return`${n} \xB7 ${s}`}var v=class extends m{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._timerId=null;this._config={},this._data=null,this._loading=!1,this._error=null,this._wsSub=new k(this,{subscribeType:"kraut_control/subscribe_nav_summary",fallbackType:"kraut_control/nav_summary",onData:t=>{this._data=t,this._loading=!1,this._error=null,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()},onError:t=>{this._loading=!1,this._error=p(t),this._retryAfterMs=Date.now()+3e4}})}static{this.styles=[b,y,x,f` ha-card{overflow: hidden;padding: 4px 0;background: var(--kc-surface-card);color: var(--primary-text-color)}.nav-list{display: flex;flex-direction: column}.nav-row{display: flex;align-items: center;gap: 12px;width: 100%;min-height: 56px;padding: 10px 14px;margin: 0;border: none;border-bottom: 1px solid var(--kc-divider);background: transparent;color: inherit;font: inherit;text-align: left;cursor: pointer;transition: background-color 0.14s ease}.nav-row:last-child{border-bottom: none}.nav-row:hover{background: var(--kc-surface-hover)}.nav-row:focus-visible{outline: none;box-shadow: inset var(--kc-focus-ring)}.nav-icon-wrap{width: 36px;height: 36px;border-radius: 50%;display: inline-flex;align-items: center;justify-content: center;flex-shrink: 0;background: color-mix( in srgb, var(--primary-color, #03a9f4) 14%, transparent );color: var(--primary-color, #03a9f4)}.nav-icon-wrap.is-journal{background: color-mix(in srgb, #26a69a 16%, transparent);color: #26a69a}.nav-icon-wrap.is-warn{background: color-mix( in srgb, var(--warning-color, #ff9800) 18%, transparent );color: var(--warning-color, #ff9800)}.nav-icon-wrap.is-danger{background: color-mix( in srgb, var(--error-color, #e53935) 18%, transparent );color: var(--error-color, #e53935)}.nav-icon-wrap ha-icon{--mdc-icon-size: 20px}.nav-text{flex: 1 1 auto;min-width: 0;display: flex;flex-direction: column;gap: 2px}.nav-title{font-size: var(--kc-font-m);font-weight: 600;line-height: 1.25;color: var(--primary-text-color)}.nav-sub{font-size: var(--kc-font-s);line-height: 1.3;color: var(--secondary-text-color);font-variant-numeric: tabular-nums}.nav-right{display: inline-flex;align-items: center;gap: 6px;flex-shrink: 0}.nav-badge{display: inline-flex;align-items: center;padding: 2px 8px;border-radius: var(--kc-radius-pill);font-size: var(--kc-font-xs);font-weight: 600;line-height: 1.3;font-variant-numeric: tabular-nums}.nav-badge.is-warn{background: color-mix( in srgb, var(--warning-color, #ff9800) 18%, transparent );color: var(--warning-color, #f57c00);border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent)}.nav-badge.is-danger{background: color-mix( in srgb, var(--error-color, #e53935) 16%, transparent );color: var(--error-color, #e53935);border: 1px solid color-mix(in srgb, var(--error-color, #e53935) 45%, transparent)}.nav-chevron{--mdc-icon-size: 20px;color: var(--secondary-text-color);opacity: 0.72}.nav-empty{padding: 12px 14px;font-size: var(--kc-font-m);color: var(--secondary-text-color)}.nav-err-wrap{padding: 10px 14px}`]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-nav-card",journal_path:"growbox-journal",devices_path:"growbox-devices"}}connectedCallback(){if(super.connectedCallback(),this._timerId===null){let t=setInterval(()=>{this._wsSub.isSubscribed||typeof document<"u"&&document.visibilityState==="hidden"||(this._lastFetchKey="",this._maybeRefresh())},K);S(t),this._timerId=t}}disconnectedCallback(){super.disconnectedCallback(),this._timerId!==null&&(clearInterval(this._timerId),this._timerId=null)}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto"}}_resolvedLang(){return w(this._hass,this._config.language)}_computeWatchKey(){let t=this._resolvedLang(),a=this._config.growbox||"",e=this._config.entity||"",n=this._hass?.states,s=this._data?.status_entity_id||e,o=this._data?.run_day_entity_id||"",u=this._data?.phase_entity_id||"",l=s&&n?n[s]:void 0,h=l?`${l.state}|${String(l.attributes?.excluded_actuators_count??"")}|${String(l.attributes?.manual_override_active??"")}|${l.last_updated??""}`:"",$=o&&n?n[o]?.state??"":"",C=u&&n?n[u]?.state??"":"",N=(this._data?.actuator_entity_ids??[]).map(E=>n?n[E]?.state??"":"").join(",");return`${t}|${a}|${e}|${h}|${$}|${C}|${N}`}_syncPushSubscription(){if(!this._hass?.connection?.subscribeMessage)return!1;let t=this._resolvedLang(),a={language:t};this._config.growbox&&(a.growbox=this._config.growbox),this._config.entity&&(a.entity_id=this._config.entity);let e=`${t}|${this._config.growbox||""}|${this._config.entity||""}`;return this._wsSub.sync(this._hass,e,a),!0}async _maybeRefresh(){if(this._syncPushSubscription()||!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let a=++this._fetchSeq;this._loading=!0,this._error=null;try{let e={type:"kraut_control/nav_summary",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox),this._config.entity&&(e.entity_id=this._config.entity);let n=await this._hass.callWS(e);if(a!==this._fetchSeq)return;this._data=n,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(e){if(a!==this._fetchSeq)return;this._error=p(e),this._retryAfterMs=Date.now()+15e3}finally{a===this._fetchSeq&&(this._loading=!1)}}_lbl(t,a){return this._data?.labels?.[t]??a}_navigate(t){if(!t||typeof window>"u")return;let a=M(window.location?.pathname??"",t);window.history&&typeof window.history.pushState=="function"&&window.history.pushState(null,"",a),window.dispatchEvent(new CustomEvent("location-changed",{detail:{replace:!1}}))}render(){if(this._error)return c` <ha-card><div class="nav-err-wrap"><div class="kc-alert is-error" role="alert"><span class="kc-alert-msg">${this._error}</span></div></div></ha-card> `;if(this._data&&!this._data.found)return c` <ha-card><div class="nav-empty"> ${this._data.empty_message||"No active KrautControl growbox found."} </div></ha-card> `;let t=this._data,a=this._config.journal_path,e=this._config.devices_path,n=this._config.show_devices!==!1&&!!e,s=Number(t?.devices_paused??0),o=Number(t?.devices_fault??0),u=t?j(t):this._lbl("loading","Loading\u2026"),l=t?T(t):this._lbl("loading","Loading\u2026"),h=o>0?"is-danger":s>0?"is-warn":"";return c` <ha-card><div class="nav-list"> ${a?c`
                <button
                  type="button"
                  class="nav-row"
                  data-nav="journal"
                  @click=${()=>this._navigate(a)}
                >
                  <span class="nav-icon-wrap is-journal" aria-hidden="true">
                    <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  </span>
                  <span class="nav-text">
                    <span class="nav-title">
                      ${this._lbl("journal_title","Journal & History")}
                    </span>
                    <span class="nav-sub">${u}</span>
                  </span>
                  <span class="nav-right" aria-hidden="true">
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
                    ></ha-icon>
                  </span>
                </button>
              `:d} ${n?c`
                <button
                  type="button"
                  class="nav-row"
                  data-nav="devices"
                  @click=${()=>this._navigate(e)}
                >
                  <span
                    class="nav-icon-wrap ${h}"
                    aria-hidden="true"
                  >
                    <ha-icon icon="mdi:devices"></ha-icon>
                  </span>
                  <span class="nav-text">
                    <span class="nav-title">
                      ${this._lbl("devices_title","Devices & Control")}
                    </span>
                    <span class="nav-sub">${l}</span>
                  </span>
                  <span class="nav-right">
                    ${o>0?c`
                          <span class="nav-badge is-danger">
                            ${this._lbl("fault_badge","{count} fault").replace("{count}",String(o))}
                          </span>
                        `:s>0?c`
                            <span class="nav-badge is-warn">
                              ${this._lbl("paused_badge","{count} paused").replace("{count}",String(s))}
                            </span>
                          `:d}
                    <ha-icon
                      class="nav-chevron"
                      icon="mdi:chevron-right"
                      aria-hidden="true"
                    ></ha-icon>
                  </span>
                </button>
              `:d} </div></ha-card> `}};g("kraut-control-nav-card",v);_({type:"kraut-control-nav-card",name:"KrautControl Subview Navigation",description:"Reactive live navigation rows linking to a growbox's Journal & History and Devices & Control subviews with live photo, note, and pause counters.",preview:!0});export{v as KrautControlNavCard,T as formatDevicesNavSubtitle,j as formatJournalNavSubtitle,M as resolveNavigationPath};
