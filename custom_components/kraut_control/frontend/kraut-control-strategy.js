// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
function J(a,t){typeof customElements<"u"&&!customElements.get(a)&&customElements.define(a,t)}function ut(a){typeof window>"u"||(window.customCards=window.customCards||[],window.customCards.some(t=>t.type===a.type)||window.customCards.push(a))}function zt(a,t){let e=a?.language||t?.locale?.language||t?.language;return typeof e=="string"&&e.trim()?e.trim():void 0}var Ht=class extends HTMLElement{static async generate(t,e){let r={type:"kraut_control/dashboard_config"},i=zt(t,e);i&&(r.language=i);let s=await e.callWS(r);return t?.title?{...s,title:t.title}:s}},Nt=class extends HTMLElement{static async generate(t,e){let r={type:"kraut_control/dashboard_config",view:t?.view||"growbox"};t?.growbox&&(r.growbox=t.growbox);let i=zt(t,e);return i&&(r.language=i),{...await e.callWS(r),...t?.title?{title:t.title}:{},...t?.icon?{icon:t.icon}:{},...t?.path?{path:t.path}:{}}}},Ut=class extends HTMLElement{static async generate(t,e){let r={type:"kraut_control/dashboard_config",section:t?.section||"cockpit"};t?.growbox&&(r.growbox=t.growbox),t?.room&&(r.room=t.room);let i=zt(t,e);i&&(r.language=i);let s=await e.callWS(r);return typeof t?.column_span=="number"&&Number.isInteger(t.column_span)&&t.column_span>0?{...s,column_span:t.column_span}:s}};J("ll-strategy-dashboard-kraut-control",Ht);J("ll-strategy-view-kraut-control",Nt);J("ll-strategy-section-kraut-control",Ut);var Tt=globalThis,At=Tt.ShadowRoot&&(Tt.ShadyCSS===void 0||Tt.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,Bt=Symbol(),de=new WeakMap,vt=class{constructor(t,e,r){if(this._$cssResult$=!0,r!==Bt)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=t,this.t=e}get styleSheet(){let t=this.o,e=this.t;if(At&&t===void 0){let r=e!==void 0&&e.length===1;r&&(t=de.get(e)),t===void 0&&((this.o=t=new CSSStyleSheet).replaceSync(this.cssText),r&&de.set(e,t))}return t}toString(){return this.cssText}},pe=a=>new vt(typeof a=="string"?a:a+"",void 0,Bt),ot=(a,...t)=>{let e=a.length===1?a[0]:t.reduce((r,i,s)=>r+(o=>{if(o._$cssResult$===!0)return o.cssText;if(typeof o=="number")return o;throw Error("Value passed to 'css' function must be a 'css' function result: "+o+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(i)+a[s+1],a[0]);return new vt(e,a,Bt)},he=(a,t)=>{if(At)a.adoptedStyleSheets=t.map(e=>e instanceof CSSStyleSheet?e:e.styleSheet);else for(let e of t){let r=document.createElement("style"),i=Tt.litNonce;i!==void 0&&r.setAttribute("nonce",i),r.textContent=e.cssText,a.appendChild(r)}},Ot=At?a=>a:a=>a instanceof CSSStyleSheet?(t=>{let e="";for(let r of t.cssRules)e+=r.cssText;return pe(e)})(a):a;var{is:pr,defineProperty:hr,getOwnPropertyDescriptor:ur,getOwnPropertyNames:gr,getOwnPropertySymbols:mr,getPrototypeOf:_r}=Object,Lt=globalThis,ue=Lt.trustedTypes,fr=ue?ue.emptyScript:"",br=Lt.reactiveElementPolyfillSupport,xt=(a,t)=>a,Gt={toAttribute(a,t){switch(t){case Boolean:a=a?fr:null;break;case Object:case Array:a=a==null?a:JSON.stringify(a)}return a},fromAttribute(a,t){let e=a;switch(t){case Boolean:e=a!==null;break;case Number:e=a===null?null:Number(a);break;case Object:case Array:try{e=JSON.parse(a)}catch{e=null}}return e}},me=(a,t)=>!pr(a,t),ge={attribute:!0,type:String,converter:Gt,reflect:!1,useDefault:!1,hasChanged:me};Symbol.metadata??=Symbol("metadata"),Lt.litPropertyMetadata??=new WeakMap;var et=class extends HTMLElement{static addInitializer(t){this._$Ei(),(this.l??=[]).push(t)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(t,e=ge){if(e.state&&(e.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(t)&&((e=Object.create(e)).wrapped=!0),this.elementProperties.set(t,e),!e.noAccessor){let r=Symbol(),i=this.getPropertyDescriptor(t,r,e);i!==void 0&&hr(this.prototype,t,i)}}static getPropertyDescriptor(t,e,r){let{get:i,set:s}=ur(this.prototype,t)??{get(){return this[e]},set(o){this[e]=o}};return{get:i,set(o){let n=i?.call(this);s?.call(this,o),this.requestUpdate(t,n,r)},configurable:!0,enumerable:!0}}static getPropertyOptions(t){return this.elementProperties.get(t)??ge}static _$Ei(){if(this.hasOwnProperty(xt("elementProperties")))return;let t=_r(this);t.finalize(),t.l!==void 0&&(this.l=[...t.l]),this.elementProperties=new Map(t.elementProperties)}static finalize(){if(this.hasOwnProperty(xt("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(xt("properties"))){let e=this.properties,r=[...gr(e),...mr(e)];for(let i of r)this.createProperty(i,e[i])}let t=this[Symbol.metadata];if(t!==null){let e=litPropertyMetadata.get(t);if(e!==void 0)for(let[r,i]of e)this.elementProperties.set(r,i)}this._$Eh=new Map;for(let[e,r]of this.elementProperties){let i=this._$Eu(e,r);i!==void 0&&this._$Eh.set(i,e)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(t){let e=[];if(Array.isArray(t)){let r=new Set(t.flat(1/0).reverse());for(let i of r)e.unshift(Ot(i))}else t!==void 0&&e.push(Ot(t));return e}static _$Eu(t,e){let r=e.attribute;return r===!1?void 0:typeof r=="string"?r:typeof t=="string"?t.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(t=>this.enableUpdating=t),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(t=>t(this))}addController(t){(this._$EO??=new Set).add(t),this.renderRoot!==void 0&&this.isConnected&&t.hostConnected?.()}removeController(t){this._$EO?.delete(t)}_$E_(){let t=new Map,e=this.constructor.elementProperties;for(let r of e.keys())this.hasOwnProperty(r)&&(t.set(r,this[r]),delete this[r]);t.size>0&&(this._$Ep=t)}createRenderRoot(){let t=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return he(t,this.constructor.elementStyles),t}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(t=>t.hostConnected?.())}enableUpdating(t){}disconnectedCallback(){this._$EO?.forEach(t=>t.hostDisconnected?.())}attributeChangedCallback(t,e,r){this._$AK(t,r)}_$ET(t,e){let r=this.constructor.elementProperties.get(t),i=this.constructor._$Eu(t,r);if(i!==void 0&&r.reflect===!0){let s=(r.converter?.toAttribute!==void 0?r.converter:Gt).toAttribute(e,r.type);this._$Em=t,s==null?this.removeAttribute(i):this.setAttribute(i,s),this._$Em=null}}_$AK(t,e){let r=this.constructor,i=r._$Eh.get(t);if(i!==void 0&&this._$Em!==i){let s=r.getPropertyOptions(i),o=typeof s.converter=="function"?{fromAttribute:s.converter}:s.converter?.fromAttribute!==void 0?s.converter:Gt;this._$Em=i;let n=o.fromAttribute(e,s.type);this[i]=n??this._$Ej?.get(i)??n,this._$Em=null}}requestUpdate(t,e,r,i=!1,s){if(t!==void 0){let o=this.constructor;if(i===!1&&(s=this[t]),r??=o.getPropertyOptions(t),!((r.hasChanged??me)(s,e)||r.useDefault&&r.reflect&&s===this._$Ej?.get(t)&&!this.hasAttribute(o._$Eu(t,r))))return;this.C(t,e,r)}this.isUpdatePending===!1&&(this._$ES=this._$EP())}C(t,e,{useDefault:r,reflect:i,wrapped:s},o){r&&!(this._$Ej??=new Map).has(t)&&(this._$Ej.set(t,o??e??this[t]),s!==!0||o!==void 0)||(this._$AL.has(t)||(this.hasUpdated||r||(e=void 0),this._$AL.set(t,e)),i===!0&&this._$Em!==t&&(this._$Eq??=new Set).add(t))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(e){Promise.reject(e)}let t=this.scheduleUpdate();return t!=null&&await t,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(let[i,s]of this._$Ep)this[i]=s;this._$Ep=void 0}let r=this.constructor.elementProperties;if(r.size>0)for(let[i,s]of r){let{wrapped:o}=s,n=this[i];o!==!0||this._$AL.has(i)||n===void 0||this.C(i,void 0,s,n)}}let t=!1,e=this._$AL;try{t=this.shouldUpdate(e),t?(this.willUpdate(e),this._$EO?.forEach(r=>r.hostUpdate?.()),this.update(e)):this._$EM()}catch(r){throw t=!1,this._$EM(),r}t&&this._$AE(e)}willUpdate(t){}_$AE(t){this._$EO?.forEach(e=>e.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(t)),this.updated(t)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(t){return!0}update(t){this._$Eq&&=this._$Eq.forEach(e=>this._$ET(e,this[e])),this._$EM()}updated(t){}firstUpdated(t){}};et.elementStyles=[],et.shadowRootOptions={mode:"open"},et[xt("elementProperties")]=new Map,et[xt("finalized")]=new Map,br?.({ReactiveElement:et}),(Lt.reactiveElementVersions??=[]).push("2.1.2");var qt=globalThis,_e=a=>a,Mt=qt.trustedTypes,fe=Mt?Mt.createPolicy("lit-html",{createHTML:a=>a}):void 0,we="$lit$",st=`lit$${Math.random().toFixed(9).slice(2)}$`,ke="?"+st,vr=`<${ke}>`,ct=document,$t=()=>ct.createComment(""),wt=a=>a===null||typeof a!="object"&&typeof a!="function",Qt=Array.isArray,xr=a=>Qt(a)||typeof a?.[Symbol.iterator]=="function",jt=`[ 	
\f\r]`,yt=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,be=/-->/g,ve=/>/g,nt=RegExp(`>|${jt}(?:([^\\s"'>=/]+)(${jt}*=${jt}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`,"g"),xe=/'/g,ye=/"/g,Se=/^(?:script|style|textarea|title)$/i,Xt=a=>(t,...e)=>({_$litType$:a,strings:t,values:e}),m=Xt(1),ci=Xt(2),di=Xt(3),rt=Symbol.for("lit-noChange"),b=Symbol.for("lit-nothing"),$e=new WeakMap,lt=ct.createTreeWalker(ct,129);function Ce(a,t){if(!Qt(a)||!a.hasOwnProperty("raw"))throw Error("invalid template strings array");return fe!==void 0?fe.createHTML(t):t}var yr=(a,t)=>{let e=a.length-1,r=[],i,s=t===2?"<svg>":t===3?"<math>":"",o=yt;for(let n=0;n<e;n++){let l=a[n],c,_,p=-1,d=0;for(;d<l.length&&(o.lastIndex=d,_=o.exec(l),_!==null);)d=o.lastIndex,o===yt?_[1]==="!--"?o=be:_[1]!==void 0?o=ve:_[2]!==void 0?(Se.test(_[2])&&(i=RegExp("</"+_[2],"g")),o=nt):_[3]!==void 0&&(o=nt):o===nt?_[0]===">"?(o=i??yt,p=-1):_[1]===void 0?p=-2:(p=o.lastIndex-_[2].length,c=_[1],o=_[3]===void 0?nt:_[3]==='"'?ye:xe):o===ye||o===xe?o=nt:o===be||o===ve?o=yt:(o=nt,i=void 0);let u=o===nt&&a[n+1].startsWith("/>")?" ":"";s+=o===yt?l+vr:p>=0?(r.push(c),l.slice(0,p)+we+l.slice(p)+st+u):l+st+(p===-2?n:u)}return[Ce(a,s+(a[e]||"<?>")+(t===2?"</svg>":t===3?"</math>":"")),r]},kt=class a{constructor({strings:t,_$litType$:e},r){let i;this.parts=[];let s=0,o=0,n=t.length-1,l=this.parts,[c,_]=yr(t,e);if(this.el=a.createElement(c,r),lt.currentNode=this.el.content,e===2||e===3){let p=this.el.content.firstChild;p.replaceWith(...p.childNodes)}for(;(i=lt.nextNode())!==null&&l.length<n;){if(i.nodeType===1){if(i.hasAttributes())for(let p of i.getAttributeNames())if(p.endsWith(we)){let d=_[o++],u=i.getAttribute(p).split(st),h=/([.?@])?(.*)/.exec(d);l.push({type:1,index:s,name:h[2],strings:u,ctor:h[1]==="."?Wt:h[1]==="?"?Kt:h[1]==="@"?Zt:mt}),i.removeAttribute(p)}else p.startsWith(st)&&(l.push({type:6,index:s}),i.removeAttribute(p));if(Se.test(i.tagName)){let p=i.textContent.split(st),d=p.length-1;if(d>0){i.textContent=Mt?Mt.emptyScript:"";for(let u=0;u<d;u++)i.append(p[u],$t()),lt.nextNode(),l.push({type:2,index:++s});i.append(p[d],$t())}}}else if(i.nodeType===8)if(i.data===ke)l.push({type:2,index:s});else{let p=-1;for(;(p=i.data.indexOf(st,p+1))!==-1;)l.push({type:7,index:s}),p+=st.length-1}s++}}static createElement(t,e){let r=ct.createElement("template");return r.innerHTML=t,r}};function gt(a,t,e=a,r){if(t===rt)return t;let i=r!==void 0?e._$Co?.[r]:e._$Cl,s=wt(t)?void 0:t._$litDirective$;return i?.constructor!==s&&(i?._$AO?.(!1),s===void 0?i=void 0:(i=new s(a),i._$AT(a,e,r)),r!==void 0?(e._$Co??=[])[r]=i:e._$Cl=i),i!==void 0&&(t=gt(a,i._$AS(a,t.values),i,r)),t}var Vt=class{constructor(t,e){this._$AV=[],this._$AN=void 0,this._$AD=t,this._$AM=e}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(t){let{el:{content:e},parts:r}=this._$AD,i=(t?.creationScope??ct).importNode(e,!0);lt.currentNode=i;let s=lt.nextNode(),o=0,n=0,l=r[0];for(;l!==void 0;){if(o===l.index){let c;l.type===2?c=new St(s,s.nextSibling,this,t):l.type===1?c=new l.ctor(s,l.name,l.strings,this,t):l.type===6&&(c=new Yt(s,this,t)),this._$AV.push(c),l=r[++n]}o!==l?.index&&(s=lt.nextNode(),o++)}return lt.currentNode=ct,i}p(t){let e=0;for(let r of this._$AV)r!==void 0&&(r.strings!==void 0?(r._$AI(t,r,e),e+=r.strings.length-2):r._$AI(t[e])),e++}},St=class a{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(t,e,r,i){this.type=2,this._$AH=b,this._$AN=void 0,this._$AA=t,this._$AB=e,this._$AM=r,this.options=i,this._$Cv=i?.isConnected??!0}get parentNode(){let t=this._$AA.parentNode,e=this._$AM;return e!==void 0&&t?.nodeType===11&&(t=e.parentNode),t}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(t,e=this){t=gt(this,t,e),wt(t)?t===b||t==null||t===""?(this._$AH!==b&&this._$AR(),this._$AH=b):t!==this._$AH&&t!==rt&&this._(t):t._$litType$!==void 0?this.$(t):t.nodeType!==void 0?this.T(t):xr(t)?this.k(t):this._(t)}O(t){return this._$AA.parentNode.insertBefore(t,this._$AB)}T(t){this._$AH!==t&&(this._$AR(),this._$AH=this.O(t))}_(t){this._$AH!==b&&wt(this._$AH)?this._$AA.nextSibling.data=t:this.T(ct.createTextNode(t)),this._$AH=t}$(t){let{values:e,_$litType$:r}=t,i=typeof r=="number"?this._$AC(t):(r.el===void 0&&(r.el=kt.createElement(Ce(r.h,r.h[0]),this.options)),r);if(this._$AH?._$AD===i)this._$AH.p(e);else{let s=new Vt(i,this),o=s.u(this.options);s.p(e),this.T(o),this._$AH=s}}_$AC(t){let e=$e.get(t.strings);return e===void 0&&$e.set(t.strings,e=new kt(t)),e}k(t){Qt(this._$AH)||(this._$AH=[],this._$AR());let e=this._$AH,r,i=0;for(let s of t)i===e.length?e.push(r=new a(this.O($t()),this.O($t()),this,this.options)):r=e[i],r._$AI(s),i++;i<e.length&&(this._$AR(r&&r._$AB.nextSibling,i),e.length=i)}_$AR(t=this._$AA.nextSibling,e){for(this._$AP?.(!1,!0,e);t!==this._$AB;){let r=_e(t).nextSibling;_e(t).remove(),t=r}}setConnected(t){this._$AM===void 0&&(this._$Cv=t,this._$AP?.(t))}},mt=class{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(t,e,r,i,s){this.type=1,this._$AH=b,this._$AN=void 0,this.element=t,this.name=e,this._$AM=i,this.options=s,r.length>2||r[0]!==""||r[1]!==""?(this._$AH=Array(r.length-1).fill(new String),this.strings=r):this._$AH=b}_$AI(t,e=this,r,i){let s=this.strings,o=!1;if(s===void 0)t=gt(this,t,e,0),o=!wt(t)||t!==this._$AH&&t!==rt,o&&(this._$AH=t);else{let n=t,l,c;for(t=s[0],l=0;l<s.length-1;l++)c=gt(this,n[r+l],e,l),c===rt&&(c=this._$AH[l]),o||=!wt(c)||c!==this._$AH[l],c===b?t=b:t!==b&&(t+=(c??"")+s[l+1]),this._$AH[l]=c}o&&!i&&this.j(t)}j(t){t===b?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,t??"")}},Wt=class extends mt{constructor(){super(...arguments),this.type=3}j(t){this.element[this.name]=t===b?void 0:t}},Kt=class extends mt{constructor(){super(...arguments),this.type=4}j(t){this.element.toggleAttribute(this.name,!!t&&t!==b)}},Zt=class extends mt{constructor(t,e,r,i,s){super(t,e,r,i,s),this.type=5}_$AI(t,e=this){if((t=gt(this,t,e,0)??b)===rt)return;let r=this._$AH,i=t===b&&r!==b||t.capture!==r.capture||t.once!==r.once||t.passive!==r.passive,s=t!==b&&(r===b||i);i&&this.element.removeEventListener(this.name,this,r),s&&this.element.addEventListener(this.name,this,t),this._$AH=t}handleEvent(t){typeof this._$AH=="function"?this._$AH.call(this.options?.host??this.element,t):this._$AH.handleEvent(t)}},Yt=class{constructor(t,e,r){this.element=t,this.type=6,this._$AN=void 0,this._$AM=e,this.options=r}get _$AU(){return this._$AM._$AU}_$AI(t){gt(this,t)}};var $r=qt.litHtmlPolyfillSupport;$r?.(kt,St),(qt.litHtmlVersions??=[]).push("3.3.3");var Te=(a,t,e)=>{let r=e?.renderBefore??t,i=r._$litPart$;if(i===void 0){let s=e?.renderBefore??null;r._$litPart$=i=new St(t.insertBefore($t(),s),s,void 0,e??{})}return i._$AI(a),i};var Jt=globalThis,Q=class extends et{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){let t=super.createRenderRoot();return this.renderOptions.renderBefore??=t.firstChild,t}update(t){let e=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(t),this._$Do=Te(e,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return rt}};Q._$litElement$=!0,Q.finalized=!0,Jt.litElementHydrateSupport?.({LitElement:Q});var wr=Jt.litElementPolyfillSupport;wr?.({LitElement:Q});(Jt.litElementVersions??=[]).push("4.2.2");var Ae={en:{title:"Download Grow Report",scope_label:"Run scope",scope_current:"Current run (interim)",scope_latest:"Latest finished run",scope_all:"All runs (archive + current)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Preparing report\u2026",done:"Downloaded {filename}",error:"Download failed:"},de:{title:"Grow-Bericht herunterladen",scope_label:"Zeitraum",scope_current:"Aktueller Durchgang (Zwischenbericht)",scope_latest:"Letzter abgeschlossener Durchgang",scope_all:"Alle Durchg\xE4nge (Archiv + aktuell)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Bericht wird erstellt\u2026",done:"Heruntergeladen: {filename}",error:"Download fehlgeschlagen:"}},Re={markdown:{ext:"md",mimeType:"text/markdown;charset=utf-8"},json:{ext:"json",mimeType:"application/json;charset=utf-8"},csv:{ext:"csv",mimeType:"text/csv;charset=utf-8"}};function Le(a){let t=String(a||"en").trim().toLowerCase().replace("_","-").split("-")[0];return Ae[t]||Ae.en}function Me(a){return String(a||"growbox").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"growbox"}function kr(a,t="current",e="markdown",r=new Date){let s=Re[e==="json"||e==="csv"?e:"markdown"],o=r.toISOString().slice(0,10),n=Me(a),l=Me(t);return`kraut-control-${n}-${l}-${o}.${s.ext}`}function Sr(a,t="markdown"){let e=a,r=e?.response??e??{},i=t==="json"||t==="csv"?t:"markdown",s=Re[i],o="";return i==="markdown"?o=String(r.content??r.markdown??""):i==="csv"?o=String(r.content??r.csv??""):o=`${JSON.stringify(r,null,2)}
`,{content:o,mimeType:s.mimeType,ext:s.ext}}function Cr({content:a,mimeType:t,filename:e}){if(typeof Blob>"u"||typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let r=new Blob([a],{type:t}),i=URL.createObjectURL(r);try{let s=document.createElement("a");s.href=i,s.download=e,s.rel="noopener",s.style.display="none",document.body?.appendChild?.(s),s.click(),s.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(i),1e3):URL.revokeObjectURL?.(i)}}async function ee(a,{entityId:t,growboxName:e="Growbox",runSelection:r="current",format:i="markdown"}){if(!a||typeof a.callWS!="function")throw new Error("Home Assistant WebSocket connection unavailable");if(!t)throw new Error("Missing growbox status entity");let s=i==="json"||i==="csv"?i:"markdown",o=r==="latest"||r==="all"?r:"current",n=await a.callWS({type:"call_service",domain:"kraut_control",service:"export_run_data",target:{entity_id:t},service_data:{run_selection:o,format:s,include_statistics:!0,include_timelapse:!0,save_to_file:!1},return_response:!0}),l=Sr(n,s),c=kr(e,o,s);return Cr({content:l.content,mimeType:l.mimeType,filename:c}),{filename:c,bytes:l.content.length}}var te=class extends Q{constructor(){super();this._hass=null;this._hydrating=!1;this._config={},this._scope="current",this._busy=!1,this._statusText="",this._statusKind="",this._resolvedEntity=null,this._resolvedName=null,this._langKey="en"}static{this.styles=ot`
    :host {
      display: block;
    }
    ha-card {
      padding: 12px 14px;
    }
    .dl-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 8px;
      margin-bottom: 10px;
    }
    .dl-title {
      font-size: 0.92rem;
      font-weight: 600;
      color: var(--primary-text-color);
    }
    .dl-controls {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
    }
    .dl-select {
      flex: 1 1 180px;
      min-height: 36px;
      padding: 6px 10px;
      border-radius: 10px;
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      color: var(--primary-text-color);
      font-size: 0.82rem;
      font-weight: 500;
    }
    .dl-btn-group {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .dl-btn {
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
      color: var(--primary-text-color);
      border-radius: 999px;
      padding: 6px 12px;
      min-height: 36px;
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
    }
    .dl-btn:hover:not(:disabled) {
      border-color: var(--primary-color, #03a9f4);
      color: var(--primary-color, #03a9f4);
    }
    .dl-btn:disabled {
      opacity: 0.55;
      cursor: wait;
    }
    .dl-btn:focus-visible,
    .dl-select:focus-visible {
      outline: 2px solid var(--primary-color, #03a9f4);
      outline-offset: 2px;
    }
    .dl-status {
      margin-top: 8px;
      font-size: 0.78rem;
      color: var(--secondary-text-color);
    }
    .dl-status.is-error {
      color: var(--error-color, #d9534f);
    }
    .dl-status.is-ok {
      color: var(--success-color, #2e7d32);
    }
  `}static{this.properties={_config:{state:!0},_scope:{state:!0},_busy:{state:!0},_statusText:{state:!0},_statusKind:{state:!0},_resolvedEntity:{state:!0},_resolvedName:{state:!0},_langKey:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-report-download-card"}}setConfig(e){this._config=e||{},this._resolvedEntity=this._config.entity||null,this._resolvedName=this._config.name||this._config.growbox||null,this._langKey=this._resolvedLang(),!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(e){let r=this._langKey;this._hass=e;let i=this._resolvedLang();i!==r&&(this._langKey=i),!this._resolvedEntity&&e&&!this._hydrating&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._hass?.locale?.language||this._hass?.language||this._config.language||"en"}async _hydrateEntity(){if(!(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)){this._hydrating=!0;try{let e={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox);let r=await this._hass.callWS(e);r?.found&&r.status_entity_id&&(this._resolvedEntity=r.status_entity_id,!this._resolvedName&&r.growbox&&(this._resolvedName=r.growbox))}catch{}finally{this._hydrating=!1}}}async _handleDownload(e){let r=this._config.entity||this._resolvedEntity;if(this._busy||!this._hass||!r)return;let i=Le(this._resolvedLang());this._busy=!0,this._statusText=i.busy,this._statusKind="";try{let s=await ee(this._hass,{entityId:r,growboxName:this._config.name||this._resolvedName||"Growbox",runSelection:this._scope,format:e});this._statusText=i.done.replace("{filename}",s.filename),this._statusKind="is-ok"}catch(s){let o=s instanceof Error?s.message:String(s);this._statusText=`${i.error} ${o}`,this._statusKind="is-error"}finally{this._busy=!1}}_onScopeChange(e){let i=e.target?.value;(i==="current"||i==="latest"||i==="all")&&(this._scope=i)}render(){let e=Le(this._langKey),r=!!(this._config.entity||this._resolvedEntity),i=this._busy||!r;return m`
      <ha-card>
        <div class="dl-head">
          <div class="dl-title">⬇ ${e.title}</div>
        </div>
        <div class="dl-controls">
          <select
            id="sel-report-scope"
            class="dl-select"
            aria-label=${e.scope_label}
            ?disabled=${i}
            .value=${this._scope}
            @change=${this._onScopeChange}
          >
            <option value="current" ?selected=${this._scope==="current"}>
              ${e.scope_current}
            </option>
            <option value="latest" ?selected=${this._scope==="latest"}>
              ${e.scope_latest}
            </option>
            <option value="all" ?selected=${this._scope==="all"}>
              ${e.scope_all}
            </option>
          </select>
          <div class="dl-btn-group">
            <button
              type="button"
              class="dl-btn"
              data-report-format="markdown"
              ?disabled=${i}
              @click=${()=>this._handleDownload("markdown")}
            >
              ⬇ ${e.btn_markdown}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="json"
              ?disabled=${i}
              @click=${()=>this._handleDownload("json")}
            >
              ⬇ ${e.btn_json}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="csv"
              ?disabled=${i}
              @click=${()=>this._handleDownload("csv")}
            >
              ⬇ ${e.btn_csv}
            </button>
          </div>
        </div>
        ${this._statusText?m`<div class="dl-status ${this._statusKind}" role="status">
              ${this._statusText}
            </div>`:b}
      </ha-card>
    `}};J("kraut-control-report-download-card",te);ut({type:"kraut-control-report-download-card",name:"KrautControl Grow Report Download",description:"Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON, CSV).",preview:!0});var Ee=[{phase:"seedling",names:{en:"Seedling / Clone",de:"S\xE4mling / Steckling"},photoperiod_h:18,autoflower_h:18,day_temp_c:[24,25],night_temp_c:[21.5,22.5],target_rh_pct:[65,68],unclipped_rh_pct:[65,72],akf_rh_cap_active:!0,hard_max_rh_pct:68,leaf_vpd_kpa:[.4,.8],dli_mol_m2_d:[12,18],ppfd_18h:[185,278],ppfd_auto:[185,278],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:35},{phase:"early_veg",names:{en:"Early Veg",de:"Fr\xFChe Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[21,22],target_rh_pct:[60,65],hard_max_rh_pct:68,leaf_vpd_kpa:[.8,1],dli_mol_m2_d:[20,30],ppfd_18h:[309,463],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:55},{phase:"late_veg",names:{en:"Late Veg",de:"Sp\xE4te Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[20.5,21.5],target_rh_pct:[55,60],hard_max_rh_pct:65,leaf_vpd_kpa:[.9,1.2],dli_mol_m2_d:[30,40],ppfd_18h:[463,617],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:75},{phase:"stretch",names:{en:"Stretch / Transition",de:"Stretch / \xDCbergang"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[22,23],target_rh_pct:[52,58],hard_max_rh_pct:62,leaf_vpd_kpa:[1,1.3],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3,default_light_pct:85},{phase:"early_flower",names:{en:"Early / Mid Flower",de:"Fr\xFChe / Mittlere Bl\xFCte"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[20,21],target_rh_pct:[48,52],hard_max_rh_pct:58,leaf_vpd_kpa:[1.2,1.4],dli_mol_m2_d:[40,50],ppfd_18h:[617,772],ppfd_12h:[926,1157],dew_point_spread_c:3,default_light_pct:100},{phase:"late_flower",names:{en:"Late Flower / Ripening",de:"Sp\xE4te Bl\xFCte / Reife"},photoperiod_h:12,day_temp_c:[22,24],night_temp_c:[18,20],target_rh_pct:[42,48],hard_max_rh_pct:52,leaf_vpd_kpa:[1.3,1.6],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3.5,default_light_pct:95},{phase:"drying",names:{en:"Drying (60/60)",de:"Trocknung (60/60)"},photoperiod_h:0,day_temp_c:[18,20],night_temp_c:[18,20],target_rh_pct:[55,60],hard_max_rh_pct:62,leaf_vpd_kpa:[.75,1.05],dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0},{phase:"curing",names:{en:"Curing / Standby",de:"Curing / Standby"},photoperiod_h:0,day_temp_c:[17,21],night_temp_c:[17,21],target_rh_pct:[58,62],hard_max_rh_pct:64,leaf_vpd_kpa:null,dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0}],Fe=[{substrate:"standard_soil",names:{en:"Standard Soil",de:"Standard-Erde"},veg_vwc_pct:[38,62],flower_vwc_pct:[32,58],pulse_seconds:20,soak_minutes:5,lights_on_delay_min:30,lights_off_cutoff_min:120,i18n:{en:{ph_range:"6.0\u20136.8",ec_veg:"0.8\u20131.5",ec_flower:"1.2\u20132.0"},de:{ph_range:"6,0\u20136,8",ec_veg:"0,8\u20131,5",ec_flower:"1,2\u20132,0"}}},{substrate:"living_soil",names:{en:"Living Soil",de:"Living Soil"},veg_vwc_pct:[48,60],flower_vwc_pct:[45,56],pulse_seconds:15,soak_minutes:8,lights_on_delay_min:30,lights_off_cutoff_min:150,i18n:{en:{ph_range:"6.2\u20136.8",ec_veg:"Water / Organic",ec_flower:"Water / Organic"},de:{ph_range:"6,2\u20136,8",ec_veg:"Wasser / Organisch",ec_flower:"Wasser / Organisch"}}},{substrate:"coco_rockwool",names:{en:"Coco / Rockwool",de:"Coco / Steinwolle"},veg_vwc_pct:[50,68],flower_vwc_pct:[35,62],pulse_seconds:12,soak_minutes:4,lights_on_delay_min:90,lights_off_cutoff_min:180,i18n:{en:{ph_range:"5.6\u20136.2",ec_veg:"1.0\u20131.8",ec_flower:"1.6\u20132.4"},de:{ph_range:"5,6\u20136,2",ec_veg:"1,0\u20131,8",ec_flower:"1,6\u20132,4"}}}],Pe={light_stress:"light_heat",foxtailing:"light_heat",ca_def:"nutrients_vpd",ph_fluct:"nutrients_vpd",fe_lock:"nutrients_vpd",mg_def:"nutrients_vpd",k_def:"nutrients_vpd",n_def:"nutrients_vpd",p_def:"nutrients_vpd",s_def:"nutrients_vpd",ec_burn:"nutrients_vpd",n_tox:"nutrients_vpd",botrytis:"mold",pm:"mold",damping_off:"mold",overwater:"roots",underwater:"roots",pythium:"roots",mites:"pests",broad_mites:"pests",thrips:"pests",aphids:"pests",whiteflies:"pests",gnats:"pests",wind_burn:"light_heat",hermie:"light_heat",hlvd:"roots"};function Tr(a,t,e=1600){if(!Number.isFinite(a)||!Number.isFinite(t)||a<=0||t<=0)return{width:0,height:0};let r=Math.max(1,Math.round(e)),i=Math.max(a,t);if(i<=r)return{width:Math.round(a),height:Math.round(t)};let s=r/i;return{width:Math.max(1,Math.round(a*s)),height:Math.max(1,Math.round(t*s))}}function Ar(a){let t=[];for(let r=0;r<a.length;r+=32768)t.push(String.fromCharCode(...a.subarray(r,r+32768)));return btoa(t.join(""))}async function Lr(a){if(typeof FileReader<"u")return await new Promise((r,i)=>{let s=new FileReader;s.onload=()=>{typeof s.result=="string"?r(s.result):i(new Error("Could not read image file."))},s.onerror=()=>i(new Error("Could not read image file.")),s.readAsDataURL(a)});let t=await a.arrayBuffer();return`data:${a.type||"image/jpeg"};base64,${Ar(new Uint8Array(t))}`}function Ie(a){let t=/^data:([^;]+);base64,(.+)$/i.exec(a);return t?{mimeType:t[1].toLowerCase(),base64:t[2]}:{mimeType:"image/jpeg",base64:a}}function Mr(a){return new Promise((t,e)=>{let r=new Image;r.onload=()=>t(r),r.onerror=()=>e(new Error("Failed to decode image.")),r.src=a})}async function De(a,t=1600,e=.84){let r=await Lr(a),i=Ie(r);if(typeof document<"u"&&typeof Image<"u")try{let s=await Mr(r),o=s.naturalWidth||s.width,n=s.naturalHeight||s.height,l=Tr(o,n,t);if(l.width>0&&l.height>0){let c=document.createElement("canvas");c.width=l.width,c.height=l.height;let _=c.getContext?.("2d");if(_){_.drawImage(s,0,0,l.width,l.height);let p=c.toDataURL("image/jpeg",e),d=Ie(p);if(d.base64&&d.mimeType==="image/jpeg")return{base64:d.base64,previewUrl:p,mimeType:"image/jpeg"}}}}catch{}return{base64:i.base64,previewUrl:r,mimeType:i.mimeType}}function Rt(a){return .61094*Math.exp(17.625*a/(a+243.04))}function g(a,t=".",e=null){let r=Number(a);if(!Number.isFinite(r))return String(a??"");let i;if(e!==null)i=r.toFixed(e);else{let s=Math.round(r*10)/10;i=Number.isInteger(s)?String(s):s.toFixed(1)}return t&&t!=="."?i.replace(".",t):i}function re(a,t){return Rt(a)*(t/100)*2166.74/(a+273.15)}function Rr(a,t,e){let i=re(a,t)*(e+273.15)/2166.74,s=Rt(e);return Math.min(100,Math.max(1,i/s*100))}function Er(a,t,e){if(a<=0||a<=t)return{tapL:e,roL:0,tapPct:100,roPct:0,noRoNeeded:!0};let r=Math.min(1,Math.max(0,t/a)),i=e*r,s=Math.max(0,e-i),o=Math.round(r*100);return{tapL:i,roL:s,tapPct:o,roPct:100-o,noRoNeeded:!1}}function _t(a,t,e){let r=a+e,i=Rt(a)*(t/100),s=Math.max(0,Rt(r)-i),o=Math.log(t/100)+17.625*a/(243.04+a),n=243.04*o/(17.625-o),l=r-n;return{leafTempC:r,leafVpd:s,dewPointC:n,spreadC:l}}function z(a,t,e){return!Array.isArray(t)||t.length<2||!Number.isFinite(a)?"badge-soft":a>=t[0]&&a<=t[1]?"badge-ok":a>=t[0]-e&&a<=t[1]+e?"badge-warn":"badge-danger"}function He(a,t,e,r,i,s,o){if(!o||!Array.isArray(t)||t.length<2||!Number.isFinite(a))return null;let n=`${g(t[0],s,r)}\u2013${g(t[1],s,r)} ${e}`.trim();return a<t[0]?{text:i.calc_tent_low.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:a>t[1]?{text:i.calc_tent_high.replace("{tent}",o).replace("{band}",n),cls:"badge-warn"}:{text:i.calc_tent_in.replace("{tent}",o).replace("{band}",n),cls:"badge-ok"}}function Fr(a,t){return a<12?{cls:"badge-info",text:t.dli_bands.low}:a<=18?{cls:"badge-info",text:t.dli_bands.seedling}:a<=40?{cls:"badge-ok",text:t.dli_bands.veg}:a<=50?{cls:"badge-ok",text:t.dli_bands.flower}:{cls:"badge-warn",text:t.dli_bands.high}}function Pr(a,t){return a<.4?{cls:"badge-danger",text:t.vpd_bands.low}:a<=.8?{cls:"badge-info",text:t.vpd_bands.seedling}:a<=1.2?{cls:"badge-ok",text:t.vpd_bands.veg}:a<=1.6?{cls:"badge-ok",text:t.vpd_bands.flower}:{cls:"badge-warn",text:t.vpd_bands.high}}function Ir(a,t){return a>=3?{cls:"badge-ok",text:t.mold_safe}:a>=2?{cls:"badge-warn",text:t.mold_watch}:{cls:"badge-danger",text:t.mold_risk}}function Dr(a,t){return a>=75?{text:t.calc_night_risk,cls:"badge-danger"}:a>=62?{text:t.calc_night_watch,cls:"badge-warn"}:{text:t.calc_night_safe,cls:"badge-ok"}}function Hr(a,t){return a>=1?{text:t.calc_intake_dry,cls:"badge-ok"}:a>.2?{text:t.calc_intake_marginal,cls:"badge-warn"}:{text:t.calc_intake_wet,cls:"badge-danger"}}function Ne(a,t,e){let r=t.ui,i=t.decimal_sep||".",s=t.number_locale||"en-US",o=a.dliMode==="dli_to_ppfd",n=o?a.targetDli:a.ppfd*a.hours*3600/1e6,l=o?Math.round(a.targetDli*1e6/(a.hours*3600)):a.ppfd,c=Math.round(l/.0185),_=_t(a.airTemp,a.rh,a.leafOffset),p=Rr(a.airTemp,a.rh,a.nightTemp),d=re(a.airTemp,a.rh),u=re(a.roomTemp,a.roomRh),h=d-u,T=Er(a.tapEc,a.baseEc,a.mixLiters),w=T.noRoNeeded?r.calc_ro_none:r.calc_ro_ratio.replace("{tap}",String(T.tapPct)).replace("{ro}",String(T.roPct)).replace("{ec}",g(a.baseEc,i,2));return{sep:i,numLocale:s,isRev:o,dli:n,effPpfd:l,luxEst:c,luxStr:c.toLocaleString(s),dliState:Fr(n,r),dliTentBadge:He(n,e?.targets?.dli,"mol/m\xB2/d",0,r,i,e?.name),metrics:_,vpdState:Pr(_.leafVpd,r),moldState:Ir(_.spreadC,r),vpdTentBadge:He(_.leafVpd,e?.targets?.vpd_kpa,"kPa",2,r,i,e?.name),nightRh:p,tentAh:d,roomAh:u,deltaAh:h,nightState:Dr(p,r),intakeState:Hr(h,r),ppm500:Math.round(a.ecVal*500),ppm640:Math.round(a.ecVal*640),ppm700:Math.round(a.ecVal*700),mix:T,mixNote:w}}function y(a){return String(a??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}function Z(a,t){if(!t||!a?.states)return null;let e=a.states[t];if(!e||e.state==="unavailable"||e.state==="unknown")return null;let r=Number(e.state);return Number.isFinite(r)?r:null}function Ue(a,t){if(!t||!a?.states)return null;let e=a.states[t];return!e||e.state==="unavailable"||e.state==="unknown"?null:e.state==="on"}function ze(a,t){if(!a)return null;let e=a.entities||{},r=a.snapshot||{},i=Z(t,e.temp)??(Number.isFinite(r.air_temp_c)?Number(r.air_temp_c):null),s=Z(t,e.rh)??(Number.isFinite(r.rh_pct)?Number(r.rh_pct):null),o=Z(t,e.vpd),n=Z(t,e.dp_spread),l=Ue(t,e.condensation_risk),c=Z(t,e.dli),_=Z(t,e.ppfd)??(Number.isFinite(r.ppfd)?Number(r.ppfd):null),p=Ue(t,e.drying_eq),d=Z(t,e.room_temp)??(Number.isFinite(r.room_temp_c)?Number(r.room_temp_c):null),u=Z(t,e.room_rh)??(Number.isFinite(r.room_rh_pct)?Number(r.room_rh_pct):null),T=(e.status&&t?.states?t.states[e.status]:void 0)?.attributes?.is_lights_on,w=typeof T=="boolean"?T:typeof a.is_lights_on=="boolean"?a.is_lights_on:!0,L=w?Number.isFinite(a.day_leaf_offset_c)?Number(a.day_leaf_offset_c):-1.5:Number.isFinite(a.night_leaf_offset_c)?Number(a.night_leaf_offset_c):0,I=Number.isFinite(r.leaf_offset_c)?Number(r.leaf_offset_c):L,E=n!==null?n:i!==null&&s!==null&&s>0?_t(i,s,I).spreadC:null,A=(Array.isArray(e.zones)?e.zones:[]).map(k=>({name:k.name,substrate:k.substrate,vwc:Z(t,k.vwc),ec:Z(t,k.ec),ph:Z(t,k.ph),waterTemp:Z(t,k.water_temp)})),D=(Array.isArray(e.jars)?e.jars:[]).map(k=>({name:k.name,rh:Z(t,k.rh),burpThreshold:k.burp_threshold??64}));return{temp:i,rh:s,vpd:o,dpSpread:E,condRisk:l,dli:c,ppfd:_,dryingEq:p,roomTemp:d,roomRh:u,isLightsOn:w,leafOffset:I,hoursOn:a.targets?.hours_on??r.hours_on??null,zones:A,jars:D,tentName:a.name}}function Et(a){return m`
    <div class="live-chip">
      <div class="live-chip-head">
        <span>${a.label}</span>
        <span class="badge ${a.cls}">${a.valStr}</span>
      </div>
      ${a.targetStr?m`<div class="hint">${a.targetStr}</div>`:b}
    </div>
  `}function Nr(a,t){return!Array.isArray(t)||t.length<2||!Number.isFinite(a)?"badge-soft":a>t[1]+5?"badge-danger":a>t[1]?"badge-warn":a>=t[0]?"badge-ok":"badge-soft"}function Be(a,t,e,r){if(!a||!t)return b;let i=a.targets||{},s=t.isLightsOn===!1&&i.night_temp_c?i.night_temp_c:i.day_temp_c,o=[];if(t.temp!==null){let c=s?`${e.live_target_prefix}: ${g(s[0],r,1)}\u2013${g(s[1],r,1)} \xB0C`:"";o.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${g(t.temp,r,1)} \xB0C`,targetStr:c,cls:z(t.temp,s,1.5)})}if(t.rh!==null){let c=i.rh_pct,_=Number.isFinite(i.max_rh_pct)&&t.rh>Number(i.max_rh_pct)?"badge-danger":z(t.rh,c,5),p=c?`${e.live_target_prefix}: ${g(c[0],r,0)}\u2013${g(c[1],r,0)}%`:"";o.push({label:e.col_rh,valStr:`${g(t.rh,r,0)}%`,targetStr:p,cls:_})}if(t.vpd!==null){let c=i.vpd_kpa,_=c?`${e.live_target_prefix}: ${g(c[0],r,2)}\u2013${g(c[1],r,2)} kPa`:"";o.push({label:e.col_vpd,valStr:`${g(t.vpd,r,2)} kPa`,targetStr:_,cls:z(t.vpd,c,.2)})}if(t.dpSpread!==null){let c=i.dp_spread_c??2.5,_=t.dpSpread>=c?"badge-ok":t.dpSpread>=c-.8?"badge-warn":"badge-danger";o.push({label:e.calc_dp_spread,valStr:`${g(t.dpSpread,r,1)} \xB0C`,targetStr:`${e.live_target_prefix}: \u2265 ${g(c,r,1)} \xB0C`,cls:_})}if(t.dli!==null){let c=i.dli,_=c?`${e.live_target_prefix}: ${g(c[0],r,0)}\u2013${g(c[1],r,0)}`:"";o.push({label:e.col_dli,valStr:`${g(t.dli,r,1)} mol/m\xB2/d`,targetStr:_,cls:Nr(t.dli,c)})}if(t.ppfd!==null){let c=i.ppfd,_=c?`${e.live_target_prefix}: ${c[0]}\u2013${c[1]}`:"";o.push({label:e.col_ppfd,valStr:`${Math.round(t.ppfd)} \xB5mol`,targetStr:_,cls:z(t.ppfd,c,100)})}let n=[];for(let c of t.zones){if(c.vwc!==null&&n.push({label:`${c.name} \xB7 VWC`,valStr:`${g(c.vwc,r,1)}%`,targetStr:"",cls:"badge-soft"}),c.ph!==null){let _=c.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];n.push({label:`${c.name} \xB7 pH`,valStr:g(c.ph,r,2),targetStr:`${e.live_target_prefix}: ${g(_[0],r,1)}\u2013${g(_[1],r,1)}`,cls:z(c.ph,_,.3)})}c.ec!==null&&n.push({label:`${c.name} \xB7 EC`,valStr:`${g(c.ec,r,2)} mS/cm`,targetStr:"",cls:"badge-soft"}),c.waterTemp!==null&&n.push({label:`${c.name} \xB7 H\u2082O`,valStr:`${g(c.waterTemp,r,1)} \xB0C`,targetStr:`${e.live_target_prefix}: 18\u201322 \xB0C`,cls:z(c.waterTemp,[18,22],2)})}let l=[];a.phase==="drying"&&t.dryingEq!==null&&l.push({label:"60/60",valStr:t.dryingEq?e.live_eq_ready:e.live_eq_pending,targetStr:"",cls:t.dryingEq?"badge-ok":"badge-soft"});for(let c of t.jars)if(c.rh!==null){let _=c.rh>=c.burpThreshold?"badge-danger":z(c.rh,[58,62],2),p=c.rh>=c.burpThreshold?e.live_burp_due:e.live_jar_ok;l.push({label:c.name,valStr:`${g(c.rh,r,1)}%`,targetStr:p,cls:_})}return!o.length&&!n.length&&!l.length?b:m`
    <div class="live-box">
      <div class="panel-title" style="margin-bottom: 8px;">
        ⚡ ${e.live_now_title.replace("{tent}",a.name)}
      </div>
      ${o.length?m`<div class="live-grid">${o.map(Et)}</div>`:b}
      ${n.length?m`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${e.live_substrate_title}
            </div>
            <div class="live-grid">${n.map(Et)}</div>
          `:b}
      ${l.length?m`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${e.live_postharvest_title}
            </div>
            <div class="live-grid">${l.map(Et)}</div>
          `:b}
    </div>
  `}function Oe(a,t,e,r,i){if(!a||!t)return b;let s=Pe[e]||"light_heat",o=a.targets||{},n=t.isLightsOn===!1&&o.night_temp_c?o.night_temp_c:o.day_temp_c,l=[];if(s==="light_heat")t.temp!==null&&l.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${g(t.temp,i,1)} \xB0C`,targetStr:"",cls:z(t.temp,n,1.5)}),t.vpd!==null&&l.push({label:r.col_vpd,valStr:`${g(t.vpd,i,2)} kPa`,targetStr:"",cls:z(t.vpd,o.vpd_kpa,.2)}),t.ppfd!==null?l.push({label:r.col_ppfd,valStr:`${Math.round(t.ppfd)} \xB5mol`,targetStr:"",cls:z(t.ppfd,o.ppfd,100)}):t.dli!==null&&l.push({label:r.col_dli,valStr:`${g(t.dli,i,1)} mol/m\xB2/d`,targetStr:"",cls:z(t.dli,o.dli,5)});else if(s==="nutrients_vpd"){t.vpd!==null&&l.push({label:r.col_vpd,valStr:`${g(t.vpd,i,2)} kPa`,targetStr:"",cls:z(t.vpd,o.vpd_kpa,.2)});for(let c of t.zones){if(c.ph!==null){let _=c.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];l.push({label:`${c.name} \xB7 pH`,valStr:g(c.ph,i,2),targetStr:"",cls:z(c.ph,_,.3)})}c.ec!==null&&l.push({label:`${c.name} \xB7 EC`,valStr:`${g(c.ec,i,2)} mS/cm`,targetStr:"",cls:"badge-soft"})}}else if(s==="mold"){if(t.rh!==null){let c=Number.isFinite(o.max_rh_pct)&&t.rh>Number(o.max_rh_pct)?"badge-danger":z(t.rh,o.rh_pct,5);l.push({label:r.col_rh,valStr:`${g(t.rh,i,0)}%`,targetStr:"",cls:c})}if(t.dpSpread!==null){let c=o.dp_spread_c??2.5;l.push({label:r.calc_dp_spread,valStr:`${g(t.dpSpread,i,1)} \xB0C`,targetStr:"",cls:t.dpSpread>=c?"badge-ok":"badge-danger"})}t.condRisk!==null&&l.push({label:"Dew / Mold",valStr:t.condRisk?r.condensation_on:r.condensation_off,targetStr:"",cls:t.condRisk?"badge-danger":"badge-ok"})}else if(s==="roots"){for(let c of t.zones)c.vwc!==null&&l.push({label:`${c.name} \xB7 VWC`,valStr:`${g(c.vwc,i,1)}%`,targetStr:"",cls:"badge-soft"}),c.waterTemp!==null&&l.push({label:`${c.name} \xB7 H\u2082O`,valStr:`${g(c.waterTemp,i,1)} \xB0C`,targetStr:"",cls:z(c.waterTemp,[18,22],2)});!l.length&&t.temp!==null&&l.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${g(t.temp,i,1)} \xB0C`,targetStr:"",cls:z(t.temp,n,1.5)})}else s==="pests"&&(t.temp!==null&&l.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${g(t.temp,i,1)} \xB0C`,targetStr:"",cls:z(t.temp,n,1.5)}),t.rh!==null&&l.push({label:r.col_rh,valStr:`${g(t.rh,i,0)}%`,targetStr:"",cls:z(t.rh,o.rh_pct,5)}));return l.length?m`
    <div class="live-diag-box">
      <div class="hint" style="font-weight: 600; margin-bottom: 6px;">
        ⚡ ${r.live_diag_title.replace("{tent}",a.name)}
      </div>
      <div class="live-grid">${l.map(Et)}</div>
    </div>
  `:b}var Ge=ot`
  :host {
    display: block;
  }
  ha-card {
    padding: 16px;
    color: var(--primary-text-color);
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .title {
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.25;
  }
  .subtitle {
    font-size: 0.85rem;
    color: var(--secondary-text-color);
    margin-top: 2px;
  }
  .lang-switch {
    display: inline-flex;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    border-radius: 999px;
    overflow: hidden;
  }
  .lang-btn {
    border: 0;
    background: transparent;
    color: var(--secondary-text-color);
    padding: 6px 12px;
    min-height: 36px;
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
  }
  .lang-btn.active {
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  button:focus-visible,
  select:focus-visible,
  input:focus-visible,
  a:focus-visible {
    outline: 2px solid var(--primary-color, #03a9f4);
    outline-offset: 2px;
  }
  .tab-bar {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    padding-bottom: 10px;
    margin-bottom: 14px;
  }
  .tab-btn {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    background: transparent;
    color: var(--primary-text-color);
    border-radius: 999px;
    padding: 8px 14px;
    min-height: 36px;
    font-size: 0.88rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease;
  }
  .tab-btn.active {
    background: var(--primary-color, #03a9f4);
    border-color: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .step-label {
    font-size: 0.84rem;
    font-weight: 600;
    color: var(--secondary-text-color);
    margin: 10px 0 6px;
  }
  .pill-row,
  .preset-row,
  .status-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 8px;
  }
  .pill,
  .mini-btn {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
    border-radius: 10px;
    padding: 8px 12px;
    min-height: 36px;
    font-size: 0.83rem;
    cursor: pointer;
    text-align: left;
  }
  .mini-btn {
    padding: 6px 11px;
    min-height: 34px;
    font-size: 0.8rem;
  }
  .pill.active,
  .mini-btn.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    font-weight: 600;
  }
  .result-box,
  .panel-card,
  .chapter-card {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    border-radius: 12px;
    padding: 14px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
  }
  .result-box {
    margin-top: 10px;
  }
  .result-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 8px;
  }
  .eyebrow {
    font-size: 0.74rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
  }
  .result-title,
  .panel-title {
    font-size: 1.02rem;
    font-weight: 600;
  }
  .panel-title {
    margin-bottom: 10px;
  }
  .result-subhead {
    font-size: 0.84rem;
    font-weight: 600;
    margin: 10px 0 4px;
  }
  .result-text {
    margin: 4px 0;
    font-size: 0.9rem;
    line-height: 1.48;
  }
  .clean-list {
    margin: 4px 0 8px;
    padding-left: 18px;
    font-size: 0.88rem;
    line-height: 1.48;
  }
  .clean-list li {
    margin-bottom: 4px;
  }
  .result-footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .hint {
    font-size: 0.8rem;
    color: var(--secondary-text-color);
  }
  .link-btn {
    display: inline-block;
    color: var(--primary-color, #03a9f4);
    font-size: 0.84rem;
    font-weight: 600;
    text-decoration: none;
  }
  .link-btn:hover {
    text-decoration: underline;
  }
  .badge {
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    font-size: 0.76rem;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
    line-height: 1.3;
  }
  .badge-soft {
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
    color: var(--secondary-text-color);
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
  }
  .badge-accent {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
    color: var(--primary-text-color);
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 36%, transparent);
  }
  .badge-ok {
    background: rgba(76, 175, 80, 0.18);
    color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, var(--primary-text-color));
    border: 1px solid rgba(76, 175, 80, 0.36);
  }
  .badge-info {
    background: rgba(33, 150, 243, 0.18);
    color: color-mix(in srgb, var(--info-color, #1565c0) 45%, var(--primary-text-color));
    border: 1px solid rgba(33, 150, 243, 0.36);
  }
  .badge-warn {
    background: rgba(255, 152, 0, 0.2);
    color: color-mix(in srgb, var(--warning-color, #e65100) 45%, var(--primary-text-color));
    border: 1px solid rgba(255, 152, 0, 0.42);
  }
  .badge-danger {
    background: rgba(244, 67, 54, 0.18);
    color: color-mix(in srgb, var(--error-color, #c62828) 45%, var(--primary-text-color));
    border: 1px solid rgba(244, 67, 54, 0.38);
  }
  .calc-toolbar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 12px;
  }
  .calc-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  @media (max-width: 760px) {
    .calc-grid {
      grid-template-columns: 1fr;
    }
  }
  .slider-row {
    display: flex;
    justify-content: space-between;
    font-size: 0.84rem;
    margin-top: 8px;
  }
  input[type="range"] {
    width: 100%;
    min-height: 28px;
    accent-color: var(--primary-color, #03a9f4);
    margin: 4px 0 2px;
    cursor: pointer;
  }
  .metric-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    margin: 12px 0 8px;
  }
  .metric-tile {
    border-radius: 10px;
    padding: 8px 10px;
    background: var(--ha-card-background, var(--card-background-color, #fff));
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .metric-label {
    font-size: 0.74rem;
    color: var(--secondary-text-color);
  }
  .metric-value {
    font-size: 1.05rem;
    font-weight: 700;
    margin-top: 2px;
  }
  .metric-value small {
    font-size: 0.74rem;
    font-weight: 500;
    color: var(--secondary-text-color);
  }
  .targets-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 6px;
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.84rem;
  }
  th,
  td {
    padding: 7px 8px;
    text-align: left;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: nowrap;
  }
  th {
    font-size: 0.78rem;
    color: var(--secondary-text-color);
    font-weight: 600;
  }
  tr.row-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  .search-input {
    width: 100%;
    box-sizing: border-box;
    padding: 9px 12px;
    margin-bottom: 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    color: var(--primary-text-color);
    font-size: 0.9rem;
  }
  .chapter-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
    gap: 10px;
  }
  .chapter-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 8px;
    margin-bottom: 6px;
    font-size: 0.94rem;
  }
  .chapter-head-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .search-bar-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 12px;
  }
  .search-bar-row .search-input {
    margin-bottom: 0;
    flex: 1;
  }
  .search-count {
    font-size: 0.78rem;
    color: var(--secondary-text-color);
    white-space: nowrap;
  }
  .chapter-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    border-radius: 6px;
    font-size: 0.76rem;
    font-weight: 700;
    background: var(--primary-color, #03a9f4);
    color: var(--text-primary-color, #fff);
  }
  .checklist-box {
    margin-top: 16px;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 4%, transparent);
  }
  .deviations-box {
    margin-bottom: 14px;
    padding: 12px 14px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
    background: color-mix(in srgb, var(--warning-color, #ff9800) 8%, transparent);
  }
  .deviation-group + .deviation-group {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .deviation-tent {
    font-size: 0.86rem;
    font-weight: 700;
    margin-bottom: 4px;
  }
  .card-footer {
    margin-top: 14px;
    padding-top: 10px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
    font-size: 0.78rem;
    color: var(--secondary-text-color);
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .footer-link {
    color: var(--secondary-text-color);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .footer-link:hover {
    color: var(--primary-color, #03a9f4);
  }
  .header-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .tent-select {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
    color: var(--primary-text-color);
    border-radius: 999px;
    padding: 6px 12px;
    min-height: 36px;
    font-size: 0.82rem;
    font-weight: 600;
  }
  .live-box,
  .live-diag-box {
    margin-bottom: 12px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 35%, transparent);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, transparent);
  }
  .live-diag-box {
    margin: 6px 0 8px;
  }
  .live-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 240px));
    gap: 8px;
  }
  @media (max-width: 520px) {
    .live-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .live-chip {
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.08)));
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
  }
  .live-chip-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    font-size: 0.78rem;
    font-weight: 600;
  }
  .zone-picker-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-bottom: 8px;
  }
  .zone-svg {
    flex-shrink: 0;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.06));
    padding: 3px;
  }
  .diag-visual-row {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    align-items: flex-start;
    margin: 8px 0;
  }
  .symptom-svg-card {
    width: 132px;
    flex-shrink: 0;
    text-align: center;
  }
  .symptom-svg {
    display: block;
    margin: 0 auto;
  }
  .symptom-svg-caption {
    font-size: 0.7rem;
    line-height: 1.25;
    color: var(--secondary-text-color);
    margin-top: 4px;
  }
  .ai-panel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 10px;
  }
  .ai-chips-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 10px;
  }
  .ai-chip {
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--ha-card-background, var(--card-background-color, transparent));
    color: var(--primary-text-color);
    border-radius: 999px;
    padding: 5px 11px;
    font-size: 0.78rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }
  .ai-chip:hover {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  .ai-chip.active {
    border-color: var(--primary-color, #03a9f4);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
    color: var(--primary-color, #03a9f4);
    font-weight: 600;
  }
  .ai-input-row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }
  .ai-toolbar-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
  }
  .ai-sources-dropdown {
    position: relative;
  }
  .ai-sources-dropdown > summary {
    list-style: none;
  }
  .ai-sources-dropdown > summary::-webkit-details-marker {
    display: none;
  }
  .ai-tool-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--ha-card-background, var(--card-background-color, transparent));
    color: var(--secondary-text-color);
    border-radius: 8px;
    padding: 5px 10px;
    min-height: 32px;
    font-size: 0.78rem;
    font-weight: 600;
    cursor: pointer;
    box-sizing: border-box;
  }
  .ai-tool-btn:hover:not(:disabled) {
    border-color: var(--primary-color, #03a9f4);
    color: var(--primary-text-color);
  }
  .ai-tool-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  .ai-sources-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 20;
    min-width: 220px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.16);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .ai-sources-menu-title {
    font-size: 0.72rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--secondary-text-color);
    margin-bottom: 2px;
  }
  .ai-source-option {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.8rem;
    color: var(--primary-text-color);
    cursor: pointer;
    padding: 2px 0;
  }
  .ai-file-input {
    display: none;
  }
  .ai-photo-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .ai-photo-thumb {
    position: relative;
    width: 64px;
    height: 64px;
    border-radius: 8px;
    overflow: hidden;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.32));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.08));
  }
  .ai-photo-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .ai-photo-remove {
    position: absolute;
    top: 2px;
    right: 2px;
    width: 20px;
    height: 20px;
    border: none;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    font-size: 0.85rem;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }
  .ai-result-box {
    margin-top: 10px;
    padding: 12px 14px;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.06)));
  }
  .ai-md {
    font-size: 0.86rem;
    line-height: 1.5;
    color: var(--primary-text-color);
  }
  .ai-md > :first-child {
    margin-top: 0;
  }
  .ai-md > :last-child {
    margin-bottom: 0;
  }
  .ai-md h3,
  .ai-md h4 {
    margin: 12px 0 6px;
    font-size: 0.92rem;
    font-weight: 700;
    color: var(--primary-text-color);
  }
  .ai-md h4 {
    font-size: 0.87rem;
  }
  .ai-md p {
    margin: 6px 0;
  }
  .ai-md ul,
  .ai-md ol {
    margin: 6px 0;
    padding-left: 20px;
  }
  .ai-md li {
    margin: 3px 0;
  }
  .ai-md code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.82em;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
  }
  .ai-md-code {
    margin: 8px 0;
    padding: 8px 10px;
    border-radius: 6px;
    overflow-x: auto;
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
  }
  .ai-md-code code {
    padding: 0;
    background: transparent;
  }
  .ai-md blockquote {
    margin: 8px 0;
    padding: 4px 10px;
    border-left: 3px solid var(--primary-color, #03a9f4);
    color: var(--secondary-text-color);
  }
  .ai-md-table-wrap {
    overflow-x: auto;
    margin: 8px 0;
  }
  .ai-md table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.82rem;
  }
  .ai-md th,
  .ai-md td {
    padding: 5px 8px;
    border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    white-space: normal;
  }
  .ai-md hr {
    border: none;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.25));
    margin: 10px 0;
  }
  .ai-md a {
    color: var(--primary-color, #03a9f4);
  }
  .ai-pre {
    margin: 0;
    white-space: pre-wrap;
    font-family: inherit;
    font-size: 0.84rem;
    line-height: 1.45;
  }
  .setup-report + .setup-report {
    margin-top: 18px;
    padding-top: 16px;
    border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
  }
  .setup-detail-cell {
    white-space: normal;
    min-width: 160px;
  }
  .setup-row-muted td:first-child {
    color: var(--secondary-text-color);
  }
  .setup-rec-list {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .setup-rec-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: 0.88rem;
    line-height: 1.45;
  }
  .tier-legend {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin-bottom: 12px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
    font-size: 0.76rem;
  }
  .tier-legend-title {
    font-weight: 600;
    color: var(--secondary-text-color);
  }
  .tier-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--primary-text-color);
  }
  .setup-header-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .setup-imp-cell {
    font-size: 0.78rem;
    font-weight: 600;
  }
  .imp-core {
    color: var(--primary-color, #03a9f4);
  }
  .imp-high {
    color: var(--warning-color, #e68a00);
  }
  .imp-situational {
    color: var(--secondary-text-color);
  }
  .imp-optional {
    color: var(--secondary-text-color);
    opacity: 0.85;
  }
  .imp-not-needed {
    color: var(--secondary-text-color);
    opacity: 0.65;
  }
  .setup-row-status {
    display: inline-block;
    margin-left: 6px;
    font-size: 0.76rem;
  }
  .setup-row-ok {
    color: var(--success-color, #2e7d32);
    font-weight: 500;
  }
  .setup-rec-link {
    border: none;
    background: transparent;
    padding: 0;
    margin-left: 6px;
    color: var(--warning-color, #e68a00);
    font-size: 0.76rem;
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .setup-download-bar {
    margin-top: 12px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--secondary-background-color, rgba(127, 127, 127, 0.05));
  }
  .setup-download-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .setup-download-select {
    flex: 1 1 180px;
    min-height: 34px;
    padding: 5px 10px;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.35));
    background: var(--ha-card-background, var(--card-background-color, #fff));
    color: var(--primary-text-color);
    font-size: 0.8rem;
  }
  .setup-download-status {
    margin-top: 6px;
    font-size: 0.76rem;
    color: var(--secondary-text-color);
  }
  .setup-download-status.is-error {
    color: var(--error-color, #d9534f);
  }
  .setup-download-status.is-ok {
    color: var(--success-color, #2e7d32);
  }
  .chart-box {
    margin: 8px 0 12px;
    padding: 10px 10px 8px;
    border-radius: 10px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    background: var(--ha-card-background, var(--card-background-color, #fff));
  }
  .chart-box-compact {
    margin: 10px 0 6px;
    padding: 6px 8px;
  }
  .guide-svg-chart {
    display: block;
    width: 100%;
    height: auto;
    overflow: visible;
  }
  .chart-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 12px;
    margin-top: 6px;
    font-size: 0.74rem;
    color: var(--secondary-text-color);
    justify-content: center;
  }
  .chart-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .chart-swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 3px;
    background: var(--swatch);
  }
  .chart-swatch-dot {
    border-radius: 999px;
  }
  .chart-swatch-dashed {
    height: 0;
    width: 14px;
    background: transparent;
    border-top: 2px dashed var(--swatch);
    border-radius: 0;
  }
`;var je={ATTRIBUTE:1,CHILD:2,PROPERTY:3,BOOLEAN_ATTRIBUTE:4,EVENT:5,ELEMENT:6},Pt=a=>(...t)=>({_$litDirective$:a,values:t}),Ft=class{constructor(t){}get _$AU(){return this._$AM._$AU}_$AT(t,e,r){this._$Ct=t,this._$AM=e,this._$Ci=r}_$AS(t,e){return this.update(t,e)}update(t,e){return this.render(...e)}};var dt=class extends Ft{constructor(t){if(super(t),this.it=b,t.type!==je.CHILD)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(t){if(t===b||t==null)return this._t=void 0,this.it=t;if(t===rt)return t;if(typeof t!="string")throw Error(this.constructor.directiveName+"() called with a non-string value");if(t===this.it)return this._t;this.it=t;let e=[t];return e.raw=e,this._t={_$litType$:this.constructor.resultType,strings:e,values:[]}}};dt.directiveName="unsafeHTML",dt.resultType=1;var it=Pt(dt);var Ve=["var(--primary-color, #03a9f4)","#9c27b0","#e91e63","#009688","#ff5722","#3f51b5"];function ie(a){return Ve[a%Ve.length]}function at(a,t,e){return Math.min(e,Math.max(t,a))}function Ur(a){let t=String(a||"").split("/")[0].split("(")[0].trim();return t.length>13?`${t.slice(0,12)}\u2026`:t}function We({phases:a,metric:t="vpd",lang:e="en",sep:r=".",activePhase:i=null,activeEntries:s=null,live:o=null,liveEntries:n=null,t:l={}}){let c=Array.isArray(a)?a:[];if(c.length===0)return"";let _=640,p=204,d=44,u=16,h=16,T=40,w=_-d-u,L=p-h-T,I=w/c.length,E={vpd:{min:.2,max:1.8,ticks:[.4,.8,1.2,1.6],unit:"kPa",dec:2,key:"vpd"},temp:{min:15,max:28,ticks:[16,20,24,28],unit:"\xB0C",dec:1,key:"temp"},rh:{min:35,max:75,ticks:[40,50,60,70],unit:"%",dec:0,key:"rh"},dli:{min:0,max:55,ticks:[0,15,30,45],unit:"mol/m\xB2/d",dec:0,key:"dli"}},A=E[t]||E.vpd,D=v=>d+I*(v+.5),k=v=>h+L*(1-(at(v,A.min,A.max)-A.min)/(A.max-A.min)),X=A.ticks.map(v=>{let S=k(v).toFixed(1);return`
        <line x1="${d}" y1="${S}" x2="${_-u}" y2="${S}" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="${d-6}" y="${(Number(S)+3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--secondary-text-color, #888)">${y(g(v,r,t==="vpd"?1:0))}</text>
      `}).join(""),M=new Set;if(Array.isArray(s)&&s.length>0)for(let v of s)v?.phase&&M.add(v.phase);else i&&M.add(i);let $=c.map((v,S)=>{if(!M.has(v.phase))return"";let R=(d+I*S+2).toFixed(1),F=Math.max(4,I-4).toFixed(1);return`<rect x="${R}" y="${h}" width="${F}" height="${L}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" />`}).join(""),x=(v,S,R,F=0,j=10)=>{let B=[],q=[];for(let C=0;C<c.length;C++){let O=v(c[C]);if(!Array.isArray(O)||O.length<2)continue;let K=D(C)+F,ft=k(O[1]),bt=k(O[0]);B.push({x:K,yHi:ft,yLo:bt});let Dt=Math.max(3,bt-ft),dr=`${c[C].names?.[e]||c[C].names?.en||c[C].phase}: ${g(O[0],r,A.dec)}\u2013${g(O[1],r,A.dec)} ${A.unit}`;q.push(`<rect x="${(K-j/2).toFixed(1)}" y="${ft.toFixed(1)}" width="${j}" height="${Dt.toFixed(1)}" rx="3" fill="${S}" stroke="${R}" stroke-width="1.2"><title>${y(dr)}</title></rect>`)}let tt="";if(B.length>=2){let C=B.map(K=>`${K.x.toFixed(1)},${K.yHi.toFixed(1)}`).join(" "),O=[...B].reverse().map(K=>`${K.x.toFixed(1)},${K.yLo.toFixed(1)}`).join(" ");tt=`<polygon points="${C} ${O}" fill="${S}" fill-opacity="0.28" />`}return`${tt}${q.join("")}`},H="",f=[];if(t==="temp")H+=x(v=>v.day_temp_c,"rgba(255, 152, 0, 0.45)","rgba(230, 126, 0, 0.9)",-6,9),H+=x(v=>v.night_temp_c,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",6,9),f=[{color:"rgba(255, 152, 0, 0.85)",label:l.chart_day_temp||"Day \xB0C"},{color:"rgba(33, 150, 243, 0.85)",label:l.chart_night_temp||"Night \xB0C"}];else if(t==="rh"){H+=x(S=>S.target_rh_pct,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",0,12);let v=c.map((S,R)=>Number.isFinite(S.hard_max_rh_pct)?`${D(R).toFixed(1)},${k(S.hard_max_rh_pct).toFixed(1)}`:null).filter(S=>!!S);v.length>=2&&(H+=`<polyline points="${v.join(" ")}" fill="none" stroke="rgba(244, 67, 54, 0.78)" stroke-width="1.5" stroke-dasharray="4 3" />`),f=[{color:"rgba(33, 150, 243, 0.85)",label:l.chart_target_band||"Target band"},{color:"rgba(244, 67, 54, 0.85)",label:l.chart_rh_cap||"Max RH cap",dashed:!0}]}else t==="dli"?(H+=x(v=>v.dli_mol_m2_d,"rgba(255, 193, 7, 0.48)","rgba(230, 162, 0, 0.92)",0,12),f=[{color:"rgba(230, 162, 0, 0.92)",label:l.chart_target_band||"Target band"}]):(H+=x(v=>v.leaf_vpd_kpa,"rgba(76, 175, 80, 0.42)","rgba(56, 142, 60, 0.92)",0,12),f=[{color:"rgba(76, 175, 80, 0.88)",label:l.chart_target_band||"Target band"}]);let N="",P=[];if(Array.isArray(n)&&n.length>0)n.forEach((v,S)=>{let R=v?.phase?c.findIndex(j=>j.phase===v.phase):-1,F=v?.live?.[A.key];R>=0&&typeof F=="number"&&Number.isFinite(F)&&P.push({name:v.name||l.chart_live_marker||"Live",phaseIdx:R,val:F,color:ie(S)})});else{let v=i?c.findIndex(R=>R.phase===i):-1,S=o?.[A.key];v>=0&&typeof S=="number"&&Number.isFinite(S)&&P.push({name:o?.tentName||l.chart_live_marker||"Live",phaseIdx:v,val:S,color:ie(0)})}let U=new Map;for(let v of P){let S=U.get(v.phaseIdx)||[];S.push(v),U.set(v.phaseIdx,S)}for(let v of U.values()){let S=Math.min(16,(I-10)/Math.max(1,v.length));v.forEach((R,F)=>{let j=(F-(v.length-1)/2)*S,B=D(R.phaseIdx)+j,q=k(R.val),tt=`${g(R.val,r,A.dec)} ${A.unit}`,O=q<h+22||v.length>1&&F%2===1?Math.min(h+L-4,q+16):Math.max(h+10,q-10);N+=`
        <g>
          <title>${y(R.name)}: ${y(tt)}</title>
          <circle cx="${B.toFixed(1)}" cy="${q.toFixed(1)}" r="6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${R.color}" stroke-width="2.5" />
          <circle cx="${B.toFixed(1)}" cy="${q.toFixed(1)}" r="2.6" fill="${R.color}" />
          <text x="${B.toFixed(1)}" y="${O.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(tt)}</text>
        </g>
      `,f.push({color:R.color,label:R.name,dot:!0})})}let W=c.map((v,S)=>{let R=v.names?.[e]||v.names?.en||v.phase,F=Ur(R),j=M.has(v.phase);return`<text x="${D(S).toFixed(1)}" y="${p-22}" text-anchor="middle" font-size="10" font-weight="${j?"700":"500"}" fill="${j?"var(--primary-text-color, #222)":"var(--secondary-text-color, #888)"}"><title>${y(R)}</title>${y(F)}</text>`}).join(""),Y=f.map(v=>`
        <span class="chart-legend-item">
          <span class="chart-swatch ${v.dot?"chart-swatch-dot":""} ${v.dashed?"chart-swatch-dashed":""}" style="--swatch: ${v.color};"></span>
          ${y(v.label)}
        </span>
      `).join(""),G=`${l.chart_phase_title||"Phase targets"} (${A.unit})`;return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${_} ${p}" role="img" aria-label="${y(G)}">
        ${X}
        ${$}
        ${H}
        ${N}
        ${W}
        <text x="${d}" y="11" font-size="10" font-weight="600" fill="var(--secondary-text-color, #888)">${y(A.unit)}</text>
      </svg>
      <div class="chart-legend">${Y}</div>
    </div>
  `}function Ke({airTemp:a,rh:t,leafOffset:e,sep:r=".",live:i=null,tentName:s=null,t:o={}}){let k=12.363636363636363,X=(C,O)=>C<.4||O<2?"rgba(244, 67, 54, 0.34)":C<=.8?"rgba(33, 150, 243, 0.32)":C<=1.2?"rgba(76, 175, 80, 0.36)":C<=1.6?"rgba(0, 150, 136, 0.38)":"rgba(255, 152, 0, 0.36)",M="";for(let C=0;C<11;C++){let O=85-(C+.5)*5;for(let K=0;K<10;K++){let ft=14+(K+.5)*2,bt=_t(ft,O,e),Dt=(36+K*31.4).toFixed(1),ce=(12+C*k).toFixed(1);M+=`<rect x="${Dt}" y="${ce}" width="${(31.4+.4).toFixed(1)}" height="${(k+.4).toFixed(1)}" fill="${X(bt.leafVpd,bt.spreadC)}" />`}}let $=C=>36+(at(C,14,34)-14)/20*314,x=C=>12+(1-(at(C,30,85)-30)/55)*136,H=[14,18,22,26,30,34].map(C=>`<text x="${$(C).toFixed(1)}" y="164" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${C}\xB0</text>`).join(""),f=[30,50,70,85].map(C=>`<text x="31" y="${(x(C)+3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--secondary-text-color, #888)">${C}%</text>`).join(""),N=s||o.chart_live_marker||"Live",P="",U=i?.temp,W=i?.rh,Y=typeof U=="number"&&Number.isFinite(U)&&typeof W=="number"&&Number.isFinite(W);if(Y){let C=$(U).toFixed(1),O=x(W).toFixed(1);P=`<circle cx="${C}" cy="${O}" r="4.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.8" stroke-dasharray="2 1.5"><title>${y(N)}: ${y(g(U,r,1))} \xB0C / ${y(g(W,r,0))}%</title></circle>`}let G=$(a),v=x(t),S=_t(a,t,e),R=`${g(S.leafVpd,r,2)} kPa`,F=54,j=G+8+F>350?G-8-F:G+8,B=at(v-9,14,130),tt=[{color:"rgba(244, 67, 54, 0.55)",label:o.chart_vpd_low||"<0.4"},{color:"rgba(33, 150, 243, 0.55)",label:o.chart_vpd_seedling||"0.4\u20130.8"},{color:"rgba(76, 175, 80, 0.6)",label:o.chart_vpd_veg||"0.8\u20131.2"},{color:"rgba(0, 150, 136, 0.62)",label:o.chart_vpd_flower||"1.2\u20131.6"},{color:"rgba(255, 152, 0, 0.6)",label:o.chart_vpd_high||">1.6"},...Y?[{color:"var(--primary-color, #03a9f4)",label:N,dot:!0}]:[]].map(C=>`<span class="chart-legend-item"><span class="chart-swatch ${C.dot?"chart-swatch-dot":""}" style="--swatch: ${C.color};"></span>${y(C.label)}</span>`).join("");return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 176" role="img" aria-label="${y(o.chart_vpd_map_title||"Leaf VPD map")}">
        <rect x="36" y="12" width="314" height="136" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${M}
        <line x1="${G.toFixed(1)}" y1="12" x2="${G.toFixed(1)}" y2="148" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="36" y1="${v.toFixed(1)}" x2="350" y2="${v.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        ${P}
        <circle cx="${G.toFixed(1)}" cy="${v.toFixed(1)}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <rect x="${j.toFixed(1)}" y="${B.toFixed(1)}" width="${F}" height="16" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" stroke="var(--divider-color, rgba(127,127,127,0.35))" stroke-width="0.8" />
        <text x="${(j+F/2).toFixed(1)}" y="${(B+11.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(R)}</text>
        ${H}
        ${f}
      </svg>
      <div class="chart-legend">${tt}</div>
    </div>
  `}function Ze({dli:a,targetBand:t=null,liveDli:e=null,tentName:r=null,sep:i=".",t:s={}}){let h=M=>10+at(M,0,60)/60*340,T=[{from:0,to:12,color:"rgba(33, 150, 243, 0.25)",label:"<12"},{from:12,to:18,color:"rgba(33, 150, 243, 0.42)",label:"12\u201318"},{from:18,to:40,color:"rgba(76, 175, 80, 0.42)",label:"18\u201340"},{from:40,to:50,color:"rgba(0, 150, 136, 0.48)",label:"40\u201350"},{from:50,to:60,color:"rgba(255, 152, 0, 0.45)",label:"50+"}],w=T.map(M=>{let $=h(M.from),x=h(M.to)-$;return`<rect x="${$.toFixed(1)}" y="24" width="${x.toFixed(1)}" height="16" fill="${M.color}" />`}).join(""),L="";if(Array.isArray(t)&&t.length>=2){let M=h(t[0]),$=h(t[1]);L=`<rect x="${M.toFixed(1)}" y="22" width="${Math.max(4,$-M).toFixed(1)}" height="20" rx="3" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`}let I=r||s.chart_live_marker||"Live",E="",A=typeof e=="number"&&Number.isFinite(e);A&&(E=`<circle cx="${h(e).toFixed(1)}" cy="${24+16/2}" r="4" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.6"><title>${y(I)}: ${y(g(e,i,1))} mol/m\xB2/d</title></circle>`);let D=h(a),k=`${g(a,i,1)} mol/m\xB2/d`,X=A?`<div class="chart-legend"><span class="chart-legend-item"><span class="chart-swatch chart-swatch-dot" style="--swatch: var(--primary-color, #03a9f4);"></span>${y(I)}</span></div>`:"";return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 68" role="img" aria-label="${y(s.chart_dli_band_title||"DLI target band")}">
        <clipPath id="dli-bar-clip"><rect x="10" y="24" width="340" height="16" rx="6" /></clipPath>
        <g clip-path="url(#dli-bar-clip)">${w}</g>
        ${T.map(M=>`<text x="${((h(M.from)+h(M.to))/2).toFixed(1)}" y="54" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${M.label}</text>`).join("")}
        ${L}
        ${E}
        <line x1="${D.toFixed(1)}" y1="19" x2="${D.toFixed(1)}" y2="42" stroke="var(--primary-text-color, #222)" stroke-width="2" />
        <circle cx="${D.toFixed(1)}" cy="${24+16/2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="1.5" />
        <text x="${at(D,48,312).toFixed(1)}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${y(k)}</text>
      </svg>
      ${X}
    </div>
  `}function Ye({dayRh:a,nightRh:t,tentAh:e,roomAh:r,sep:i=".",t:s={}}){let p=k=>82-at(k,0,100)/100*64,d=t>=75?"rgba(244, 67, 54, 0.72)":t>=62?"rgba(255, 152, 0, 0.72)":"rgba(76, 175, 80, 0.72)",u=p(70),h=Math.max(20,e*1.15,r*1.15),T=k=>82-at(k,0,h)/h*64,w=e-r,L=w>=1?"rgba(76, 175, 80, 0.72)":w>.2?"rgba(255, 152, 0, 0.72)":"rgba(244, 67, 54, 0.72)",I=Math.max(2,82-p(a)),E=Math.max(2,82-p(t)),A=Math.max(2,82-T(e)),D=Math.max(2,82-T(r));return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 104" role="img" aria-label="${y(s.chart_night_title||"Night RH spike and absolute humidity")}">
        <line x1="180" y1="8" x2="180" y2="96" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="90" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${y(s.chart_night_rh_panel||"RH Spike (%)")}</text>
        <line x1="18" y1="${u.toFixed(1)}" x2="164" y2="${u.toFixed(1)}" stroke="rgba(244, 67, 54, 0.7)" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="164" y="${(u-3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="rgba(244, 67, 54, 0.85)">70%</text>
        <rect x="34" y="${p(a).toFixed(1)}" width="36" height="${I.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="52" y="${(p(a)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(g(a,i,0))}%</text>
        <text x="52" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${y(s.chart_day_short||"Day")}</text>
        <rect x="98" y="${p(t).toFixed(1)}" width="36" height="${E.toFixed(1)}" rx="4" fill="${d}" />
        <text x="116" y="${(p(t)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(g(t,i,0))}%</text>
        <text x="116" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${y(s.chart_night_short||"Night")}</text>

        <text x="270" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${y(s.chart_ah_panel||"Abs. Humidity (g/m\xB3)")}</text>
        <rect x="214" y="${T(e).toFixed(1)}" width="36" height="${A.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="232" y="${(T(e)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(g(e,i,1))}</text>
        <text x="232" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${y(s.chart_tent_short||"Tent")}</text>
        <rect x="278" y="${T(r).toFixed(1)}" width="36" height="${D.toFixed(1)}" rx="4" fill="${L}" />
        <text x="296" y="${(T(r)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${y(g(r,i,1))}</text>
        <text x="296" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${y(s.chart_room_short||"Room")}</text>
      </svg>
    </div>
  `}function qe({substrates:a,lang:t="en",sep:e=".",activeSub:r=null,activeEntries:i=null,liveZones:s=null,t:o={}}){let n=Array.isArray(a)?a:[];if(n.length===0)return"";let l=640,c=30,_=152,p=20,d=14,u=24,h=d+n.length*c+u,T=l-_-p,w=$=>_+at($,0,100)/100*T,L=new Set;if(Array.isArray(i)&&i.length>0){for(let $ of i)if(Array.isArray($?.substrates))for(let x of $.substrates)L.add(x)}else r&&L.add(r);let I=Array.isArray(s)?s:[],E=[0,25,50,75,100].map($=>{let x=w($).toFixed(1);return`
        <line x1="${x}" y1="${d}" x2="${x}" y2="${h-u}" stroke="var(--divider-color, rgba(127,127,127,0.2))" stroke-width="1" />
        <text x="${x}" y="${h-8}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${$}%</text>
      `}).join(""),A=[],D=0,k=n.map(($,x)=>{let H=d+x*c,f=L.has($.substrate),N=$.names?.[t]||$.names?.en||$.substrate,P=Array.isArray($.veg_vwc_pct)?$.veg_vwc_pct:[0,0],U=Array.isArray($.flower_vwc_pct)?$.flower_vwc_pct:[0,0],W=w(P[0]),Y=Math.max(4,w(P[1])-W),G=w(U[0]),v=Math.max(4,w(U[1])-G),S=I.filter(F=>F.substrate===$.substrate&&typeof F.vwc=="number"&&Number.isFinite(F.vwc)),R=S.map((F,j)=>{let B=ie(D++),q=F.label||F.name||o.chart_live_marker||"Live";A.push({color:B,label:q,dot:!0});let tt=w(F.vwc).toFixed(1),C=S.length>1?(j-(S.length-1)/2)*5:0,O=(H+c/2+C).toFixed(1);return`<circle cx="${tt}" cy="${O}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${B}" stroke-width="2.2"><title>${y(q)}: ${y(g(F.vwc,e,1))}% VWC</title></circle>`}).join("");return`
        ${f?`<rect x="2" y="${H+2}" width="${l-4}" height="${c-4}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.09" />`:""}
        <text x="${_-8}" y="${H+18}" text-anchor="end" font-size="10.5" font-weight="${f?"700":"500"}" fill="${f?"var(--primary-text-color, #222)":"var(--secondary-text-color, #666)"}">${y(N)}</text>
        <rect x="${W.toFixed(1)}" y="${H+6}" width="${Y.toFixed(1)}" height="8" rx="3" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1"><title>${y(o.chart_vwc_veg||"Veg VWC")}: ${y(g(P[0],e))}\u2013${y(g(P[1],e))}%</title></rect>
        <rect x="${G.toFixed(1)}" y="${H+16}" width="${v.toFixed(1)}" height="8" rx="3" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1"><title>${y(o.chart_vwc_flower||"Flower VWC")}: ${y(g(U[0],e))}\u2013${y(g(U[1],e))}%</title></rect>
        ${R}
      `}).join(""),M=[{color:"rgba(76, 175, 80, 0.72)",label:o.chart_vwc_veg||"Veg VWC"},{color:"rgba(255, 152, 0, 0.72)",label:o.chart_vwc_flower||"Flower VWC"},...A].map($=>`<span class="chart-legend-item"><span class="chart-swatch ${$.dot?"chart-swatch-dot":""}" style="--swatch: ${$.color};"></span>${y($.label)}</span>`).join("");return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${l} ${h}" role="img" aria-label="${y(o.chart_vwc_title||"Substrate VWC corridors")}">
        ${E}
        ${k}
      </svg>
      <div class="chart-legend">${M}</div>
    </div>
  `}function Qe({loc:a,inputs:t,activeCtx:e,hasLive:r,calcDirty:i,live:s,callbacks:o}){let n=a.ui,l=Ne(t,a,e),{sep:c,isRev:_,metrics:p,mix:d}=l,u=e?.name||null,h=Ze({dli:l.dli,targetBand:e?.targets?.dli,liveDli:s?.dli,tentName:u,sep:c,t:n}),T=Ke({airTemp:t.airTemp,rh:t.rh,leafOffset:t.leafOffset,sep:c,live:s,tentName:u,t:n}),w=Ye({dayRh:t.rh,nightRh:l.nightRh,tentAh:l.tentAh,roomAh:l.roomAh,sep:c,t:n}),L=E=>A=>{let D=A.target;if(!D)return;let k=Number(D.value);Number.isFinite(k)&&o.onSliderInput(E,k)},I=e?.name?` (${e.name})`:"";return m`
    <div data-calc-toolbar>
      ${r&&i?m`
            <div class="calc-toolbar">
              <button
                type="button"
                class="mini-btn"
                id="btn-reset-live"
                @click=${()=>o.onResetLive()}
              >
                ↺ ${n.calc_reset_live||"Reset to live values"}${I}
              </button>
            </div>
          `:b}
    </div>
    <div class="calc-grid">
      <div class="panel-card">
        <div class="targets-bar">
          <div class="panel-title" style="margin-bottom: 0;">${n.calc_dli_title}</div>
          <div class="preset-row" style="margin-bottom: 0;">
            <button
              type="button"
              class="mini-btn ${_?"":"active"}"
              aria-pressed=${_?"false":"true"}
              data-dlimode="ppfd_to_dli"
              @click=${()=>o.onSelectDliMode("ppfd_to_dli")}
            >
              ${n.calc_mode_ppfd}
            </button>
            <button
              type="button"
              class="mini-btn ${_?"active":""}"
              aria-pressed=${_?"true":"false"}
              data-dlimode="dli_to_ppfd"
              @click=${()=>o.onSelectDliMode("dli_to_ppfd")}
            >
              ${n.calc_mode_dli}
            </button>
          </div>
        </div>
        <div class="preset-row">
          ${[12,18,20].map(E=>{let A=E===12?n.calc_preset_12:E===18?n.calc_preset_18:n.calc_preset_20;return m`
              <button
                type="button"
                class="mini-btn ${t.hours===E?"active":""}"
                aria-pressed=${t.hours===E?"true":"false"}
                data-hours=${E}
                @click=${()=>o.onSelectHoursPreset(E)}
              >
                ${A}
              </button>
            `})}
        </div>
        ${_?m`
              <label class="slider-row" for="in-target-dli">
                <span>${n.calc_target_dli}</span>
                <strong id="out-target-dli">
                  ${g(t.targetDli,c,0)} mol/m²/d
                </strong>
              </label>
              <input
                id="in-target-dli"
                type="range"
                min="10"
                max="60"
                step="1"
                .value=${String(t.targetDli)}
                @input=${L("targetDli")}
              />
            `:m`
              <label class="slider-row" for="in-ppfd">
                <span>${n.calc_ppfd}</span>
                <strong id="out-ppfd">${t.ppfd}</strong>
              </label>
              <input
                id="in-ppfd"
                type="range"
                min="100"
                max="1400"
                step="10"
                .value=${String(t.ppfd)}
                @input=${L("ppfd")}
              />
            `}
        <label class="slider-row" for="in-hours">
          <span>${n.calc_hours}</span>
          <strong id="out-hours">${g(t.hours,c)} h</strong>
        </label>
        <input
          id="in-hours"
          type="range"
          min="6"
          max="24"
          step="1"
          .value=${String(t.hours)}
          @input=${L("hours")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${_?n.calc_req_ppfd:n.calc_dli_out}</div>
            <div class="metric-value" id="out-dli">
              ${_?m`${l.effPpfd} <small>µmol/m²/s</small>`:m`${g(l.dli,c,1)} <small>mol/m²/d</small>`}
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_lux_est}</div>
            <div class="metric-value" id="out-lux">${l.luxStr} <small>lx</small></div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-dli-badge" class="badge ${l.dliState.cls}">
            ${l.dliState.text}
          </span>
          ${l.dliTentBadge?m`<span id="out-dli-tent-badge" class="badge ${l.dliTentBadge.cls}">
                ${l.dliTentBadge.text}
              </span>`:b}
        </div>
        <div data-chart-slot="dli">${it(h)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${n.calc_vpd_title}</div>
        <label class="slider-row" for="in-air-temp">
          <span>${n.calc_air_temp}</span>
          <strong id="out-air-temp">${g(t.airTemp,c,1)} °C</strong>
        </label>
        <input
          id="in-air-temp"
          type="range"
          min="14"
          max="34"
          step="0.5"
          .value=${String(t.airTemp)}
          @input=${L("airTemp")}
        />
        <label class="slider-row" for="in-rh">
          <span>${n.calc_rh}</span>
          <strong id="out-rh">${t.rh}%</strong>
        </label>
        <input
          id="in-rh"
          type="range"
          min="30"
          max="85"
          step="1"
          .value=${String(t.rh)}
          @input=${L("rh")}
        />
        <label class="slider-row" for="in-leaf-offset">
          <span>${n.calc_leaf_offset}</span>
          <strong id="out-leaf-offset">
            ${t.leafOffset>0?"+":""}${g(t.leafOffset,c,1)} °C
          </strong>
        </label>
        <input
          id="in-leaf-offset"
          type="range"
          min="-3"
          max="1"
          step="0.5"
          .value=${String(t.leafOffset)}
          @input=${L("leafOffset")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_leaf_vpd}</div>
            <div class="metric-value" id="out-vpd">
              ${g(p.leafVpd,c,2)} <small>kPa</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_leaf_temp}</div>
            <div class="metric-value" id="out-leaf-temp">
              ${g(p.leafTempC,c,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_dew_point}</div>
            <div class="metric-value" id="out-dp">
              ${g(p.dewPointC,c,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_dp_spread}</div>
            <div class="metric-value" id="out-spread">
              ${g(p.spreadC,c,1)} <small>°C</small>
            </div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-vpd-badge" class="badge ${l.vpdState.cls}">
            ${l.vpdState.text}
          </span>
          <span id="out-mold-badge" class="badge ${l.moldState.cls}">
            ${l.moldState.text}
          </span>
          ${l.vpdTentBadge?m`<span id="out-vpd-tent-badge" class="badge ${l.vpdTentBadge.cls}">
                ${l.vpdTentBadge.text}
              </span>`:b}
        </div>
        <div data-chart-slot="vpd">${it(T)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${n.calc_night_title}</div>
        <label class="slider-row" for="in-night-temp">
          <span>${n.calc_night_temp}</span>
          <strong id="out-night-temp">${g(t.nightTemp,c,1)} °C</strong>
        </label>
        <input
          id="in-night-temp"
          type="range"
          min="14"
          max="26"
          step="0.5"
          .value=${String(t.nightTemp)}
          @input=${L("nightTemp")}
        />
        <label class="slider-row" for="in-room-temp">
          <span>${n.calc_room_temp}</span>
          <strong id="out-room-temp">${g(t.roomTemp,c,1)} °C</strong>
        </label>
        <input
          id="in-room-temp"
          type="range"
          min="12"
          max="30"
          step="0.5"
          .value=${String(t.roomTemp)}
          @input=${L("roomTemp")}
        />
        <label class="slider-row" for="in-room-rh">
          <span>${n.calc_room_rh}</span>
          <strong id="out-room-rh">${t.roomRh}%</strong>
        </label>
        <input
          id="in-room-rh"
          type="range"
          min="25"
          max="85"
          step="1"
          .value=${String(t.roomRh)}
          @input=${L("roomRh")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_night_rh_out}</div>
            <div class="metric-value" id="out-night-rh">
              ${g(l.nightRh,c,1)} <small>%</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_delta_ah}</div>
            <div class="metric-value" id="out-delta-ah">
              ${l.deltaAh>=0?"+":""}${g(l.deltaAh,c,1)}
              <small>g/m³</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_tent_ah}</div>
            <div class="metric-value" id="out-tent-ah">
              ${g(l.tentAh,c,1)} <small>g/m³</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_room_ah}</div>
            <div class="metric-value" id="out-room-ah">
              ${g(l.roomAh,c,1)} <small>g/m³</small>
            </div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-night-badge" class="badge ${l.nightState.cls}">
            ${l.nightState.text}
          </span>
          <span id="out-intake-badge" class="badge ${l.intakeState.cls}">
            ${l.intakeState.text}
          </span>
        </div>
        <div data-chart-slot="night">${it(w)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${n.calc_ec_title}</div>
        <label class="slider-row" for="in-ec">
          <span>${n.calc_ec_in}</span>
          <strong id="out-ec">${g(t.ecVal,c,2)} mS/cm</strong>
        </label>
        <input
          id="in-ec"
          type="range"
          min="0"
          max="3.2"
          step="0.05"
          .value=${String(t.ecVal)}
          @input=${L("ecVal")}
        />
        <div
          class="metric-grid"
          style="grid-template-columns: repeat(3, minmax(0, 1fr));"
        >
          <div class="metric-tile">
            <div class="metric-label">PPM 500</div>
            <div class="metric-value" id="out-ppm-500">${l.ppm500}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">PPM 640</div>
            <div class="metric-value" id="out-ppm-640">${l.ppm640}</div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">PPM 700</div>
            <div class="metric-value" id="out-ppm-700">${l.ppm700}</div>
          </div>
        </div>
        <label class="slider-row" for="in-tap-ec">
          <span>${n.calc_tap_ec}</span>
          <strong id="out-tap-ec">${g(t.tapEc,c,2)} mS/cm</strong>
        </label>
        <input
          id="in-tap-ec"
          type="range"
          min="0.1"
          max="1.5"
          step="0.05"
          .value=${String(t.tapEc)}
          @input=${L("tapEc")}
        />
        <label class="slider-row" for="in-base-ec">
          <span>${n.calc_base_ec}</span>
          <strong id="out-base-ec">${g(t.baseEc,c,2)} mS/cm</strong>
        </label>
        <input
          id="in-base-ec"
          type="range"
          min="0.05"
          max="0.8"
          step="0.05"
          .value=${String(t.baseEc)}
          @input=${L("baseEc")}
        />
        <label class="slider-row" for="in-mix-l">
          <span>${n.calc_volume_l}</span>
          <strong id="out-mix-l">${t.mixLiters} L</strong>
        </label>
        <input
          id="in-mix-l"
          type="range"
          min="1"
          max="100"
          step="1"
          .value=${String(t.mixLiters)}
          @input=${L("mixLiters")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${n.calc_tap_out}</div>
            <div class="metric-value" id="out-tap-l">
              ${g(d.tapL,c,1)} <small>L</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${n.calc_ro_out}</div>
            <div class="metric-value" id="out-ro-l">
              ${g(d.roL,c,1)} <small>L</small>
            </div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-mix-badge" class="badge badge-ok">${l.mixNote}</span>
        </div>
      </div>
    </div>
  `}function zr({loc:a,handbookMode:t,search:e}){let r=e.trim().toLowerCase();if(t==="glossary"){let o=Array.isArray(a.glossary)?a.glossary:[];return{matched:(r?o.filter(l=>[l.term,l.def,l.cat].join(" ").toLowerCase().includes(r)):o).length,total:o.length}}let i=Array.isArray(a.chapters)?a.chapters:[];return{matched:(r?i.filter(o=>[o.num,o.title,o.keywords||"",...o.points||[]].join(" ").toLowerCase().includes(r)):i).length,total:i.length}}function Xe({loc:a,handbookMode:t,search:e,docsUrl:r,callbacks:i}){let s=a.ui,o=t==="glossary",n=o?s.glossary_search_placeholder:s.search_placeholder,l=a.glossary_file||"glossary.md",c=e.trim().toLowerCase(),_=zr({loc:a,handbookMode:t,search:e}),p;if(o){let u=(Array.isArray(a.glossary)?a.glossary:[]).filter(h=>c?[h.term,h.def,h.cat].join(" ").toLowerCase().includes(c):!0);p=u.length>0?u.map(h=>m`
              <div class="chapter-card">
                <div class="chapter-head">
                  <strong>${h.term}</strong>
                  <span class="badge badge-soft">${h.cat}</span>
                </div>
                <p class="hint" style="margin: 4px 0 6px;">${h.def}</p>
                <a
                  class="link-btn"
                  href=${r(h.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${s.read_chapter} ↗</a
                >
              </div>
            `):m`<p class="hint">${s.no_glossary_matches}</p>`}else{let u=(Array.isArray(a.chapters)?a.chapters:[]).filter(h=>c?[h.num,h.title,h.keywords||"",...h.points||[]].join(" ").toLowerCase().includes(c):!0);p=u.length>0?u.map(h=>m`
              <div class="chapter-card">
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${h.num}</span>
                    <strong>${h.title}</strong>
                  </span>
                </div>
                <ul class="clean-list">
                  ${(h.points||[]).map(T=>m`<li>${T}</li>`)}
                </ul>
                <a
                  class="link-btn"
                  href=${r(h.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${s.read_chapter} ↗</a
                >
              </div>
            `):m`<p class="hint">${s.no_matches}</p>`}return m`
    <div class="section-block">
      <div class="pill-row" style="margin-bottom: 10px;">
        <button
          type="button"
          class="pill ${o?"":"active"}"
          aria-pressed=${o?"false":"true"}
          data-hbmode="chapters"
          @click=${()=>i.onSelectHandbookMode("chapters")}
        >
          ${s.hb_chapters}
        </button>
        <button
          type="button"
          class="pill ${o?"active":""}"
          aria-pressed=${o?"true":"false"}
          data-hbmode="glossary"
          @click=${()=>i.onSelectHandbookMode("glossary")}
        >
          ${s.hb_glossary}
        </button>
      </div>
      <div class="search-bar-row">
        <input
          id="in-search"
          class="search-input"
          type="search"
          aria-label=${n}
          placeholder=${n}
          .value=${e}
          @input=${d=>{let u=d.target;u&&i.onSearchInput(u.value)}}
        />
        <span class="search-count" data-search-count aria-live="polite">
          ${_.matched} / ${_.total}
        </span>
      </div>
      <div class="chapter-grid" data-search-results>${p}</div>
      ${o?m`
            <p class="hint" style="margin-top: 10px;">
              <a
                class="link-btn"
                href=${r(l)}
                target="_blank"
                rel="noopener noreferrer"
                >${s.open_glossary} ↗</a
              >
            </p>
          `:b}
    </div>
  `}var Ct=class extends dt{};Ct.directiveName="unsafeSVG",Ct.resultType=2;var ae=Pt(Ct);var Br=/^https?:\/\/[^\s<>"']+$/i;function pt(a){let t=y(a),e=[],i=t.replace(/`([^`\n]+)`/g,(s,o)=>{let n=e.length;return e.push(`<code>${o}</code>`),`\0CODE${n}\0`}).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g,(s,o,n)=>{let l=n.replace(/&amp;/g,"&");return Br.test(l)?`<a href="${y(l)}" target="_blank" rel="noopener noreferrer">${o}</a>`:o});return i=i.replace(/\*\*([^*\n]+)\*\*/g,"<strong>$1</strong>"),i=i.replace(/__([^_\n]+)__/g,"<strong>$1</strong>"),i=i.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g,"$1<em>$2</em>"),i.replace(/\u0000CODE(\d+)\u0000/g,(s,o)=>{let n=Number(o);return e[n]??""})}function se(a){return a.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(e=>e.trim())}function Je(a){let t=se(a);return t.length>=2&&t.every(e=>/^:?-{3,}:?$/.test(e))}function tr(a){let t=String(a||"").replace(/\r\n?/g,`
`).trim();if(!t)return"";let e=t.split(`
`),r=[],i=0;for(;i<e.length;){let s=e[i],o=s.trim();if(!o){i+=1;continue}if(/^```/.test(o)){let c=[];for(i+=1;i<e.length&&!/^```/.test(e[i].trim());)c.push(e[i]),i+=1;i<e.length&&(i+=1),r.push(`<pre class="ai-md-code"><code>${y(c.join(`
`))}</code></pre>`);continue}if(/^([-*_])\1{2,}$/.test(o)){r.push("<hr>"),i+=1;continue}let n=/^(#{1,6})\s+(.+?)\s*#*$/.exec(o);if(n){let _=n[1].length<=2?"h3":"h4";r.push(`<${_}>${pt(n[2])}</${_}>`),i+=1;continue}if(o.includes("|")&&i+1<e.length&&Je(e[i+1])){let c=se(s);i+=2;let _=[];for(;i<e.length&&e[i].trim()!==""&&e[i].includes("|");)_.push(se(e[i])),i+=1;let p=`<thead><tr>${c.map(u=>`<th>${pt(u)}</th>`).join("")}</tr></thead>`,d=_.length?`<tbody>${_.map(u=>`<tr>${c.map((h,T)=>`<td>${pt(u[T]??"")}</td>`).join("")}</tr>`).join("")}</tbody>`:"";r.push(`<div class="ai-md-table-wrap"><table>${p}${d}</table></div>`);continue}if(/^>\s?/.test(o)){let c=[];for(;i<e.length&&/^>\s?/.test(e[i].trim());)c.push(e[i].trim().replace(/^>\s?/,"")),i+=1;r.push(`<blockquote>${c.map(_=>pt(_)).join("<br>")}</blockquote>`);continue}if(/^[-*•]\s+/.test(o)){let c=[];for(;i<e.length&&/^[-*•]\s+/.test(e[i].trim());)c.push(`<li>${pt(e[i].trim().replace(/^[-*•]\s+/,""))}</li>`),i+=1;r.push(`<ul>${c.join("")}</ul>`);continue}if(/^\d+[.)]\s+/.test(o)){let c=[];for(;i<e.length&&/^\d+[.)]\s+/.test(e[i].trim());)c.push(`<li>${pt(e[i].trim().replace(/^\d+[.)]\s+/,""))}</li>`),i+=1;r.push(`<ol>${c.join("")}</ol>`);continue}let l=[];for(;i<e.length&&e[i].trim()!==""&&!/^(#{1,6}\s+|```|>\s?|[-*•]\s+|\d+[.)]\s+|([-*_])\2{2,}$)/.test(e[i].trim())&&!(e[i].includes("|")&&i+1<e.length&&Je(e[i+1]));)l.push(pt(e[i].trim())),i+=1;l.length&&r.push(`<p>${l.join("<br>")}</p>`)}return r.join(`
`)}var Or=["M60 76 C53 56 54 32 60 14 C66 32 67 56 60 76 Z","M58 76 C42 62 31 44 26 26 C40 38 51 54 58 76 Z","M62 76 C78 62 89 44 94 26 C80 38 69 54 62 76 Z","M57 77 C39 74 23 64 14 52 C28 56 44 64 57 77 Z","M63 77 C81 74 97 64 106 52 C92 56 76 64 63 77 Z"],Gr=["M60 76 L60 18","M58 75 L30 30","M62 75 L90 30","M57 76 L19 54","M63 76 L101 54"];function V(a,t,e,r,i=""){let s=Or.map(n=>`<path d="${n}" fill="${a}" stroke="${t}" stroke-width="1.5" stroke-linejoin="round"/>`).join(""),o=Gr.map(n=>`<path d="${n}" stroke="${e}" stroke-width="${r}" stroke-linecap="round" fill="none"/>`).join("");return`${s}${o}<path d="M60 76 L60 92" stroke="${t}" stroke-width="2.2" stroke-linecap="round"/>${i}`}function er(a){let t="#2e9e5b",e="#7b8d81",r=a==="lower"||a==="whole"?t:e,i=a==="upper"||a==="whole"?t:e;return`
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      <rect x="13" y="51" width="22" height="10" rx="2" fill="none" stroke="${e}" stroke-width="1.6"/>
      <path d="M24 51 L24 14" stroke="${a==="whole"?t:e}" stroke-width="2" stroke-linecap="round"/>
      <ellipse cx="24" cy="11" rx="5" ry="7" fill="${a==="flowers"||a==="whole"?"#d99b26":e}" opacity="0.9"/>
      <path d="M24 23 C14 19 9 20 7 24 C13 26 19 26 24 23 Z" fill="${i}"/>
      <path d="M24 23 C34 19 39 20 41 24 C35 26 29 26 24 23 Z" fill="${i}"/>
      <path d="M24 38 C12 34 7 37 5 42 C12 43 19 42 24 38 Z" fill="${r}"/>
      <path d="M24 38 C36 34 41 37 43 42 C36 43 29 42 24 38 Z" fill="${r}"/>
      ${a==="pests"?'<circle cx="28" cy="36" r="11" fill="none" stroke="#d9534f" stroke-width="1.6" stroke-dasharray="3 2"/><circle cx="33" cy="32" r="1.7" fill="#d9534f"/><circle cx="25" cy="39" r="1.5" fill="#d9534f"/>':""}
    </svg>
  `}function rr(a){let t="";switch(a){case"n_def":t=V("#d9d157","#8f8a2c","#b8b03e",1.2);break;case"mg_def":t=V("#e6c949","#2c6b36","#1f6a30",2.2);break;case"k_def":t=V("#4c9a57","#a84a1e","#2d6b37",1.2,'<path d="M60 14 C65 24 66 36 64 48 M26 26 C34 34 41 44 46 54 M94 26 C86 34 79 44 74 54 M14 52 C24 56 34 61 42 66 M106 52 C96 56 86 61 78 66" stroke="#c85c22" stroke-width="3.2" stroke-linecap="round" fill="none"/>');break;case"p_def":t=V("#2a5c4d","#1a3c32","#1d4237",1.2,'<ellipse cx="58" cy="40" rx="5" ry="7" fill="#7c4b7d" opacity="0.82"/><ellipse cx="42" cy="52" rx="4.5" ry="3.5" fill="#8b5536" opacity="0.82"/><ellipse cx="76" cy="49" rx="5" ry="3.5" fill="#7c4b7d" opacity="0.8"/>');break;case"ca_def":t=V("#489652","#275d30","#2e6d38",1.2,'<circle cx="57" cy="34" r="3" fill="#9c421d"/><circle cx="63" cy="46" r="2.6" fill="#8c3917"/><circle cx="43" cy="47" r="2.8" fill="#a44820"/><circle cx="77" cy="42" r="2.5" fill="#9c421d"/><circle cx="31" cy="60" r="2.4" fill="#8c3917"/><circle cx="88" cy="58" r="2.3" fill="#9c421d"/>');break;case"fe_lock":t=V("#f2e04b","#1e6e2f","#186b2b",2.3);break;case"s_def":t=V("#cde368","#7e9b2f","#a9c44b",1.1);break;case"ph_fluct":t=V("#589956","#326334","#2e6334",1.2,'<path d="M56 26 Q64 31 61 42 Q54 37 56 26 Z" fill="#d9a52e" opacity="0.88"/><circle cx="44" cy="45" r="4" fill="#9c4b23" opacity="0.85"/><path d="M72 44 Q83 41 81 52 Q71 53 72 44 Z" fill="#d9a52e" opacity="0.85"/><circle cx="63" cy="54" r="3.2" fill="#8a3e1c" opacity="0.85"/>');break;case"ec_burn":t=V("#43944e","#245c2c","#2b6b34",1.2,'<path d="M58 20 L60 13 L62 20 Z M25 25 L31 32 L27 33 Z M95 25 L89 32 L93 33 Z M13 51 L21 55 L19 58 Z M107 51 L99 55 L101 58 Z" fill="#7d3414"/>');break;case"pm":t=V("#468f50","#25592d","#2b6935",1.2,'<ellipse cx="59" cy="36" rx="7" ry="5" fill="#f3f5f3" opacity="0.9"/><ellipse cx="44" cy="50" rx="6" ry="4" fill="#eef2ee" opacity="0.88"/><ellipse cx="77" cy="47" rx="6.5" ry="4" fill="#f3f5f3" opacity="0.88"/><circle cx="59" cy="36" r="2" fill="#d4ddd4"/>');break;case"mites":t=V("#4a9152","#275c2e","#2e6a36",1.1,'<g fill="#f5e373"><circle cx="57" cy="30" r="1.2"/><circle cx="62" cy="34" r="1.2"/><circle cx="59" cy="42" r="1.2"/><circle cx="45" cy="46" r="1.2"/><circle cx="49" cy="51" r="1.2"/><circle cx="74" cy="45" r="1.2"/><circle cx="78" cy="50" r="1.2"/><circle cx="34" cy="58" r="1.2"/></g><path d="M48 64 L72 64 M51 60 L69 68 M69 60 L51 68" stroke="#e4ece6" stroke-width="0.9" opacity="0.85"/>');break;case"thrips":t=V("#469150","#24582b","#2c6834",1.1,'<path d="M56 30 Q62 35 58 44 Q64 48 60 55 M38 46 Q46 50 49 57 M76 42 Q81 48 74 56" stroke="#dde6ec" stroke-width="3.2" stroke-linecap="round" fill="none" opacity="0.9"/><g fill="#1d2224"><circle cx="59" cy="36" r="1.1"/><circle cx="61" cy="48" r="1.1"/><circle cx="44" cy="51" r="1.1"/><circle cx="77" cy="49" r="1.1"/></g>');break;case"aphids":t=V("#4b9453","#275c2e","#2e6a36",1.1,'<g fill="#b5e048" stroke="#3e6b1e" stroke-width="0.8"><ellipse cx="59" cy="64" rx="2.6" ry="3.5"/><ellipse cx="64" cy="68" rx="2.4" ry="3.2"/><ellipse cx="55" cy="70" rx="2.4" ry="3.2"/><ellipse cx="61" cy="57" rx="2.2" ry="3"/></g><circle cx="74" cy="54" r="2.2" fill="#e6f2ff" opacity="0.85"/>');break;case"whiteflies":t=V("#489151","#275c2e","#2e6a36",1.1,'<g fill="#ffffff" stroke="#8a9ba8" stroke-width="0.8"><path d="M84 22 L92 17 L90 25 Z M84 22 L92 27 L90 19 Z"/><path d="M26 24 L18 19 L20 27 Z M26 24 L18 29 L20 21 Z"/><path d="M96 42 L104 38 L102 46 Z"/></g>');break;case"broad_mites":t='<path d="M56 78 C46 58 48 34 61 18 C67 34 73 48 64 78 Z" fill="#3a8a49" stroke="#1e592a" stroke-width="1.6"/><path d="M55 74 C36 68 25 52 33 42 C41 48 49 58 55 74 Z" fill="#469955" stroke="#1e592a" stroke-width="1.5"/><circle cx="78" cy="34" r="14" fill="#edf4ef" stroke="#2c6b36" stroke-width="2"/><line x1="88" y1="44" x2="100" y2="56" stroke="#2c6b36" stroke-width="3.2" stroke-linecap="round"/><text x="78" y="38" text-anchor="middle" font-size="10" font-weight="700" fill="#1e592a">60\xD7</text>';break;case"light_stress":t='<path d="M60 88 L60 54" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M60 58 C42 64 26 52 20 34 C32 48 46 52 60 50 Z" fill="#529e5a" stroke="#265c2d" stroke-width="1.6"/><path d="M60 58 C78 64 94 52 100 34 C88 48 74 52 60 50 Z" fill="#e6e68a" stroke="#8a8224" stroke-width="1.6"/><g stroke="#f0b429" stroke-width="2" stroke-linecap="round"><line x1="42" y1="12" x2="46" y2="24"/><line x1="60" y1="8" x2="60" y2="22"/><line x1="78" y1="12" x2="74" y2="24"/></g>';break;case"n_tox":t='<path d="M60 88 L60 40" stroke="#174723" stroke-width="3" stroke-linecap="round"/><path d="M60 46 C44 40 24 44 20 68 C27 56 42 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/><path d="M60 46 C76 40 96 44 100 68 C93 56 78 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/>';break;case"wind_burn":t='<path d="M64 88 L64 36" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M64 46 C82 40 96 42 102 48 C90 52 78 52 64 52 Z" fill="#4c9956" stroke="#265c2d" stroke-width="1.5"/><path d="M64 46 C48 40 38 52 44 68 C48 56 54 54 64 54 Z" fill="#3a7c43" stroke="#1d4d24" stroke-width="1.6"/><g stroke="#3498db" stroke-width="2" stroke-linecap="round" fill="none"><path d="M10 38 H32 L27 33"/><path d="M8 50 H30 L25 45"/><path d="M12 62 H32 L27 57"/></g>';break;case"overwater":t='<rect x="34" y="68" width="52" height="22" rx="4" fill="#3b5f7a" stroke="#244259" stroke-width="1.6"/><path d="M60 68 L60 32" stroke="#2b6b34" stroke-width="3"/><path d="M60 38 C42 28 24 42 26 64 C34 50 46 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M60 38 C78 28 96 42 94 64 C86 50 74 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M44 79 Q52 75 60 79 T76 79" stroke="#8fd3ff" stroke-width="2" fill="none"/>';break;case"underwater":t='<rect x="34" y="68" width="52" height="22" rx="4" fill="#b59268" stroke="#7d5f3c" stroke-width="1.6"/><path d="M60 68 L60 34" stroke="#5b8248" stroke-width="2.4"/><path d="M60 40 C48 46 38 56 34 66 C42 58 50 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M60 40 C72 46 82 56 86 66 C78 58 70 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M44 74 L50 82 L56 76 M68 74 L74 83" stroke="#6e4f2c" stroke-width="1.3" fill="none"/>';break;case"pythium":t='<rect x="30" y="54" width="60" height="36" rx="4" fill="#5e4736" stroke="#3d2c20" stroke-width="1.6"/><path d="M60 54 L60 22" stroke="#5d854c" stroke-width="2.6"/><path d="M60 28 C44 34 36 44 34 50 C44 44 52 38 60 35 Z" fill="#82ab62"/><path d="M60 28 C76 34 84 44 86 50 C76 44 68 38 60 35 Z" fill="#82ab62"/><path d="M60 56 C52 66 46 76 42 86 M60 56 C58 68 62 78 58 88 M60 56 C68 66 74 74 78 86" stroke="#7a431d" stroke-width="2.8" stroke-linecap="round" fill="none"/>';break;case"damping_off":t='<rect x="26" y="66" width="68" height="24" rx="4" fill="#3f5d70" stroke="#274050" stroke-width="1.6"/><path d="M60 66 L60 58" stroke="#6e3a1c" stroke-width="1.8"/><path d="M60 58 Q74 44 88 48" stroke="#559e58" stroke-width="2.6" fill="none" stroke-linecap="round"/><ellipse cx="90" cy="44" rx="8" ry="4" fill="#6ab86d"/><ellipse cx="92" cy="52" rx="7" ry="3.5" fill="#6ab86d"/>';break;case"botrytis":t='<path d="M60 14 C76 24 82 52 74 78 L46 78 C38 52 44 24 60 14 Z" fill="#4a8c4e" stroke="#255429" stroke-width="1.6"/><ellipse cx="60" cy="48" rx="11" ry="15" fill="#7d6e60" opacity="0.95"/><path d="M74 44 L98 34 L94 42 L76 48 Z" fill="#e5cc4e" stroke="#998422" stroke-width="1.2"/><path d="M60 78 L60 92" stroke="#2b6330" stroke-width="3"/>';break;case"hermie":t='<path d="M60 16 C74 26 78 52 72 76 L48 76 C42 52 46 26 60 16 Z" fill="#468c4d" stroke="#245429" stroke-width="1.6"/><path d="M55 34 Q60 24 64 34" stroke="#f5d536" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M64 46 Q72 38 71 49" stroke="#f5d536" stroke-width="3.6" stroke-linecap="round" fill="none"/><circle cx="48" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/><circle cx="72" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/>';break;case"foxtailing":t='<path d="M60 28 C74 36 78 56 72 78 L48 78 C42 56 46 36 60 28 Z" fill="#488f4f" stroke="#245429" stroke-width="1.6"/><path d="M58 34 L54 14 L62 28 L68 12 L70 34 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.4" stroke-linejoin="round"/><path d="M46 46 L36 30 L50 40 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.3"/><line x1="48" y1="8" x2="72" y2="8" stroke="#f0b429" stroke-width="2.5" stroke-linecap="round"/>';break;case"hlvd":t='<path d="M46 88 L46 46 L72 64" stroke="#6c7d55" stroke-width="2.6" stroke-linecap="round" fill="none"/><circle cx="46" cy="36" r="6" fill="#7ca368"/><circle cx="74" cy="64" r="5" fill="#7ca368"/><rect x="66" y="18" width="38" height="22" rx="6" fill="#edf4ef" stroke="#2c6b36" stroke-width="1.5"/><text x="85" y="33" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1e592a">PCR</text>';break;case"gnats":t='<rect x="20" y="62" width="80" height="28" rx="4" fill="#4e3d2f" stroke="#30241b" stroke-width="1.6"/><rect x="78" y="22" width="18" height="26" rx="2" fill="#f5d536" stroke="#a68c16" stroke-width="1.4"/><g fill="#1c1f22"><circle cx="38" cy="40" r="2.6"/><circle cx="56" cy="32" r="2.6"/><circle cx="48" cy="50" r="2.4"/><circle cx="86" cy="33" r="2"/></g><g stroke="#667" stroke-width="1"><line x1="34" y1="37" x2="42" y2="37"/><line x1="52" y1="29" x2="60" y2="29"/></g>';break;default:t=V("#4b9453","#275c2e","#2e6a36",1.2)}return`<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${t}</svg>`}var jr=["live_climate","statistics","hardware"];function Vr(a){return Array.isArray(a.ai_sections)&&a.ai_sections.length>0?a.ai_sections:[...jr]}function Wr(a,t){if(t.selectedSections===null)return[...a];let e=new Set(t.selectedSections);return a.filter(r=>e.has(r))}function Kr(a,t,e,r,i){let s=i.ai_prompts;if(!s)return[];let o=[];return s.overall_label&&s.overall_text&&o.push({id:"overall",label:s.overall_label,text:s.overall_text}),s.climate_label&&s.climate_text&&o.push({id:"climate",label:s.climate_label,text:s.climate_text}),(e.includes("camera")||t.photos.length>0)&&s.leaf_photo_label&&s.leaf_photo_text&&o.push({id:"leaf_photo",label:s.leaf_photo_label,text:s.leaf_photo_text}),a.phase==="drying"||a.phase==="curing"?s.drying_label&&s.drying_text&&o.push({id:"drying",label:s.drying_label,text:s.drying_text}):s.phase_label&&s.phase_text&&o.push({id:"phase",label:s.phase_label,text:s.phase_text}),e.includes("energy")&&s.energy_label&&s.energy_text&&o.push({id:"energy",label:s.energy_label,text:s.energy_text}),s.symptom_label&&s.symptom_text&&r.cause&&o.push({id:`symptom_${r.id}`,label:s.symptom_label.replace("{cause}",r.cause),text:s.symptom_text.replace("{cause}",r.cause).replace("{symptom}",r.label)}),o}function Zr(a,t,e,r,i){if(!a||!a.ai_task_entity||!a.entities?.status||!t)return b;let s=Vr(a),o=Wr(s,t),n=new Set(o),l=Kr(a,t,s,e,r),c=o.length===s.length?(r.ai_sources_all||"Data: All ({total}/{total})").replace(/\{total\}/g,String(s.length)):(r.ai_sources_btn||"Data: {selected}/{total}").replace("{selected}",String(o.length)).replace("{total}",String(s.length)),_=t.photos.length>=3,p=b;if(t.error)p=m`
      <p class="hint" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${r.ai_error} ${t.error}
      </p>
    `;else if(t.result){let d=t.result.camera_attached?r.ai_cam_yes:t.result.camera_skipped_reason==="dark_period_guard"?r.ai_cam_dark:t.result.camera_skipped_reason==="disabled"&&r.ai_cam_disabled||r.ai_cam_no,u=Number(t.result.user_photos_attached||0),h=tr(t.result.analysis||"");p=m`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 8px;">
          <span class="badge badge-soft">${a.name}</span>
          <span class="badge ${t.result.camera_attached?"badge-ok":"badge-soft"}">
            ${d}
          </span>
          ${u>0?m`
                <span class="badge badge-ok">
                  📷
                  ${(r.ai_photo_badge||"+{count} photo(s)").replace("{count}",String(u))}
                </span>
              `:b}
        </div>
        <div class="ai-md">${it(h)}</div>
      </div>
    `}return m`
    <div class="panel-card ai-panel" style="margin-top: 12px;">
      <div class="ai-panel-head">
        <div class="panel-title" style="margin-bottom: 0;">
          ✨ ${r.ai_title} · ${a.name}
        </div>
        <span class="badge badge-soft">${r.ai_readonly_badge||"Read-Only"}</span>
      </div>
      ${l.length>0?m`
            <div class="ai-chips-row">
              ${l.map(d=>m`
                  <button
                    type="button"
                    class="ai-chip ${t.focus.trim()===d.text.trim()?"active":""}"
                    data-ai-chip=${d.id}
                    @click=${()=>i.onSelectAiPrompt(d.text)}
                  >
                    ${d.label}
                  </button>
                `)}
            </div>
          `:b}
      <form
        class="ai-input-row"
        id="form-ai-check"
        @submit=${d=>{d.preventDefault(),i.onRunAiCheck()}}
      >
        <input
          id="in-ai-focus"
          class="search-input"
          style="margin-bottom: 0; flex: 1;"
          type="text"
          aria-label=${r.ai_focus_placeholder}
          placeholder=${r.ai_focus_placeholder}
          .value=${t.focus}
          @input=${d=>{let u=d.target;u&&i.onAiFocusInput(u.value)}}
        />
        <button
          type="submit"
          class="pill active"
          id="btn-run-ai"
          ?disabled=${t.busy}
        >
          ${t.busy?r.ai_running:r.ai_run_btn}
        </button>
      </form>
      <div class="ai-toolbar-row">
        <details class="ai-sources-dropdown" id="ai-sources-dropdown">
          <summary class="ai-tool-btn" aria-label=${r.ai_sources_title||"Context data sources"}>
            <span>${c}</span>
            <span aria-hidden="true">▾</span>
          </summary>
          <div class="ai-sources-menu">
            <div class="ai-sources-menu-title">
              ${r.ai_sources_title||"Context data sources"}
            </div>
            ${s.map(d=>{let u=r.ai_sources?.[d]||d;return m`
                <label class="ai-source-option">
                  <input
                    type="checkbox"
                    data-ai-section=${d}
                    .checked=${n.has(d)}
                    @change=${()=>i.onToggleAiSection(d)}
                  />
                  <span>${u}</span>
                </label>
              `})}
          </div>
        </details>
        <input
          id="in-ai-photos"
          class="ai-file-input"
          type="file"
          accept="image/*"
          multiple
          @change=${d=>{let u=d.target;u?.files&&u.files.length>0&&(i.onAddAiPhotos(u.files),u.value="")}}
        />
        <button
          type="button"
          class="ai-tool-btn"
          id="btn-ai-photo"
          title=${r.ai_photo_btn_title||""}
          ?disabled=${_||t.busy}
          @click=${d=>{d.currentTarget?.getRootNode()?.getElementById("in-ai-photos")?.click()}}
        >
          📷 ${r.ai_photo_btn||"Photo"}${t.photos.length>0?` (${t.photos.length}/${3})`:""}
        </button>
      </div>
      ${t.photos.length>0?m`
            <div class="ai-photo-strip">
              ${t.photos.map(d=>m`
                  <div class="ai-photo-thumb" data-photo-id=${d.id}>
                    <img src=${d.previewUrl} alt=${d.name} />
                    <button
                      type="button"
                      class="ai-photo-remove"
                      aria-label=${r.ai_photo_remove||"Remove photo"}
                      @click=${()=>i.onRemoveAiPhoto(d.id)}
                    >
                      ×
                    </button>
                  </div>
                `)}
            </div>
          `:b}
      ${p}
    </div>
  `}function ir({loc:a,zoneId:t,symptomId:e,docsUrl:r,activeCtx:i,live:s,aiState:o,callbacks:n}){let l=a.ui,c=a.decimal_sep||".",_=Array.isArray(a.triage_zones)?a.triage_zones:[],p=_.find(h=>h.id===t)||_[0];if(!p)return{template:b,zoneId:t,symptomId:e};let d=p.symptoms.find(h=>h.id===e)||p.symptoms[0];return{template:m`
    <div class="section-block">
      <div class="step-label">${l.diag_step1}</div>
      <div class="zone-picker-wrap">
        ${ae(er(p.id))}
        <div class="pill-row" style="margin-bottom: 0; flex: 1;">
          ${_.map(h=>m`
              <button
                type="button"
                class="pill ${h.id===p.id?"active":""}"
                aria-pressed=${h.id===p.id?"true":"false"}
                data-zone=${h.id}
                @click=${()=>n.onSelectZone(h.id,h.symptoms[0].id)}
              >
                ${h.label}
              </button>
            `)}
        </div>
      </div>
      <div class="step-label">${l.diag_step2}</div>
      <div class="pill-row">
        ${p.symptoms.map(h=>m`
            <button
              type="button"
              class="pill pill-sub ${h.id===d.id?"active":""}"
              aria-pressed=${h.id===d.id?"true":"false"}
              data-symptom=${h.id}
              @click=${()=>n.onSelectSymptom(h.id)}
            >
              ${h.label}
            </button>
          `)}
      </div>
      <div class="result-box">
        <div class="result-header">
          <div>
            <div class="eyebrow">${l.diag_cause}</div>
            <div class="result-title">${d.cause}</div>
          </div>
          <span class="badge badge-accent">${d.tag}</span>
        </div>
        <div class="diag-visual-row">
          <div class="symptom-svg-card">
            ${ae(rr(d.id))}
            <div class="symptom-svg-caption">${l.diag_svg_caption}</div>
          </div>
          <div style="flex: 1; min-width: 210px;">
            <p class="result-text" style="margin-top: 0;">
              <strong>${l.diag_why}:</strong> ${d.why}
            </p>
            <div class="result-subhead">${l.diag_check}</div>
            <div data-live-slot="diag-live">
              ${Oe(i,s,d.id,l,c)}
            </div>
            <ul class="clean-list">
              ${d.check.map(h=>m`<li>${h}</li>`)}
            </ul>
          </div>
        </div>
        <div class="result-subhead">${l.diag_action}</div>
        <p class="result-text">${d.action}</p>
        ${d.confused?m`
              <p class="result-text">
                <strong>${l.diag_confused}:</strong> ${d.confused}
              </p>
            `:b}
        <div class="result-footer">
          <span class="hint">${l.diag_note}</span>
          <a
            class="link-btn"
            href=${r(d.chapter)}
            target="_blank"
            rel="noopener noreferrer"
            >${l.read_chapter} ↗</a
          >
        </div>
      </div>
      ${Zr(i,o,d,l,n)}
    </div>
  `,zoneId:p.id,symptomId:d.id}}function ar(a){return a==="variable"?"badge-ok":a==="stepped"||a==="on_off"?"badge-info":a==="passive"?"badge-accent":"badge-soft"}function Yr(a){return a==="P0"?"badge-danger":a==="P1"?"badge-warn":a==="P2"?"badge-info":"badge-soft"}function qr(a){return a==="core"?"imp-core":a==="high"?"imp-high":a==="situational"?"imp-situational":a==="not_needed"?"imp-not-needed":"imp-optional"}function Qr(a){return a==="full"?"badge-ok":a==="precision"?"badge-info":a==="starter"?"badge-accent":"badge-soft"}function sr({loc:a,lang:t,reports:e,recipesUrl:r,docsUrl:i,reportStateByEntity:s,callbacks:o}){let n=a.ui,l=a.decimal_sep||".",c=Array.isArray(e)?e:[],_=c.length>1,p=Array.isArray(a.chapters)&&a.chapters[0]?.file||"00-planning-and-setup-basics.md",d=n.setup_tiers||{},u=[{code:"T0",tier:"none",label:d.none||"Not configured"},{code:"T1",tier:"passive",label:d.passive||"Monitor only"},{code:"T2",tier:"on_off",label:d.on_off||"On / Off"},{code:"T3",tier:"stepped",label:d.stepped||"Stepped"},{code:"T4",tier:"variable",label:d.variable||"Variable / Loop"}];return m`
    <div class="section-block">
      ${_?m`<div class="panel-title">${n.setup_title}</div>`:b}
      <div class="tier-legend" aria-label=${n.setup_legend_title||"Control tiers"}>
        <span class="tier-legend-title">
          ${n.setup_legend_title||"Control tiers:"}
        </span>
        ${u.map(h=>m`
            <span class="tier-legend-item">
              <span class="badge ${ar(h.tier)}">${h.code}</span>
              ${h.label}
            </span>
          `)}
      </div>

      ${c.map((h,T)=>{let w=h.i18n?.[t]||h.i18n?.en||h,L=Array.isArray(w.capabilities)?w.capabilities:[],I=Array.isArray(w.recommendations)?w.recommendations:[],E=g(Number(h.observed_hours||0),l,1),A=g(Number(h.observed_hours||0),l,0),D=g(Number(h.warmup_hours||72),l,0),k;I.length>0?k=m`<span class="badge badge-warn">
            ${n.setup_status_recs.replace("{count}",String(I.length))}
          </span>`:h.warmup_complete?k=m`<span class="badge badge-ok">${n.setup_status_ok}</span>`:k=m`<span class="badge badge-soft">
            ${n.setup_status_warmup.replace("{observed}",E).replace("{warmup}",D)}
          </span>`;let X=_?h.growbox:n.setup_title,M=h.status_entity_id||"",$=M&&s[M]||{scope:"current",busy:!1,statusText:"",statusKind:""};return m`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${X}</div>
              <div class="setup-header-badges">
                ${w.setup_stage_label?m`<span class="badge ${Qr(h.setup_stage)}">
                      ${w.setup_stage_label}
                    </span>`:b}
                ${k}
              </div>
            </div>

            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>${n.setup_col_importance||"Importance"}</th>
                    <th>${n.setup_col_subsystem}</th>
                    <th>${n.setup_col_tier}</th>
                    <th>${n.setup_col_details}</th>
                  </tr>
                </thead>
                <tbody>
                  ${L.map(x=>{let H=!!(x.tier&&x.tier!=="none"),f=x.importance==="not_needed"&&!H,N=x.tier_code?`${x.tier_code} \xB7 `:"",P=b;if(x.advisor_status==="bottleneck"&&x.recommendation_code){let U=`rec-${T}-${x.recommendation_code}`;P=m`<button
                        type="button"
                        class="setup-rec-link"
                        data-scroll-rec=${U}
                        @click=${()=>o.onScrollToRecommendation(U)}
                      >
                        ${n.setup_row_see_rec||"See recommendation \u2193"}
                      </button>`}else x.advisor_status==="room_ok"&&x.advisor_status_label?P=m`<span class="setup-row-status setup-row-ok">
                        ${x.advisor_status_label}
                      </span>`:x.advisor_status==="not_needed"&&x.advisor_status_label&&(P=m`<span class="hint">
                        ${x.advisor_status_label}
                      </span>`);return m`
                      <tr class=${H?"":"setup-row-muted"}>
                        <td class="setup-imp-cell ${qr(x.importance)}">
                          ${x.importance_label||"\u2014"}
                        </td>
                        <td><strong>${x.label||x.subsystem||""}</strong></td>
                        <td>
                          ${f?m`<span class="badge badge-soft">
                                ${x.importance_label||"\u2014"}
                              </span>`:m`<span class="badge ${ar(x.tier)}">
                                ${`${N}${x.tier_label||x.tier||""}`}
                              </span>`}
                        </td>
                        <td class="setup-detail-cell">
                          ${x.detail||P!==b?m`${x.detail||""}${P}`:m`<span class="hint">—</span>`}
                        </td>
                      </tr>
                    `})}
                </tbody>
              </table>
            </div>

            ${I.length>0?m`
                  <div class="panel-card" style="margin-top: 12px;">
                    <div class="panel-title">${n.setup_rec_heading}</div>
                    <ul class="setup-rec-list">
                      ${I.map(x=>m`
                          <li
                            class="setup-rec-item"
                            id=${`rec-${T}-${x.code||""}`}
                          >
                            <span class="badge ${Yr(x.priority)}">
                              ${x.priority||""}
                            </span>
                            <div>
                              <strong>${x.title||""}:</strong>
                              <span>${x.reason||""}</span>
                            </div>
                          </li>
                        `)}
                    </ul>
                  </div>
                `:b}

            ${h.warmup_complete?I.length===0?m`
                    <div class="checklist-box">
                      <span class="badge badge-ok">
                        ${n.setup_all_good.replace("{observed}",A)}
                      </span>
                    </div>
                  `:b:m`
                  <div class="checklist-box">
                    <span class="hint">
                      ${n.setup_warmup_note.replace("{observed}",E).replaceAll("{warmup}",D)}
                    </span>
                  </div>
                `}

            ${M?m`
                  <div class="setup-download-bar">
                    <div class="panel-title" style="margin-bottom: 8px;">
                      ⬇ ${n.setup_report_title||"Download grow report"}
                    </div>
                    <div class="setup-download-controls">
                      <select
                        class="setup-download-select"
                        data-setup-report-scope=${M}
                        aria-label=${n.setup_report_scope_label||"Run scope"}
                        ?disabled=${$.busy}
                        .value=${$.scope}
                        @change=${x=>{let f=x.target?.value;(f==="current"||f==="latest"||f==="all")&&o.onChangeReportScope(M,f)}}
                      >
                        <option
                          value="current"
                          ?selected=${$.scope==="current"}
                        >
                          ${n.setup_report_scope_current||"Current run (interim)"}
                        </option>
                        <option
                          value="latest"
                          ?selected=${$.scope==="latest"}
                        >
                          ${n.setup_report_scope_latest||"Latest finished"}
                        </option>
                        <option value="all" ?selected=${$.scope==="all"}>
                          ${n.setup_report_scope_all||"All runs"}
                        </option>
                      </select>
                      ${["markdown","json","csv"].map(x=>{let H=x==="markdown"?"Markdown":x==="json"?"JSON":"CSV";return m`
                          <button
                            type="button"
                            class="mini-btn"
                            data-setup-report-format=${x}
                            data-setup-report-entity=${M}
                            data-setup-report-name=${h.growbox}
                            ?disabled=${$.busy}
                            @click=${()=>o.onDownloadReport(M,h.growbox,x)}
                          >
                            ⬇ ${H}
                          </button>
                        `})}
                    </div>
                    ${$.statusText?m`<div
                          class="setup-download-status ${$.statusKind}"
                          role="status"
                        >
                          ${$.statusText}
                        </div>`:b}
                  </div>
                `:b}
          </div>
        `})}

      <div class="result-footer">
        <a
          class="link-btn"
          href=${r}
          target="_blank"
          rel="noopener noreferrer"
          >${n.setup_recipes_link} ↗</a
        >
        <a
          class="link-btn"
          href=${i(p)}
          target="_blank"
          rel="noopener noreferrer"
          >${n.setup_ch00_link} ↗</a
        >
      </div>
    </div>
  `}function or({loc:a,lang:t,config:e,genetics:r,phaseMetric:i,phases:s,substrates:o,activeCtx:n,live:l,liveEntries:c,allLiveZones:_,callbacks:p}){let d=a.ui,u=a.decimal_sep||".",h=n?.phase||e.active_phase||null,T=e.active_substrate||null,w=Array.isArray(e.active_entries)?e.active_entries:null,L=!!(w&&w.length>=2),I=w?w.filter(f=>Array.isArray(f.deviations)&&f.deviations.length>0):[],E=r==="autoflower",A=Number(e.autoflower_hours_on)||18,D=Math.max(0,Math.round((24-A)*10)/10),k=`${g(A,u)}/${g(D,u)}`,X=d.targets_genetics_auto.replace("{sched}",k),M=s.some(f=>!!f.akf_rh_cap_active),$=[{key:"vpd",label:d.chart_metric_vpd||"Leaf VPD"},{key:"temp",label:d.chart_metric_temp||"Temp \xB0C"},{key:"rh",label:d.chart_metric_rh||"RH %"},{key:"dli",label:d.chart_metric_dli||"DLI"}],x=We({phases:s,metric:i,lang:t,sep:u,activePhase:h,activeEntries:w,live:l,liveEntries:c,t:d}),H=qe({substrates:o,lang:t,sep:u,activeSub:T,activeEntries:w,liveZones:_.length?_:l?.zones||[],t:d});return m`
    <div class="section-block">
      <div data-live-slot="targets-bar">
        ${Be(n,l,d,u)}
      </div>

      ${I.length>0?m`
            <div class="deviations-box">
              <div class="panel-title" style="margin-bottom: 6px;">
                ${d.deviations_title}
              </div>
              ${I.map(f=>m`
                  <div class="deviation-group">
                    <div class="deviation-tent">${f.name}</div>
                    <ul class="clean-list">
                      ${(f.deviations||[]).map(N=>{let P=N.i18n?.[t]||N.i18n?.en||{};return m`
                          <li>
                            <strong>${P.label||""}:</strong>
                            <code>${P.configured||""}</code>
                            <span class="hint">
                              (${d.deviations_rec} ${P.recommended||""} ·
                              ${P.source||""})
                            </span>
                          </li>
                        `})}
                    </ul>
                  </div>
                `)}
            </div>
          `:b}

      <div class="targets-bar">
        <div class="panel-title" style="margin-bottom: 0;">
          ${d.chart_phase_title||d.targets_phases}
        </div>
        <div class="preset-row" style="margin-bottom: 0;">
          ${$.map(f=>m`
              <button
                type="button"
                class="mini-btn ${i===f.key?"active":""}"
                aria-pressed=${i===f.key?"true":"false"}
                data-chart-metric=${f.key}
                @click=${()=>p.onSelectPhaseMetric(f.key)}
              >
                ${f.label}
              </button>
            `)}
        </div>
      </div>
      <div data-chart-slot="phase-profile">${it(x)}</div>

      <div class="targets-bar" style="margin-top: 14px;">
        <div class="panel-title">${d.targets_phases}</div>
        <div class="preset-row">
          <button
            type="button"
            class="mini-btn ${E?"":"active"}"
            aria-pressed=${E?"false":"true"}
            data-genetics="photoperiod"
            @click=${()=>p.onSelectGenetics("photoperiod")}
          >
            ${d.targets_genetics_photo}
          </button>
          <button
            type="button"
            class="mini-btn ${E?"active":""}"
            aria-pressed=${E?"true":"false"}
            data-genetics="autoflower"
            @click=${()=>p.onSelectGenetics("autoflower")}
          >
            ${X}
          </button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${d.col_phase}</th>
              <th>${d.col_light}</th>
              <th>${d.col_temp}</th>
              <th>${d.col_rh}</th>
              <th>${d.col_vpd}</th>
              <th>${d.col_dli}</th>
              <th>${d.col_ppfd}</th>
            </tr>
          </thead>
          <tbody>
            ${s.map(f=>{let N=w?w.filter(B=>B.phase===f.phase).map(B=>B.name):[],P=w?N.length>0:f.phase===h,U=L&&N.length>0?`${d.active_badge} \xB7 ${N.join(", ")}`:d.active_badge,W=f.names?.[t]||f.names?.en||f.phase,Y=f.photoperiod_h===0?"0/24":E?k:`${g(f.photoperiod_h,u)}/${g(24-f.photoperiod_h,u)}`,G=`${g(f.day_temp_c[0],u)}\u2013${g(f.day_temp_c[1],u)}\xB0 / ${g(f.night_temp_c[0],u)}\u2013${g(f.night_temp_c[1],u)}\xB0`,v=`${g(f.target_rh_pct[0],u)}\u2013${g(f.target_rh_pct[1],u)}%${f.akf_rh_cap_active?"*":""}`,S=f.leaf_vpd_kpa?`${g(f.leaf_vpd_kpa[0],u,2)}\u2013${g(f.leaf_vpd_kpa[1],u,2)}`:"\u2014",R=f.dli_mol_m2_d?`${g(f.dli_mol_m2_d[0],u)}\u2013${g(f.dli_mol_m2_d[1],u)}`:"\u2014",F=E?f.ppfd_auto||f.ppfd_18h:f.ppfd_12h||f.ppfd_18h,j=F?`${F[0]}\u2013${F[1]}`:"\u2014";return m`
                <tr class=${P?"row-active":""}>
                  <td>
                    <strong>${W}</strong>
                    ${P?m` <span class="badge badge-ok">${U}</span>`:b}
                  </td>
                  <td><code>${Y}</code></td>
                  <td>${G}</td>
                  <td>${v}</td>
                  <td>${S}</td>
                  <td>${R}</td>
                  <td>${j}</td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>
      ${M?m`<div class="hint" style="margin-top: 6px;">${d.targets_akf_note}</div>`:b}

      <div class="panel-title" style="margin-top: 16px;">${d.targets_substrates}</div>
      <div data-chart-slot="substrate-vwc">${it(H)}</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${d.col_sub}</th>
              <th>${d.col_vwc}</th>
              <th>${d.col_pulse}</th>
              <th>${d.col_ph}</th>
              <th>${d.col_ec}</th>
            </tr>
          </thead>
          <tbody>
            ${o.map(f=>{let N=w?w.filter(R=>Array.isArray(R.substrates)&&R.substrates.includes(f.substrate)).map(R=>R.name):[],P=w?N.length>0:f.substrate===T,U=L&&N.length>0?`${d.active_badge} \xB7 ${N.join(", ")}`:d.active_badge,W=f.names?.[t]||f.names?.en||f.substrate,Y=f.i18n?.[t]||f.i18n?.en||{},G=Y.ec_veg||"",v=Y.ec_flower||"",S=G===v?G:`${G} / ${v}`;return m`
                <tr class=${P?"row-active":""}>
                  <td>
                    <strong>${W}</strong>
                    ${P?m` <span class="badge badge-ok">${U}</span>`:b}
                  </td>
                  <td>
                    ${g(f.veg_vwc_pct[0],u)}–${g(f.veg_vwc_pct[1],u)}% /
                    ${g(f.flower_vwc_pct[0],u)}–${g(f.flower_vwc_pct[1],u)}%
                  </td>
                  <td>${f.pulse_seconds}s / ${f.soak_minutes}m</td>
                  <td><code>${Y.ph_range||""}</code></td>
                  <td><code>${S}</code></td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>

      <div class="checklist-box">
        <div class="panel-title" style="margin-bottom: 4px;">
          ${d.drying_checklist_title}
        </div>
        <div class="hint" style="margin-bottom: 6px;">${d.drying_checklist_note}</div>
        <ul class="clean-list">
          ${d.drying_checklist_items.map(f=>m`<li>${f}</li>`)}
        </ul>
      </div>
    </div>
  `}var Xr="https://github.com/manndreas/kraut-control/blob/main/docs/guide",Jr="https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md",ti="/kraut_control_static/field_guide_locale",ei=typeof import.meta<"u"&&import.meta.url?new URL(import.meta.url).search:"",ht=new Map,oe=new Map,nr="kraut_control_field_guide_state_v1",lr=["diagnostics","calculators","targets","chapters","setup"];function cr(a){return a.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"")}var ne=class extends Q{constructor(){super();this._rawConfig={};this._hass=null;this._langManual=!1;this._geneticsManual=!1;this._aiStateByTent={};this._reportStateByEntity={};this._lastLiveSig="";this._hydrated=!1;this._hydrating=!1;this._config={},this._lang="en",this._loadedLang=null,this._localeError=null,this._tab="diagnostics",this._handbookMode="chapters",this._selectedTentIdx=0,this._zoneId="lower",this._symptomId="n_def",this._genetics="photoperiod",this._phaseChartMetric="vpd",this._search="",this._ppfd=750,this._dliMode="ppfd_to_dli",this._targetDli=35,this._hours=12,this._airTemp=24.5,this._rh=52,this._leafOffset=-1.5,this._nightTemp=19,this._roomTemp=21,this._roomRh=48,this._ecVal=1.4,this._tapEc=.75,this._baseEc=.35,this._mixLiters=10,this._calcDirty=!1,this._liveTick=0,this._aiRev=0,this._reportRev=0,this._restoreSessionState()}static{this.styles=Ge}static{this.properties={_config:{state:!0},_lang:{state:!0},_loadedLang:{state:!0},_localeError:{state:!0},_tab:{state:!0},_handbookMode:{state:!0},_selectedTentIdx:{state:!0},_zoneId:{state:!0},_symptomId:{state:!0},_genetics:{state:!0},_phaseChartMetric:{state:!0},_search:{state:!0},_dliMode:{state:!0},_ppfd:{state:!0},_targetDli:{state:!0},_hours:{state:!0},_airTemp:{state:!0},_rh:{state:!0},_leafOffset:{state:!0},_nightTemp:{state:!0},_roomTemp:{state:!0},_roomRh:{state:!0},_ecVal:{state:!0},_tapEc:{state:!0},_baseEc:{state:!0},_mixLiters:{state:!0},_calcDirty:{state:!0},_liveTick:{state:!0},_aiRev:{state:!0},_reportRev:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-field-guide-card",initial_tab:"diagnostics"}}_restoreSessionState(){try{let r=(typeof window<"u"?window.sessionStorage:null)?.getItem?.(nr);if(!r)return;let i=JSON.parse(r);if(!i||typeof i!="object")return;if(typeof i.tab=="string"&&lr.includes(i.tab)&&(this._tab=i.tab),(i.handbookMode==="chapters"||i.handbookMode==="glossary")&&(this._handbookMode=i.handbookMode),typeof i.selectedTentIdx=="number"&&Number.isInteger(i.selectedTentIdx)&&i.selectedTentIdx>=0&&(this._selectedTentIdx=i.selectedTentIdx),typeof i.zoneId=="string"&&i.zoneId&&(this._zoneId=i.zoneId),typeof i.symptomId=="string"&&i.symptomId&&(this._symptomId=i.symptomId),typeof i.search=="string"&&(this._search=i.search),i.langManual&&typeof i.lang=="string"&&i.lang&&(this._lang=i.lang,this._langManual=!0),i.geneticsManual&&(i.genetics==="photoperiod"||i.genetics==="autoflower")&&(this._genetics=i.genetics,this._geneticsManual=!0),(i.dliMode==="ppfd_to_dli"||i.dliMode==="dli_to_ppfd")&&(this._dliMode=i.dliMode),(i.phaseChartMetric==="vpd"||i.phaseChartMetric==="temp"||i.phaseChartMetric==="rh"||i.phaseChartMetric==="dli")&&(this._phaseChartMetric=i.phaseChartMetric),typeof i.calcDirty=="boolean"&&(this._calcDirty=i.calcDirty),this._calcDirty){let s=o=>{let n=i[o];return typeof n=="number"&&Number.isFinite(n)?n:null};this._ppfd=s("_ppfd")??this._ppfd,this._targetDli=s("_targetDli")??this._targetDli,this._hours=s("_hours")??this._hours,this._airTemp=s("_airTemp")??this._airTemp,this._rh=s("_rh")??this._rh,this._leafOffset=s("_leafOffset")??this._leafOffset,this._nightTemp=s("_nightTemp")??this._nightTemp,this._roomTemp=s("_roomTemp")??this._roomTemp,this._roomRh=s("_roomRh")??this._roomRh,this._ecVal=s("_ecVal")??this._ecVal,this._tapEc=s("_tapEc")??this._tapEc,this._baseEc=s("_baseEc")??this._baseEc,this._mixLiters=s("_mixLiters")??this._mixLiters}if(i.aiStateByTent&&typeof i.aiStateByTent=="object"){for(let[s,o]of Object.entries(i.aiStateByTent))if(o&&typeof o=="object"){let n=o;this._aiStateByTent[s]={focus:typeof n.focus=="string"?n.focus:"",busy:!1,result:n.result??null,error:typeof n.error=="string"?n.error:null,selectedSections:Array.isArray(n.selectedSections)?n.selectedSections.filter(l=>typeof l=="string"):null,photos:[]}}}}catch{}}_persistSessionState(){try{let e=typeof window<"u"?window.sessionStorage:null;if(!e?.setItem)return;let r={};for(let[s,o]of Object.entries(this._aiStateByTent))r[s]={focus:o.focus||"",result:o.result??null,error:o.error??null,selectedSections:o.selectedSections?[...o.selectedSections]:null};let i={tab:this._tab,handbookMode:this._handbookMode,selectedTentIdx:this._selectedTentIdx,zoneId:this._zoneId,symptomId:this._symptomId,search:this._search,lang:this._lang,langManual:this._langManual,genetics:this._genetics,geneticsManual:this._geneticsManual,phaseChartMetric:this._phaseChartMetric,dliMode:this._dliMode,calcDirty:this._calcDirty,aiStateByTent:r,_ppfd:this._ppfd,_targetDli:this._targetDli,_hours:this._hours,_airTemp:this._airTemp,_rh:this._rh,_leafOffset:this._leafOffset,_nightTemp:this._nightTemp,_roomTemp:this._roomTemp,_roomRh:this._roomRh,_ecVal:this._ecVal,_tapEc:this._tapEc,_baseEc:this._baseEc,_mixLiters:this._mixLiters};e.setItem(nr,JSON.stringify(i))}catch{}}_aiState(e){let r=e?.entry_id||e?.name||"default";return this._aiStateByTent[r]||(this._aiStateByTent[r]={focus:"",busy:!1,result:null,error:null,selectedSections:null,photos:[]}),this._aiStateByTent[r]}_availableAiSections(e){return Array.isArray(e.ai_sections)&&e.ai_sections.length>0?e.ai_sections:["live_climate","statistics","hardware"]}_toggleAiSection(e,r){let i=this._aiState(e),s=this._availableAiSections(e),o=new Set(i.selectedSections!==null?i.selectedSections:s);o.has(r)?o.delete(r):o.add(r);let n=s.filter(l=>o.has(l));i.selectedSections=n.length===s.length?null:n,this._persistSessionState(),this._aiRev+=1}async _addAiPhotos(e,r){let i=this._aiState(e),s=Math.max(0,3-i.photos.length);if(s===0)return;let o=Array.from(r).slice(0,s),n=this._localeData()?.ui;for(let l of o)try{let c=await De(l);i.photos.push({id:`${Date.now()}-${Math.random().toString(36).slice(2,8)}`,name:l.name||"photo.jpg",previewUrl:c.previewUrl,base64:c.base64,mimeType:c.mimeType}),i.error=null}catch(c){let _=c instanceof Error?c.message:String(c);i.error=`${n?.ai_photo_error||"Could not attach photo:"} ${_}`}this._aiRev+=1}_removeAiPhoto(e,r){let i=this._aiState(e);i.photos=i.photos.filter(s=>s.id!==r),this._aiRev+=1}_availableLocales(){return Array.isArray(this._config.available_locales)&&this._config.available_locales.length>0?this._config.available_locales.map(e=>String(e).trim().toLowerCase()):["en","de"]}_normalizeLang(e){let r=this._availableLocales(),i=String(e||"en").trim().toLowerCase().replace("_","-").split("-")[0];return r.includes(i)?i:r[0]||"en"}_localeBaseUrl(){return String(this._config.locale_base_url||ti).replace(/\/+$/,"")}_localeCacheKey(e){return`${this._localeBaseUrl()}|${e}`}_localeData(){return ht.get(this._localeCacheKey(this._lang))||(this._loadedLang?ht.get(this._localeCacheKey(this._loadedLang)):null)||ht.get(this._localeCacheKey("en"))||null}_ensureLocale(e){let r=this._localeCacheKey(e);if(ht.has(r)){this._loadedLang=e,this._localeError=null;return}let i=oe.get(r);if(!i){let s=this._localeBaseUrl(),o=async n=>{let l=`${s}/${encodeURIComponent(n)}.json${ei}`,c=await fetch(l);if(!c.ok)throw new Error(`HTTP ${c.status} (${n}.json)`);return await c.json()};i=(async()=>{try{let n=await o(e);return ht.set(r,n),n}catch(n){if(e!=="en"){let l=await o("en");return ht.set(this._localeCacheKey("en"),l),ht.set(r,l),l}throw n}finally{oe.delete(r)}})(),oe.set(r,i)}i.then(()=>{this._localeError=null,this._lang===e&&(this._loadedLang=e),this.requestUpdate()}).catch(s=>{this._localeError=s instanceof Error?s.message:String(s),this.requestUpdate()})}_needsConfigHydration(e){let r=Array.isArray(e.tent_contexts)&&e.tent_contexts.length>0,i=Array.isArray(e.phases)&&e.phases.length>0;return!r&&!i}_applyEffectiveConfig(e){if(this._config=e,!this._langManual&&e.language&&(this._lang=this._normalizeLang(e.language)),e.initial_tab&&lr.includes(e.initial_tab)&&e.initial_tab===this._rawConfig.initial_tab&&(this._tab=e.initial_tab),typeof e.growbox=="string"&&e.growbox.trim()){let i=cr(e.growbox),o=this._tentContexts().findIndex(n=>n.entry_id===e.growbox||cr(n.name||"")===i);o>=0&&(this._selectedTentIdx=o)}let r=this._activeTent();if(!this._geneticsManual){let i=r?.genetics||e.active_genetics;i&&(this._genetics=i==="autoflower"?"autoflower":"photoperiod")}this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang)}async _hydrateFromBackend(){if(!(!this._hass||typeof this._hass.callWS!="function"||this._hydrating||this._hydrated)){this._hydrating=!0;try{let e={type:"kraut_control/field_guide_config"},r=this._rawConfig.language||this._hass.locale?.language||this._hass.language;typeof r=="string"&&r.trim()&&(e.language=r.trim()),this._rawConfig.growbox&&(e.growbox=this._rawConfig.growbox);let i=await this._hass.callWS(e);if(this._hydrated=!0,i&&typeof i=="object"){let s={...i,...this._rawConfig,phases:this._rawConfig.phases??i.phases,substrates:this._rawConfig.substrates??i.substrates,tent_contexts:this._rawConfig.tent_contexts??i.tent_contexts,setup_advisor:this._rawConfig.setup_advisor??i.setup_advisor,active_entries:this._rawConfig.active_entries??i.active_entries,live_telemetry:this._rawConfig.live_telemetry??i.live_telemetry};this._applyEffectiveConfig(s),this._lastLiveSig=this._computeLiveSignature(this._hass)}}catch{this._hydrated=!0}finally{this._hydrating=!1}}}setConfig(e){this._rawConfig=e||{},this._hydrated=!this._needsConfigHydration(this._rawConfig),this._applyEffectiveConfig(this._rawConfig),!this._hydrated&&this._hass&&this._hydrateFromBackend()}_computeLiveSignature(e){if(!e?.states)return"";let r=[];for(let i of this._tentContexts()){let s=i.entities;if(!s)continue;let o=[s.status,s.phase,s.temp,s.rh,s.vpd,s.dp_spread,s.condensation_risk,s.dli,s.ppfd,s.drying_eq,s.room_temp,s.room_rh];for(let n of s.zones||[])o.push(n.vwc,n.ec,n.ph,n.water_temp);for(let n of s.jars||[])o.push(n.rh);for(let n of o){if(!n)continue;let l=e.states[n],c=n===s.status?String(l?.attributes?.is_lights_on??""):"";r.push(`${n}=${l?.state??""}:${c}`)}}return r.join("|")}set hass(e){if(this._hass=e,!this._hydrated&&e&&!this._hydrating&&this._hydrateFromBackend(),!this._langManual&&e){let i=e.locale?.language||e.language;if(i){let s=this._normalizeLang(i);if(s!==this._lang){this._lang=s,this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang),this._lastLiveSig=this._computeLiveSignature(e);return}}}let r=this._computeLiveSignature(e);r!==this._lastLiveSig&&(this._lastLiveSig=r,this._calcDirty||this._syncLiveIntoCalculators(),this._liveTick+=1)}get hass(){return this._hass}getCardSize(){return 7}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_tentContexts(){return Array.isArray(this._config.tent_contexts)?this._config.tent_contexts:[]}_activeTent(){let e=this._tentContexts();return e.length?((this._selectedTentIdx>=e.length||this._selectedTentIdx<0)&&(this._selectedTentIdx=0),e[this._selectedTentIdx]):null}_readLive(e){return ze(e,this._hass)}_docsUrl(e){let i=this._localeData()?.docs_lang||this._lang;return`${String(this._config.docs_base_url||Xr).replace(/\/+$/,"")}/${i}/${e}`}_phases(){return Array.isArray(this._config.phases)&&this._config.phases.length>0?this._config.phases:Ee}_substrates(){return Array.isArray(this._config.substrates)&&this._config.substrates.length>0?this._config.substrates:Fe}_calcInputs(){return{dliMode:this._dliMode,ppfd:this._ppfd,targetDli:this._targetDli,hours:this._hours,airTemp:this._airTemp,rh:this._rh,leafOffset:this._leafOffset,nightTemp:this._nightTemp,roomTemp:this._roomTemp,roomRh:this._roomRh,ecVal:this._ecVal,tapEc:this._tapEc,baseEc:this._baseEc,mixLiters:this._mixLiters}}_allLiveEntries(){return this._tentContexts().map(e=>({name:e.name,phase:e.phase,live:this._readLive(e)}))}_allLiveZones(){let e=this._tentContexts(),r=e.length>=2,i=[];for(let s of e){let o=this._readLive(s);for(let n of o?.zones||[])i.push({...n,label:r&&s.name?`${s.name} \xB7 ${n.name}`:n.name})}return i}_hasReadableLiveValues(e){let r=e?this._readLive(e):null,i=this._config.live_telemetry||{};return[r?.temp??i.air_temp_c,r?.rh??i.rh_pct,r?.ppfd??i.ppfd,r?.roomTemp??i.room_temp_c,r?.roomRh??i.room_rh_pct].some(o=>typeof o=="number"&&Number.isFinite(o))}_hasSetupAdvisor(){return Array.isArray(this._config.setup_advisor)&&this._config.setup_advisor.length>0}_tabKeys(){return this._hasSetupAdvisor()?["diagnostics","calculators","targets","setup","chapters"]:["diagnostics","calculators","targets","chapters"]}_reportState(e){return this._reportStateByEntity[e]||(this._reportStateByEntity[e]={scope:"current",busy:!1,statusText:"",statusKind:""}),this._reportStateByEntity[e]}_syncLiveIntoCalculators(){let e=this._activeTent(),r=e?this._readLive(e):null,i=this._config.live_telemetry||{},s=(l,c,_,p)=>{let d=Math.round(l/p)*p;return Math.min(_,Math.max(c,Number(d.toFixed(2))))},o=!1,n=(l,c,_,p,d,u)=>{if(typeof c!="number"||!Number.isFinite(c))return;let h=s(c,_,p,d);l!==h&&(u(h),o=!0)};return n(this._airTemp,r?.temp??i.air_temp_c,14,34,.5,l=>{this._airTemp=l}),n(this._rh,r?.rh??i.rh_pct,30,85,1,l=>{this._rh=l}),n(this._leafOffset,r?.leafOffset??i.leaf_offset_c,-3,1,.5,l=>{this._leafOffset=l}),n(this._ppfd,r?.ppfd??i.ppfd,100,1400,10,l=>{this._ppfd=l}),n(this._hours,r?.hoursOn??i.hours_on,6,24,1,l=>{this._hours=l}),n(this._roomTemp,r?.roomTemp??i.room_temp_c,12,30,.5,l=>{this._roomTemp=l}),n(this._roomRh,r?.roomRh??i.room_rh_pct,25,85,1,l=>{this._roomRh=l}),o}_resetCalculatorsToLive(){this._calcDirty=!1,this._syncLiveIntoCalculators(),this._persistSessionState()}_setCalcSliderValue(e,r){switch(e){case"ppfd":this._ppfd=r;break;case"targetDli":this._targetDli=r;break;case"hours":this._hours=r;break;case"airTemp":this._airTemp=r;break;case"rh":this._rh=r;break;case"leafOffset":this._leafOffset=r;break;case"nightTemp":this._nightTemp=r;break;case"roomTemp":this._roomTemp=r;break;case"roomRh":this._roomRh=r;break;case"ecVal":this._ecVal=r;break;case"tapEc":this._tapEc=r;break;case"baseEc":this._baseEc=r;break;case"mixLiters":this._mixLiters=r;break}this._calcDirty=!0,this._persistSessionState()}async _downloadSetupReport(e,r,i){if(!e||!this._hass)return;let s=this._reportState(e);if(s.busy)return;let o=this._localeData()?.ui;s.busy=!0,s.statusText=o?.setup_report_busy||"Preparing report\u2026",s.statusKind="",this._reportRev+=1;try{let n=await ee(this._hass,{entityId:e,growboxName:r||"Growbox",runSelection:s.scope||"current",format:i});s.statusText=(o?.setup_report_done||"Downloaded {filename}").replace("{filename}",n.filename),s.statusKind="is-ok"}catch(n){let l=n instanceof Error?n.message:String(n);s.statusText=`${o?.setup_report_error||"Download failed:"} ${l}`,s.statusKind="is-error"}finally{s.busy=!1,this._reportRev+=1}}async _runAiCheck(){let e=this._activeTent();if(!e||!e.entities?.status||!this._hass)return;let r=this._aiState(e);if(!r.busy){r.busy=!0,r.error=null,this._aiRev+=1;try{let i=[];for(let n of r.photos){let l=await this._hass.callWS({type:"kraut_control/ai_upload_photo",data:n.base64});l?.media_content_id&&i.push({media_content_id:l.media_content_id,media_content_type:l.media_content_type||n.mimeType})}let s={};if(r.focus.trim()&&(s.focus=r.focus.trim()),r.selectedSections!==null){let n=this._availableAiSections(e),l=new Set(r.selectedSections),c=n.filter(_=>l.has(_));s.include_sections=c,s.include_statistics=c.includes("statistics"),n.includes("camera")&&(s.include_camera=c.includes("camera"))}i.length>0&&(s.attachments=i);let o=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"analyze_growbox",target:{entity_id:e.entities.status},service_data:s,return_response:!0});r.result=o?.response||o||null,r.photos=[]}catch(i){r.error=i instanceof Error?i.message:String(i)}finally{r.busy=!1,this._persistSessionState(),this._aiRev+=1}}}_onTabKeydown(e){let i=e.currentTarget?.getAttribute("data-tab");if(!i)return;let s=this._tabKeys(),o=s.indexOf(i);if(o<0)return;let n=-1;if(e.key==="ArrowRight"?n=(o+1)%s.length:e.key==="ArrowLeft"?n=(o-1+s.length)%s.length:e.key==="Home"?n=0:e.key==="End"&&(n=s.length-1),n<0)return;e.preventDefault();let l=s[n];this._tab=l,this._persistSessionState(),this.updateComplete.then(()=>{let c=this.shadowRoot?.getElementById(`tab-${l}`);c instanceof HTMLElement&&c.focus()})}_onTentSelectChange(e){let r=e.target;if(!r)return;let i=Number(r.value);if(!Number.isInteger(i)||i<0)return;this._selectedTentIdx=i,this._calcDirty=!1;let s=this._activeTent();!this._geneticsManual&&s?.genetics&&(this._genetics=s.genetics==="autoflower"?"autoflower":"photoperiod"),this._syncLiveIntoCalculators(),this._persistSessionState()}render(){this._liveTick,this._aiRev,this._reportRev;let e=this._localeData();if(!e){this._ensureLocale(this._lang);let p=this._localeError?`Failed to load Field Guide translations (${this._localeError}).`:"Loading Kraut Field Guide\u2026";return m`<ha-card><div class="hint">${p}</div></ha-card>`}let r=this._lang,i=e.ui,s=this._tabKeys(),o=s.includes(this._tab)?this._tab:"diagnostics",n=this._activeTent(),l=this._readLive(n),c=b;if(o==="diagnostics"){let p=ir({loc:e,zoneId:this._zoneId,symptomId:this._symptomId,docsUrl:d=>this._docsUrl(d),activeCtx:n,live:l,aiState:n?this._aiState(n):null,callbacks:{onSelectZone:(d,u)=>{this._zoneId=d,this._symptomId=u,this._persistSessionState()},onSelectSymptom:d=>{this._symptomId=d,this._persistSessionState()},onAiFocusInput:d=>{let u=this._activeTent();u&&(this._aiState(u).focus=d,this._persistSessionState(),this._aiRev+=1)},onSelectAiPrompt:d=>{let u=this._activeTent();u&&(this._aiState(u).focus=d,this._persistSessionState(),this._aiRev+=1,this.updateComplete.then(()=>{let h=this.shadowRoot?.getElementById("in-ai-focus");h&&typeof h.focus=="function"&&h.focus()}))},onToggleAiSection:d=>{let u=this._activeTent();u&&this._toggleAiSection(u,d)},onAddAiPhotos:d=>{let u=this._activeTent();u&&this._addAiPhotos(u,d)},onRemoveAiPhoto:d=>{let u=this._activeTent();u&&this._removeAiPhoto(u,d)},onRunAiCheck:()=>{this._runAiCheck()}}});this._zoneId=p.zoneId,this._symptomId=p.symptomId,c=p.template}else o==="calculators"?(this._calcDirty||this._syncLiveIntoCalculators(),c=Qe({loc:e,inputs:this._calcInputs(),activeCtx:n,hasLive:this._hasReadableLiveValues(n),calcDirty:this._calcDirty,live:l,callbacks:{onSliderInput:(p,d)=>this._setCalcSliderValue(p,d),onSelectDliMode:p=>{this._dliMode=p,this._persistSessionState()},onSelectHoursPreset:p=>{this._hours=p,this._calcDirty=!0,this._persistSessionState()},onResetLive:()=>this._resetCalculatorsToLive()}})):o==="targets"?c=or({loc:e,lang:r,config:this._config,genetics:this._genetics,phaseMetric:this._phaseChartMetric,phases:this._phases(),substrates:this._substrates(),activeCtx:n,live:l,liveEntries:this._allLiveEntries(),allLiveZones:this._allLiveZones(),callbacks:{onSelectPhaseMetric:p=>{this._phaseChartMetric=p,this._persistSessionState()},onSelectGenetics:p=>{this._genetics=p,this._geneticsManual=!0,this._persistSessionState()}}}):o==="setup"?c=sr({loc:e,lang:r,reports:this._config.setup_advisor||[],recipesUrl:this._config.hardware_recipes_url||Jr,docsUrl:p=>this._docsUrl(p),reportStateByEntity:this._reportStateByEntity,callbacks:{onScrollToRecommendation:p=>{this.shadowRoot?.getElementById(p)?.scrollIntoView?.({behavior:"smooth",block:"center"})},onChangeReportScope:(p,d)=>{this._reportState(p).scope=d,this._reportRev+=1},onDownloadReport:(p,d,u)=>{this._downloadSetupReport(p,d,u)}}}):c=Xe({loc:e,handbookMode:this._handbookMode,search:this._search,docsUrl:p=>this._docsUrl(p),callbacks:{onSelectHandbookMode:p=>{this._handbookMode=p,this._persistSessionState()},onSearchInput:p=>{this._search=p,this._persistSessionState()}}});let _=this._tentContexts();return m`
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${i.title}</div>
            <div class="subtitle">${i.subtitle}</div>
          </div>
          <div class="header-controls">
            ${_.length>=2?m`
                  <select
                    id="sel-tent"
                    class="tent-select"
                    aria-label=${i.tent_selector_label}
                    .value=${String(this._selectedTentIdx)}
                    @change=${this._onTentSelectChange}
                  >
                    ${_.map((p,d)=>m`
                        <option
                          value=${d}
                          ?selected=${d===this._selectedTentIdx}
                        >
                          ${p.name}
                        </option>
                      `)}
                  </select>
                `:b}
            <div
              class="lang-switch"
              role="group"
              aria-label=${i.lang_selector_label||"Language"}
            >
              ${this._availableLocales().map(p=>m`
                  <button
                    type="button"
                    class="lang-btn ${r===p?"active":""}"
                    aria-pressed=${r===p?"true":"false"}
                    data-lang=${p}
                    @click=${()=>{this._lang=p,this._langManual=!0,this._ensureLocale(p),this._persistSessionState()}}
                  >
                    ${p.toUpperCase()}
                  </button>
                `)}
            </div>
          </div>
        </div>
        <div class="tab-bar" role="tablist">
          ${s.map(p=>{let d=o===p;return m`
              <button
                type="button"
                class="tab-btn ${d?"active":""}"
                id=${`tab-${p}`}
                role="tab"
                aria-selected=${d?"true":"false"}
                aria-controls=${`panel-${p}`}
                tabindex=${d?"0":"-1"}
                data-tab=${p}
                @click=${()=>{this._tab=p,this._persistSessionState()}}
                @keydown=${this._onTabKeydown}
              >
                ${i.tabs[p]}
              </button>
            `})}
        </div>
        <div
          id=${`panel-${o}`}
          role="tabpanel"
          aria-labelledby=${`tab-${o}`}
        >
          ${c}
        </div>
        <div class="card-footer">
          <span>${i.footer_prefix}</span>
          <a
            class="footer-link"
            href="https://github.com/sponsors/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${i.footer_sponsors}</a
          >
          <span>·</span>
          <a
            class="footer-link"
            href="https://ko-fi.com/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${i.footer_kofi}</a
          >
        </div>
      </ha-card>
    `}};J("kraut-control-field-guide-card",ne);ut({type:"kraut-control-field-guide-card",name:"KrautControl Field Guide",description:"Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",preview:!0});var le=class extends Q{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=ot`
    :host {
      display: block;
    }
    ha-card {
      padding: 14px 16px;
      color: var(--primary-text-color);
      background: var(--ha-card-background, var(--card-background-color, #fff));
    }
    .pt-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      margin-bottom: 10px;
      padding-bottom: 8px;
      border-bottom: 1px solid var(--divider-color, rgba(127, 127, 127, 0.22));
    }
    .pt-heading {
      font-size: 0.98rem;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .pt-tent-badge {
      display: inline-block;
      padding: 2px 9px;
      border-radius: 999px;
      font-size: 0.74rem;
      font-weight: 600;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.14));
      color: var(--secondary-text-color);
      border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    }
    .pt-summary {
      font-size: 0.9rem;
      line-height: 1.45;
      margin-bottom: 8px;
    }
    .pt-targets {
      display: inline-block;
      padding: 2px 7px;
      border-radius: 6px;
      font-family: var(--code-font-family, monospace);
      font-size: 0.82rem;
      background: var(--secondary-background-color, rgba(127, 127, 127, 0.12));
    }
    .pt-deviations {
      margin: 8px 0 10px;
      padding: 8px 10px;
      border-radius: 8px;
      border: 1px solid
        color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
      background: color-mix(
        in srgb,
        var(--warning-color, #ff9800) 8%,
        transparent
      );
      font-size: 0.82rem;
      line-height: 1.45;
    }
    .pt-list {
      margin: 6px 0 10px;
      padding-left: 18px;
      font-size: 0.88rem;
      line-height: 1.48;
    }
    .pt-list li {
      margin-bottom: 4px;
    }
    .pt-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      padding-top: 8px;
      border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.2));
      font-size: 0.82rem;
    }
    .pt-link {
      color: var(--primary-color, #03a9f4);
      font-weight: 600;
      text-decoration: none;
    }
    .pt-link:hover {
      text-decoration: underline;
    }
    .pt-hint {
      font-size: 0.84rem;
      color: var(--secondary-text-color);
    }
    .pt-error {
      font-size: 0.84rem;
      color: var(--error-color, #d9534f);
    }
  `}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-phase-tip-card",show_header:!0}}setConfig(e){this._config=e||{},this._lastFetchKey="",this._hass&&this._maybeRefresh()}set hass(e){this._hass=e,e&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let e=this._resolvedLang(),r=this._config.growbox||"",i=this._config.entity||"",s=this._hass?.states,o=this._data?.phase_entity_id||i,n=this._data?.status_entity_id||"",l=o&&s?s[o]?.state??"":"",c=n&&s?String(s[n]?.attributes?.phase??""):"";return`${e}|${r}|${i}|${l}|${c}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let e=this._computeWatchKey();if(e===this._lastFetchKey&&this._data!==null)return;this._lastFetchKey=e;let r=++this._fetchSeq;this._loading=!0,this._error=null;try{let i={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(i.growbox=this._config.growbox),this._config.entity&&(i.entity_id=this._config.entity);let s=await this._hass.callWS(i);if(r!==this._fetchSeq)return;this._data=s,this._lastFetchKey=this._computeWatchKey()}catch(i){if(r!==this._fetchSeq)return;this._error=i instanceof Error?i.message:String(i)}finally{r===this._fetchSeq&&(this._loading=!1)}}render(){if(this._error)return m`
        <ha-card>
          <div class="pt-error">${this._error}</div>
        </ha-card>
      `;if(!this._data)return m`
        <ha-card>
          <div class="pt-hint">
            ${this._loading?"Loading KrautControl phase tip\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return m`
        <ha-card>
          <div class="pt-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let e=this._data,r=this._config.show_header!==!1,i=Array.isArray(e.deviations)?e.deviations:[],s=Array.isArray(e.tips)?e.tips:[],o=Array.isArray(e.substrate_tips)?e.substrate_tips:[];return m`
      <ha-card>
        ${r?m`
              <div class="pt-header">
                <div class="pt-heading">📖 ${e.heading}</div>
                ${e.growbox?m`<span class="pt-tent-badge">${e.growbox}</span>`:b}
              </div>
            `:b}

        <div class="pt-summary">
          <strong>${e.phase_title}</strong>
          ${e.targets_summary?m` · ${e.targets_label}:
                <span class="pt-targets">${e.targets_summary}</span>`:b}
        </div>

        ${i.length>0?m`
              <div class="pt-deviations">
                <em>${e.deviates_label}:</em>
                ${i.map((n,l)=>m`
                    ${l>0?" \xB7 ":" "}
                    ${n.label} <code>${n.configured}</code>
                    (${e.rec_short} <code>${n.recommended}</code>,
                    ${n.source})
                  `)}
              </div>
            `:b}

        <ul class="pt-list">
          ${s.map(n=>m`<li>${n}</li>`)}
          ${o.map(n=>m`
              <li>
                <strong>
                  ${n.label} (${n.name}, VWC <code>${n.vwc_band}%</code>):
                </strong>
                ${n.tip}
              </li>
            `)}
        </ul>

        ${e.chapter_url&&e.chapter_label?m`
              <div class="pt-footer">
                <a
                  class="pt-link"
                  href=${e.chapter_url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  ${e.chapter_label} ↗
                </a>
              </div>
            `:b}
      </ha-card>
    `}};J("kraut-control-phase-tip-card",le);ut({type:"kraut-control-phase-tip-card",name:"KrautControl Phase Tip",description:"Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",preview:!0});
