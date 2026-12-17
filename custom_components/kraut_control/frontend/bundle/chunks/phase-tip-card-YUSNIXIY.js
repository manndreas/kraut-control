// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
import{a as _}from"./chunk-KDFBSNMC.js";import{a as h,b as r,e as o,f as g,g as f,h as u}from"./chunk-ZAEQCDM7.js";import{a as d,b as p}from"./chunk-EHKR5ERT.js";var l=class extends g{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._retryAfterMs=0;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=[u,h` ha-card{padding: 14px 16px;color: var(--primary-text-color);background: var(--kc-surface-card)}.pt-header{display: flex;justify-content: space-between;align-items: center;gap: 8px;flex-wrap: wrap;margin-bottom: 10px;padding-bottom: 8px;border-bottom: 1px solid var(--kc-divider)}.pt-heading{font-size: var(--kc-card-title-size, 1rem);font-weight: 600;display: inline-flex;align-items: center;gap: 6px}.pt-tent-badge{display: inline-block;padding: 3px 9px;border-radius: var(--kc-radius-pill);font-size: var(--kc-font-xs);font-weight: 600;background: var(--kc-surface-subtle);color: var(--secondary-text-color);border: 1px solid var(--kc-divider)}.pt-summary{font-size: var(--kc-font-m);line-height: var(--kc-lh-normal);margin-bottom: 8px}.pt-targets{display: inline-block;padding: 2px 7px;border-radius: var(--kc-radius-s);font-family: var(--code-font-family, monospace);font-size: var(--kc-font-s);background: var(--kc-surface-subtle)}.pt-deviations{margin: 8px 0 10px;padding: 8px 10px;border-radius: var(--kc-radius-s);border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);background: color-mix( in srgb, var(--warning-color, #ff9800) 8%, transparent );font-size: var(--kc-font-s);line-height: var(--kc-lh-normal)}.pt-list{margin: 6px 0 10px;padding-left: 18px;font-size: var(--kc-font-m);line-height: var(--kc-lh-normal)}.pt-list li{margin-bottom: 4px}.pt-footer{display: flex;justify-content: space-between;align-items: center;flex-wrap: wrap;gap: 8px;padding-top: 8px;border-top: 1px solid var(--kc-divider);font-size: var(--kc-font-s)}.pt-link{color: var(--primary-color, #03a9f4);font-weight: 600;text-decoration: none}.pt-link:hover{text-decoration: underline}.pt-hint{font-size: var(--kc-font-m);color: var(--secondary-text-color)}.pt-error{font-size: var(--kc-font-m);color: var(--error-color, #d9534f)}`]}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-phase-tip-card",show_header:!0}}setConfig(t){this._config=t||{},this._lastFetchKey="",this._retryAfterMs=0,this._hass&&this._maybeRefresh()}set hass(t){this._hass=t,t&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return _(this._hass,this._config.language)}_computeWatchKey(){let t=this._resolvedLang(),i=this._config.growbox||"",a=this._config.entity||"",s=this._hass?.states,n=this._data?.phase_entity_id||a,e=this._data?.status_entity_id||"",c=n&&s?s[n]?.state??"":"",m=e&&s?String(s[e]?.attributes?.phase??""):"";return`${t}|${i}|${a}|${c}|${m}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let t=this._computeWatchKey();if(t===this._lastFetchKey&&(this._data!==null||this._loading||Date.now()<this._retryAfterMs))return;this._lastFetchKey=t;let i=++this._fetchSeq;this._loading=!0,this._error=null;try{let a={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(a.growbox=this._config.growbox),this._config.entity&&(a.entity_id=this._config.entity);let s=await this._hass.callWS(a);if(i!==this._fetchSeq)return;this._data=s,this._retryAfterMs=0,this._lastFetchKey=this._computeWatchKey()}catch(a){if(i!==this._fetchSeq)return;this._error=f(a),this._retryAfterMs=Date.now()+15e3}finally{i===this._fetchSeq&&(this._loading=!1)}}render(){if(this._error)return r` <ha-card><div class="pt-error" role="alert">${this._error}</div></ha-card> `;if(!this._data)return r` <ha-card><div class="pt-hint"> ${this._loading?"Loading KrautControl phase tip\u2026":"Waiting for KrautControl\u2026"} </div></ha-card> `;if(!this._data.found)return r` <ha-card><div class="pt-hint"> ${this._data.empty_message||"No active KrautControl growbox found."} </div></ha-card> `;let t=this._data,i=this._config.show_header!==!1,a=Array.isArray(t.deviations)?t.deviations:[],s=Array.isArray(t.tips)?t.tips:[],n=Array.isArray(t.substrate_tips)?t.substrate_tips:[];return r` <ha-card> ${i?r`
              <div class="pt-header">
                <div class="pt-heading">📖 ${t.heading}</div>
                ${t.growbox?r`<span class="pt-tent-badge">${t.growbox}</span>`:o}
              </div>
            `:o} <div class="pt-summary"><strong>${t.phase_title}</strong> ${t.targets_summary?r` · ${t.targets_label}:
                <span class="pt-targets">${t.targets_summary}</span>`:o} </div> ${a.length>0?r`
              <div class="pt-deviations">
                <em>${t.deviates_label}:</em>
                ${a.map((e,c)=>r`
                    ${c>0?" \xB7 ":" "}
                    ${e.label} <code>${e.configured}</code>
                    (${t.rec_short} <code>${e.recommended}</code>,
                    ${e.source})
                  `)}
              </div>
            `:o} <ul class="pt-list"> ${s.map(e=>r`<li>${e}</li>`)} ${n.map(e=>r`
              <li>
                <strong>
                  ${e.label} (${e.name}, VWC <code>${e.vwc_band}%</code>):
                </strong>
                ${e.tip}
              </li>
            `)} </ul> ${t.chapter_url&&t.chapter_label&&/^https?:\/\//i.test(t.chapter_url)?r`
              <div class="pt-footer">
                <a
                  class="pt-link"
                  href=${t.chapter_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  ${t.chapter_label} ↗
                </a>
              </div>
            `:o} </ha-card> `}};d("kraut-control-phase-tip-card",l);p({type:"kraut-control-phase-tip-card",name:"KrautControl Phase Tip",description:"Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",preview:!0});export{l as KrautControlPhaseTipCard};
