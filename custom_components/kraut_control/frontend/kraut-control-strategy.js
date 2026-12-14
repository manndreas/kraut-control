// KrautControl Frontend Bundle (TypeScript + Lit + esbuild). Edit frontend/src/ and run `npm run build`.
function X(i,t){typeof customElements<"u"&&!customElements.get(i)&&customElements.define(i,t)}function ht(i){typeof window>"u"||(window.customCards=window.customCards||[],window.customCards.some(t=>t.type===i.type)||window.customCards.push(i))}function It(i,t){let e=i?.language||t?.locale?.language||t?.language;return typeof e=="string"&&e.trim()?e.trim():void 0}var Nt=class extends HTMLElement{static async generate(t,e){let r={type:"kraut_control/dashboard_config"},a=It(t,e);a&&(r.language=a);let s=await e.callWS(r);return t?.title?{...s,title:t.title}:s}},Ht=class extends HTMLElement{static async generate(t,e){let r={type:"kraut_control/dashboard_config",view:t?.view||"growbox"};t?.growbox&&(r.growbox=t.growbox);let a=It(t,e);return a&&(r.language=a),{...await e.callWS(r),...t?.title?{title:t.title}:{},...t?.icon?{icon:t.icon}:{},...t?.path?{path:t.path}:{}}}},Dt=class extends HTMLElement{static async generate(t,e){let r={type:"kraut_control/dashboard_config",section:t?.section||"cockpit"};t?.growbox&&(r.growbox=t.growbox),t?.room&&(r.room=t.room);let a=It(t,e);a&&(r.language=a);let s=await e.callWS(r);return typeof t?.column_span=="number"&&Number.isInteger(t.column_span)&&t.column_span>0?{...s,column_span:t.column_span}:s}};X("ll-strategy-dashboard-kraut-control",Nt);X("ll-strategy-view-kraut-control",Ht);X("ll-strategy-section-kraut-control",Dt);var Ct=globalThis,Tt=Ct.ShadowRoot&&(Ct.ShadyCSS===void 0||Ct.ShadyCSS.nativeShadow)&&"adoptedStyleSheets"in Document.prototype&&"replace"in CSSStyleSheet.prototype,Bt=Symbol(),ne=new WeakMap,bt=class{constructor(t,e,r){if(this._$cssResult$=!0,r!==Bt)throw Error("CSSResult is not constructable. Use `unsafeCSS` or `css` instead.");this.cssText=t,this.t=e}get styleSheet(){let t=this.o,e=this.t;if(Tt&&t===void 0){let r=e!==void 0&&e.length===1;r&&(t=ne.get(e)),t===void 0&&((this.o=t=new CSSStyleSheet).replaceSync(this.cssText),r&&ne.set(e,t))}return t}toString(){return this.cssText}},le=i=>new bt(typeof i=="string"?i:i+"",void 0,Bt),st=(i,...t)=>{let e=i.length===1?i[0]:t.reduce((r,a,s)=>r+(n=>{if(n._$cssResult$===!0)return n.cssText;if(typeof n=="number")return n;throw Error("Value passed to 'css' function must be a 'css' function result: "+n+". Use 'unsafeCSS' to pass non-literal values, but take care to ensure page security.")})(a)+i[s+1],i[0]);return new bt(e,i,Bt)},ce=(i,t)=>{if(Tt)i.adoptedStyleSheets=t.map(e=>e instanceof CSSStyleSheet?e:e.styleSheet);else for(let e of t){let r=document.createElement("style"),a=Ct.litNonce;a!==void 0&&r.setAttribute("nonce",a),r.textContent=e.cssText,i.appendChild(r)}},Ot=Tt?i=>i:i=>i instanceof CSSStyleSheet?(t=>{let e="";for(let r of t.cssRules)e+=r.cssText;return le(e)})(i):i;var{is:ir,defineProperty:sr,getOwnPropertyDescriptor:or,getOwnPropertyNames:nr,getOwnPropertySymbols:lr,getPrototypeOf:cr}=Object,At=globalThis,de=At.trustedTypes,dr=de?de.emptyScript:"",pr=At.reactiveElementPolyfillSupport,vt=(i,t)=>i,Ut={toAttribute(i,t){switch(t){case Boolean:i=i?dr:null;break;case Object:case Array:i=i==null?i:JSON.stringify(i)}return i},fromAttribute(i,t){let e=i;switch(t){case Boolean:e=i!==null;break;case Number:e=i===null?null:Number(i);break;case Object:case Array:try{e=JSON.parse(i)}catch{e=null}}return e}},he=(i,t)=>!ir(i,t),pe={attribute:!0,type:String,converter:Ut,reflect:!1,useDefault:!1,hasChanged:he};Symbol.metadata??=Symbol("metadata"),At.litPropertyMetadata??=new WeakMap;var et=class extends HTMLElement{static addInitializer(t){this._$Ei(),(this.l??=[]).push(t)}static get observedAttributes(){return this.finalize(),this._$Eh&&[...this._$Eh.keys()]}static createProperty(t,e=pe){if(e.state&&(e.attribute=!1),this._$Ei(),this.prototype.hasOwnProperty(t)&&((e=Object.create(e)).wrapped=!0),this.elementProperties.set(t,e),!e.noAccessor){let r=Symbol(),a=this.getPropertyDescriptor(t,r,e);a!==void 0&&sr(this.prototype,t,a)}}static getPropertyDescriptor(t,e,r){let{get:a,set:s}=or(this.prototype,t)??{get(){return this[e]},set(n){this[e]=n}};return{get:a,set(n){let o=a?.call(this);s?.call(this,n),this.requestUpdate(t,o,r)},configurable:!0,enumerable:!0}}static getPropertyOptions(t){return this.elementProperties.get(t)??pe}static _$Ei(){if(this.hasOwnProperty(vt("elementProperties")))return;let t=cr(this);t.finalize(),t.l!==void 0&&(this.l=[...t.l]),this.elementProperties=new Map(t.elementProperties)}static finalize(){if(this.hasOwnProperty(vt("finalized")))return;if(this.finalized=!0,this._$Ei(),this.hasOwnProperty(vt("properties"))){let e=this.properties,r=[...nr(e),...lr(e)];for(let a of r)this.createProperty(a,e[a])}let t=this[Symbol.metadata];if(t!==null){let e=litPropertyMetadata.get(t);if(e!==void 0)for(let[r,a]of e)this.elementProperties.set(r,a)}this._$Eh=new Map;for(let[e,r]of this.elementProperties){let a=this._$Eu(e,r);a!==void 0&&this._$Eh.set(a,e)}this.elementStyles=this.finalizeStyles(this.styles)}static finalizeStyles(t){let e=[];if(Array.isArray(t)){let r=new Set(t.flat(1/0).reverse());for(let a of r)e.unshift(Ot(a))}else t!==void 0&&e.push(Ot(t));return e}static _$Eu(t,e){let r=e.attribute;return r===!1?void 0:typeof r=="string"?r:typeof t=="string"?t.toLowerCase():void 0}constructor(){super(),this._$Ep=void 0,this.isUpdatePending=!1,this.hasUpdated=!1,this._$Em=null,this._$Ev()}_$Ev(){this._$ES=new Promise(t=>this.enableUpdating=t),this._$AL=new Map,this._$E_(),this.requestUpdate(),this.constructor.l?.forEach(t=>t(this))}addController(t){(this._$EO??=new Set).add(t),this.renderRoot!==void 0&&this.isConnected&&t.hostConnected?.()}removeController(t){this._$EO?.delete(t)}_$E_(){let t=new Map,e=this.constructor.elementProperties;for(let r of e.keys())this.hasOwnProperty(r)&&(t.set(r,this[r]),delete this[r]);t.size>0&&(this._$Ep=t)}createRenderRoot(){let t=this.shadowRoot??this.attachShadow(this.constructor.shadowRootOptions);return ce(t,this.constructor.elementStyles),t}connectedCallback(){this.renderRoot??=this.createRenderRoot(),this.enableUpdating(!0),this._$EO?.forEach(t=>t.hostConnected?.())}enableUpdating(t){}disconnectedCallback(){this._$EO?.forEach(t=>t.hostDisconnected?.())}attributeChangedCallback(t,e,r){this._$AK(t,r)}_$ET(t,e){let r=this.constructor.elementProperties.get(t),a=this.constructor._$Eu(t,r);if(a!==void 0&&r.reflect===!0){let s=(r.converter?.toAttribute!==void 0?r.converter:Ut).toAttribute(e,r.type);this._$Em=t,s==null?this.removeAttribute(a):this.setAttribute(a,s),this._$Em=null}}_$AK(t,e){let r=this.constructor,a=r._$Eh.get(t);if(a!==void 0&&this._$Em!==a){let s=r.getPropertyOptions(a),n=typeof s.converter=="function"?{fromAttribute:s.converter}:s.converter?.fromAttribute!==void 0?s.converter:Ut;this._$Em=a;let o=n.fromAttribute(e,s.type);this[a]=o??this._$Ej?.get(a)??o,this._$Em=null}}requestUpdate(t,e,r,a=!1,s){if(t!==void 0){let n=this.constructor;if(a===!1&&(s=this[t]),r??=n.getPropertyOptions(t),!((r.hasChanged??he)(s,e)||r.useDefault&&r.reflect&&s===this._$Ej?.get(t)&&!this.hasAttribute(n._$Eu(t,r))))return;this.C(t,e,r)}this.isUpdatePending===!1&&(this._$ES=this._$EP())}C(t,e,{useDefault:r,reflect:a,wrapped:s},n){r&&!(this._$Ej??=new Map).has(t)&&(this._$Ej.set(t,n??e??this[t]),s!==!0||n!==void 0)||(this._$AL.has(t)||(this.hasUpdated||r||(e=void 0),this._$AL.set(t,e)),a===!0&&this._$Em!==t&&(this._$Eq??=new Set).add(t))}async _$EP(){this.isUpdatePending=!0;try{await this._$ES}catch(e){Promise.reject(e)}let t=this.scheduleUpdate();return t!=null&&await t,!this.isUpdatePending}scheduleUpdate(){return this.performUpdate()}performUpdate(){if(!this.isUpdatePending)return;if(!this.hasUpdated){if(this.renderRoot??=this.createRenderRoot(),this._$Ep){for(let[a,s]of this._$Ep)this[a]=s;this._$Ep=void 0}let r=this.constructor.elementProperties;if(r.size>0)for(let[a,s]of r){let{wrapped:n}=s,o=this[a];n!==!0||this._$AL.has(a)||o===void 0||this.C(a,void 0,s,o)}}let t=!1,e=this._$AL;try{t=this.shouldUpdate(e),t?(this.willUpdate(e),this._$EO?.forEach(r=>r.hostUpdate?.()),this.update(e)):this._$EM()}catch(r){throw t=!1,this._$EM(),r}t&&this._$AE(e)}willUpdate(t){}_$AE(t){this._$EO?.forEach(e=>e.hostUpdated?.()),this.hasUpdated||(this.hasUpdated=!0,this.firstUpdated(t)),this.updated(t)}_$EM(){this._$AL=new Map,this.isUpdatePending=!1}get updateComplete(){return this.getUpdateComplete()}getUpdateComplete(){return this._$ES}shouldUpdate(t){return!0}update(t){this._$Eq&&=this._$Eq.forEach(e=>this._$ET(e,this[e])),this._$EM()}updated(t){}firstUpdated(t){}};et.elementStyles=[],et.shadowRootOptions={mode:"open"},et[vt("elementProperties")]=new Map,et[vt("finalized")]=new Map,pr?.({ReactiveElement:et}),(At.reactiveElementVersions??=[]).push("2.1.2");var Zt=globalThis,ue=i=>i,Lt=Zt.trustedTypes,ge=Lt?Lt.createPolicy("lit-html",{createHTML:i=>i}):void 0,xe="$lit$",it=`lit$${Math.random().toFixed(9).slice(2)}$`,ye="?"+it,hr=`<${ye}>`,lt=document,yt=()=>lt.createComment(""),$t=i=>i===null||typeof i!="object"&&typeof i!="function",Yt=Array.isArray,ur=i=>Yt(i)||typeof i?.[Symbol.iterator]=="function",zt=`[ 	
\f\r]`,xt=/<(?:(!--|\/[^a-zA-Z])|(\/?[a-zA-Z][^>\s]*)|(\/?$))/g,me=/-->/g,_e=/>/g,ot=RegExp(`>|${zt}(?:([^\\s"'>=/]+)(${zt}*=${zt}*(?:[^ 	
\f\r"'\`<>=]|("|')|))|$)`,"g"),fe=/'/g,be=/"/g,$e=/^(?:script|style|textarea|title)$/i,qt=i=>(t,...e)=>({_$litType$:i,strings:t,values:e}),g=qt(1),Wr=qt(2),Zr=qt(3),rt=Symbol.for("lit-noChange"),b=Symbol.for("lit-nothing"),ve=new WeakMap,nt=lt.createTreeWalker(lt,129);function we(i,t){if(!Yt(i)||!i.hasOwnProperty("raw"))throw Error("invalid template strings array");return ge!==void 0?ge.createHTML(t):t}var gr=(i,t)=>{let e=i.length-1,r=[],a,s=t===2?"<svg>":t===3?"<math>":"",n=xt;for(let o=0;o<e;o++){let l=i[o],c,m,d=-1,p=0;for(;p<l.length&&(n.lastIndex=p,m=n.exec(l),m!==null);)p=n.lastIndex,n===xt?m[1]==="!--"?n=me:m[1]!==void 0?n=_e:m[2]!==void 0?($e.test(m[2])&&(a=RegExp("</"+m[2],"g")),n=ot):m[3]!==void 0&&(n=ot):n===ot?m[0]===">"?(n=a??xt,d=-1):m[1]===void 0?d=-2:(d=n.lastIndex-m[2].length,c=m[1],n=m[3]===void 0?ot:m[3]==='"'?be:fe):n===be||n===fe?n=ot:n===me||n===_e?n=xt:(n=ot,a=void 0);let f=n===ot&&i[o+1].startsWith("/>")?" ":"";s+=n===xt?l+hr:d>=0?(r.push(c),l.slice(0,d)+xe+l.slice(d)+it+f):l+it+(d===-2?o:f)}return[we(i,s+(i[e]||"<?>")+(t===2?"</svg>":t===3?"</math>":"")),r]},wt=class i{constructor({strings:t,_$litType$:e},r){let a;this.parts=[];let s=0,n=0,o=t.length-1,l=this.parts,[c,m]=gr(t,e);if(this.el=i.createElement(c,r),nt.currentNode=this.el.content,e===2||e===3){let d=this.el.content.firstChild;d.replaceWith(...d.childNodes)}for(;(a=nt.nextNode())!==null&&l.length<o;){if(a.nodeType===1){if(a.hasAttributes())for(let d of a.getAttributeNames())if(d.endsWith(xe)){let p=m[n++],f=a.getAttribute(d).split(it),u=/([.?@])?(.*)/.exec(p);l.push({type:1,index:s,name:u[2],strings:f,ctor:u[1]==="."?jt:u[1]==="?"?Vt:u[1]==="@"?Kt:gt}),a.removeAttribute(d)}else d.startsWith(it)&&(l.push({type:6,index:s}),a.removeAttribute(d));if($e.test(a.tagName)){let d=a.textContent.split(it),p=d.length-1;if(p>0){a.textContent=Lt?Lt.emptyScript:"";for(let f=0;f<p;f++)a.append(d[f],yt()),nt.nextNode(),l.push({type:2,index:++s});a.append(d[p],yt())}}}else if(a.nodeType===8)if(a.data===ye)l.push({type:2,index:s});else{let d=-1;for(;(d=a.data.indexOf(it,d+1))!==-1;)l.push({type:7,index:s}),d+=it.length-1}s++}}static createElement(t,e){let r=lt.createElement("template");return r.innerHTML=t,r}};function ut(i,t,e=i,r){if(t===rt)return t;let a=r!==void 0?e._$Co?.[r]:e._$Cl,s=$t(t)?void 0:t._$litDirective$;return a?.constructor!==s&&(a?._$AO?.(!1),s===void 0?a=void 0:(a=new s(i),a._$AT(i,e,r)),r!==void 0?(e._$Co??=[])[r]=a:e._$Cl=a),a!==void 0&&(t=ut(i,a._$AS(i,t.values),a,r)),t}var Gt=class{constructor(t,e){this._$AV=[],this._$AN=void 0,this._$AD=t,this._$AM=e}get parentNode(){return this._$AM.parentNode}get _$AU(){return this._$AM._$AU}u(t){let{el:{content:e},parts:r}=this._$AD,a=(t?.creationScope??lt).importNode(e,!0);nt.currentNode=a;let s=nt.nextNode(),n=0,o=0,l=r[0];for(;l!==void 0;){if(n===l.index){let c;l.type===2?c=new kt(s,s.nextSibling,this,t):l.type===1?c=new l.ctor(s,l.name,l.strings,this,t):l.type===6&&(c=new Wt(s,this,t)),this._$AV.push(c),l=r[++o]}n!==l?.index&&(s=nt.nextNode(),n++)}return nt.currentNode=lt,a}p(t){let e=0;for(let r of this._$AV)r!==void 0&&(r.strings!==void 0?(r._$AI(t,r,e),e+=r.strings.length-2):r._$AI(t[e])),e++}},kt=class i{get _$AU(){return this._$AM?._$AU??this._$Cv}constructor(t,e,r,a){this.type=2,this._$AH=b,this._$AN=void 0,this._$AA=t,this._$AB=e,this._$AM=r,this.options=a,this._$Cv=a?.isConnected??!0}get parentNode(){let t=this._$AA.parentNode,e=this._$AM;return e!==void 0&&t?.nodeType===11&&(t=e.parentNode),t}get startNode(){return this._$AA}get endNode(){return this._$AB}_$AI(t,e=this){t=ut(this,t,e),$t(t)?t===b||t==null||t===""?(this._$AH!==b&&this._$AR(),this._$AH=b):t!==this._$AH&&t!==rt&&this._(t):t._$litType$!==void 0?this.$(t):t.nodeType!==void 0?this.T(t):ur(t)?this.k(t):this._(t)}O(t){return this._$AA.parentNode.insertBefore(t,this._$AB)}T(t){this._$AH!==t&&(this._$AR(),this._$AH=this.O(t))}_(t){this._$AH!==b&&$t(this._$AH)?this._$AA.nextSibling.data=t:this.T(lt.createTextNode(t)),this._$AH=t}$(t){let{values:e,_$litType$:r}=t,a=typeof r=="number"?this._$AC(t):(r.el===void 0&&(r.el=wt.createElement(we(r.h,r.h[0]),this.options)),r);if(this._$AH?._$AD===a)this._$AH.p(e);else{let s=new Gt(a,this),n=s.u(this.options);s.p(e),this.T(n),this._$AH=s}}_$AC(t){let e=ve.get(t.strings);return e===void 0&&ve.set(t.strings,e=new wt(t)),e}k(t){Yt(this._$AH)||(this._$AH=[],this._$AR());let e=this._$AH,r,a=0;for(let s of t)a===e.length?e.push(r=new i(this.O(yt()),this.O(yt()),this,this.options)):r=e[a],r._$AI(s),a++;a<e.length&&(this._$AR(r&&r._$AB.nextSibling,a),e.length=a)}_$AR(t=this._$AA.nextSibling,e){for(this._$AP?.(!1,!0,e);t!==this._$AB;){let r=ue(t).nextSibling;ue(t).remove(),t=r}}setConnected(t){this._$AM===void 0&&(this._$Cv=t,this._$AP?.(t))}},gt=class{get tagName(){return this.element.tagName}get _$AU(){return this._$AM._$AU}constructor(t,e,r,a,s){this.type=1,this._$AH=b,this._$AN=void 0,this.element=t,this.name=e,this._$AM=a,this.options=s,r.length>2||r[0]!==""||r[1]!==""?(this._$AH=Array(r.length-1).fill(new String),this.strings=r):this._$AH=b}_$AI(t,e=this,r,a){let s=this.strings,n=!1;if(s===void 0)t=ut(this,t,e,0),n=!$t(t)||t!==this._$AH&&t!==rt,n&&(this._$AH=t);else{let o=t,l,c;for(t=s[0],l=0;l<s.length-1;l++)c=ut(this,o[r+l],e,l),c===rt&&(c=this._$AH[l]),n||=!$t(c)||c!==this._$AH[l],c===b?t=b:t!==b&&(t+=(c??"")+s[l+1]),this._$AH[l]=c}n&&!a&&this.j(t)}j(t){t===b?this.element.removeAttribute(this.name):this.element.setAttribute(this.name,t??"")}},jt=class extends gt{constructor(){super(...arguments),this.type=3}j(t){this.element[this.name]=t===b?void 0:t}},Vt=class extends gt{constructor(){super(...arguments),this.type=4}j(t){this.element.toggleAttribute(this.name,!!t&&t!==b)}},Kt=class extends gt{constructor(t,e,r,a,s){super(t,e,r,a,s),this.type=5}_$AI(t,e=this){if((t=ut(this,t,e,0)??b)===rt)return;let r=this._$AH,a=t===b&&r!==b||t.capture!==r.capture||t.once!==r.once||t.passive!==r.passive,s=t!==b&&(r===b||a);a&&this.element.removeEventListener(this.name,this,r),s&&this.element.addEventListener(this.name,this,t),this._$AH=t}handleEvent(t){typeof this._$AH=="function"?this._$AH.call(this.options?.host??this.element,t):this._$AH.handleEvent(t)}},Wt=class{constructor(t,e,r){this.element=t,this.type=6,this._$AN=void 0,this._$AM=e,this.options=r}get _$AU(){return this._$AM._$AU}_$AI(t){ut(this,t)}};var mr=Zt.litHtmlPolyfillSupport;mr?.(wt,kt),(Zt.litHtmlVersions??=[]).push("3.3.3");var ke=(i,t,e)=>{let r=e?.renderBefore??t,a=r._$litPart$;if(a===void 0){let s=e?.renderBefore??null;r._$litPart$=a=new kt(t.insertBefore(yt(),s),s,void 0,e??{})}return a._$AI(i),a};var Qt=globalThis,Q=class extends et{constructor(){super(...arguments),this.renderOptions={host:this},this._$Do=void 0}createRenderRoot(){let t=super.createRenderRoot();return this.renderOptions.renderBefore??=t.firstChild,t}update(t){let e=this.render();this.hasUpdated||(this.renderOptions.isConnected=this.isConnected),super.update(t),this._$Do=ke(e,this.renderRoot,this.renderOptions)}connectedCallback(){super.connectedCallback(),this._$Do?.setConnected(!0)}disconnectedCallback(){super.disconnectedCallback(),this._$Do?.setConnected(!1)}render(){return rt}};Q._$litElement$=!0,Q.finalized=!0,Qt.litElementHydrateSupport?.({LitElement:Q});var _r=Qt.litElementPolyfillSupport;_r?.({LitElement:Q});(Qt.litElementVersions??=[]).push("4.2.2");var Se={en:{title:"Download Grow Report",scope_label:"Run scope",scope_current:"Current run (interim)",scope_latest:"Latest finished run",scope_all:"All runs (archive + current)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Preparing report\u2026",done:"Downloaded {filename}",error:"Download failed:"},de:{title:"Grow-Bericht herunterladen",scope_label:"Zeitraum",scope_current:"Aktueller Durchgang (Zwischenbericht)",scope_latest:"Letzter abgeschlossener Durchgang",scope_all:"Alle Durchg\xE4nge (Archiv + aktuell)",btn_markdown:"Markdown",btn_json:"JSON",btn_csv:"CSV",busy:"Bericht wird erstellt\u2026",done:"Heruntergeladen: {filename}",error:"Download fehlgeschlagen:"}},Ae={markdown:{ext:"md",mimeType:"text/markdown;charset=utf-8"},json:{ext:"json",mimeType:"application/json;charset=utf-8"},csv:{ext:"csv",mimeType:"text/csv;charset=utf-8"}};function Ce(i){let t=String(i||"en").trim().toLowerCase().replace("_","-").split("-")[0];return Se[t]||Se.en}function Te(i){return String(i||"growbox").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"growbox"}function fr(i,t="current",e="markdown",r=new Date){let s=Ae[e==="json"||e==="csv"?e:"markdown"],n=r.toISOString().slice(0,10),o=Te(i),l=Te(t);return`kraut-control-${o}-${l}-${n}.${s.ext}`}function br(i,t="markdown"){let e=i,r=e?.response??e??{},a=t==="json"||t==="csv"?t:"markdown",s=Ae[a],n="";return a==="markdown"?n=String(r.content??r.markdown??""):a==="csv"?n=String(r.content??r.csv??""):n=`${JSON.stringify(r,null,2)}
`,{content:n,mimeType:s.mimeType,ext:s.ext}}function vr({content:i,mimeType:t,filename:e}){if(typeof Blob>"u"||typeof URL>"u"||typeof URL.createObjectURL!="function"||typeof document>"u")throw new Error("Browser download API unavailable");let r=new Blob([i],{type:t}),a=URL.createObjectURL(r);try{let s=document.createElement("a");s.href=a,s.download=e,s.rel="noopener",s.style.display="none",document.body?.appendChild?.(s),s.click(),s.remove?.()}finally{typeof setTimeout=="function"?setTimeout(()=>URL.revokeObjectURL?.(a),1e3):URL.revokeObjectURL?.(a)}}async function Xt(i,{entityId:t,growboxName:e="Growbox",runSelection:r="current",format:a="markdown"}){if(!i||typeof i.callWS!="function")throw new Error("Home Assistant WebSocket connection unavailable");if(!t)throw new Error("Missing growbox status entity");let s=a==="json"||a==="csv"?a:"markdown",n=r==="latest"||r==="all"?r:"current",o=await i.callWS({type:"call_service",domain:"kraut_control",service:"export_run_data",target:{entity_id:t},service_data:{run_selection:n,format:s,include_statistics:!0,include_timelapse:!0,save_to_file:!1},return_response:!0}),l=br(o,s),c=fr(e,n,s);return vr({content:l.content,mimeType:l.mimeType,filename:c}),{filename:c,bytes:l.content.length}}var Jt=class extends Q{constructor(){super();this._hass=null;this._hydrating=!1;this._config={},this._scope="current",this._busy=!1,this._statusText="",this._statusKind="",this._resolvedEntity=null,this._resolvedName=null,this._langKey="en"}static{this.styles=st`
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
  `}static{this.properties={_config:{state:!0},_scope:{state:!0},_busy:{state:!0},_statusText:{state:!0},_statusKind:{state:!0},_resolvedEntity:{state:!0},_resolvedName:{state:!0},_langKey:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-report-download-card"}}setConfig(e){this._config=e||{},this._resolvedEntity=this._config.entity||null,this._resolvedName=this._config.name||this._config.growbox||null,this._langKey=this._resolvedLang(),!this._resolvedEntity&&this._hass&&this._hydrateEntity()}set hass(e){let r=this._langKey;this._hass=e;let a=this._resolvedLang();a!==r&&(this._langKey=a),!this._resolvedEntity&&e&&!this._hydrating&&this._hydrateEntity()}get hass(){return this._hass}getCardSize(){return 2}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_resolvedLang(){return this._hass?.locale?.language||this._hass?.language||this._config.language||"en"}async _hydrateEntity(){if(!(!this._hass||typeof this._hass.callWS!="function"||this._hydrating)){this._hydrating=!0;try{let e={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(e.growbox=this._config.growbox);let r=await this._hass.callWS(e);r?.found&&r.status_entity_id&&(this._resolvedEntity=r.status_entity_id,!this._resolvedName&&r.growbox&&(this._resolvedName=r.growbox))}catch{}finally{this._hydrating=!1}}}async _handleDownload(e){let r=this._config.entity||this._resolvedEntity;if(this._busy||!this._hass||!r)return;let a=Ce(this._resolvedLang());this._busy=!0,this._statusText=a.busy,this._statusKind="";try{let s=await Xt(this._hass,{entityId:r,growboxName:this._config.name||this._resolvedName||"Growbox",runSelection:this._scope,format:e});this._statusText=a.done.replace("{filename}",s.filename),this._statusKind="is-ok"}catch(s){let n=s instanceof Error?s.message:String(s);this._statusText=`${a.error} ${n}`,this._statusKind="is-error"}finally{this._busy=!1}}_onScopeChange(e){let a=e.target?.value;(a==="current"||a==="latest"||a==="all")&&(this._scope=a)}render(){let e=Ce(this._langKey),r=!!(this._config.entity||this._resolvedEntity),a=this._busy||!r;return g`
      <ha-card>
        <div class="dl-head">
          <div class="dl-title">⬇ ${e.title}</div>
        </div>
        <div class="dl-controls">
          <select
            id="sel-report-scope"
            class="dl-select"
            aria-label=${e.scope_label}
            ?disabled=${a}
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
              ?disabled=${a}
              @click=${()=>this._handleDownload("markdown")}
            >
              ⬇ ${e.btn_markdown}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="json"
              ?disabled=${a}
              @click=${()=>this._handleDownload("json")}
            >
              ⬇ ${e.btn_json}
            </button>
            <button
              type="button"
              class="dl-btn"
              data-report-format="csv"
              ?disabled=${a}
              @click=${()=>this._handleDownload("csv")}
            >
              ⬇ ${e.btn_csv}
            </button>
          </div>
        </div>
        ${this._statusText?g`<div class="dl-status ${this._statusKind}" role="status">
              ${this._statusText}
            </div>`:b}
      </ha-card>
    `}};X("kraut-control-report-download-card",Jt);ht({type:"kraut-control-report-download-card",name:"KrautControl Grow Report Download",description:"Authenticated 1-click browser downloads for interim and finished grow reports (Markdown, JSON, CSV).",preview:!0});var Le=[{phase:"seedling",names:{en:"Seedling / Clone",de:"S\xE4mling / Steckling"},photoperiod_h:18,autoflower_h:18,day_temp_c:[24,25],night_temp_c:[21.5,22.5],target_rh_pct:[65,68],unclipped_rh_pct:[65,72],akf_rh_cap_active:!0,hard_max_rh_pct:68,leaf_vpd_kpa:[.4,.8],dli_mol_m2_d:[12,18],ppfd_18h:[185,278],ppfd_auto:[185,278],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:35},{phase:"early_veg",names:{en:"Early Veg",de:"Fr\xFChe Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[21,22],target_rh_pct:[60,65],hard_max_rh_pct:68,leaf_vpd_kpa:[.8,1],dli_mol_m2_d:[20,30],ppfd_18h:[309,463],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:55},{phase:"late_veg",names:{en:"Late Veg",de:"Sp\xE4te Vegi"},photoperiod_h:18,day_temp_c:[24.5,25.5],night_temp_c:[20.5,21.5],target_rh_pct:[55,60],hard_max_rh_pct:65,leaf_vpd_kpa:[.9,1.2],dli_mol_m2_d:[30,40],ppfd_18h:[463,617],ppfd_12h:null,dew_point_spread_c:2.5,default_light_pct:75},{phase:"stretch",names:{en:"Stretch / Transition",de:"Stretch / \xDCbergang"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[22,23],target_rh_pct:[52,58],hard_max_rh_pct:62,leaf_vpd_kpa:[1,1.3],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3,default_light_pct:85},{phase:"early_flower",names:{en:"Early / Mid Flower",de:"Fr\xFChe / Mittlere Bl\xFCte"},photoperiod_h:12,day_temp_c:[24,25],night_temp_c:[20,21],target_rh_pct:[48,52],hard_max_rh_pct:58,leaf_vpd_kpa:[1.2,1.4],dli_mol_m2_d:[40,50],ppfd_18h:[617,772],ppfd_12h:[926,1157],dew_point_spread_c:3,default_light_pct:100},{phase:"late_flower",names:{en:"Late Flower / Ripening",de:"Sp\xE4te Bl\xFCte / Reife"},photoperiod_h:12,day_temp_c:[22,24],night_temp_c:[18,20],target_rh_pct:[42,48],hard_max_rh_pct:52,leaf_vpd_kpa:[1.3,1.6],dli_mol_m2_d:[35,45],ppfd_18h:[540,694],ppfd_12h:[810,1042],dew_point_spread_c:3.5,default_light_pct:95},{phase:"drying",names:{en:"Drying (60/60)",de:"Trocknung (60/60)"},photoperiod_h:0,day_temp_c:[18,20],night_temp_c:[18,20],target_rh_pct:[55,60],hard_max_rh_pct:62,leaf_vpd_kpa:[.75,1.05],dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0},{phase:"curing",names:{en:"Curing / Standby",de:"Curing / Standby"},photoperiod_h:0,day_temp_c:[17,21],night_temp_c:[17,21],target_rh_pct:[58,62],hard_max_rh_pct:64,leaf_vpd_kpa:null,dli_mol_m2_d:null,ppfd_18h:null,ppfd_12h:null,dew_point_spread_c:3,default_light_pct:0}],Re=[{substrate:"standard_soil",names:{en:"Standard Soil",de:"Standard-Erde"},veg_vwc_pct:[38,62],flower_vwc_pct:[32,58],pulse_seconds:20,soak_minutes:5,lights_on_delay_min:30,lights_off_cutoff_min:120,i18n:{en:{ph_range:"6.0\u20136.8",ec_veg:"0.8\u20131.5",ec_flower:"1.2\u20132.0"},de:{ph_range:"6,0\u20136,8",ec_veg:"0,8\u20131,5",ec_flower:"1,2\u20132,0"}}},{substrate:"living_soil",names:{en:"Living Soil",de:"Living Soil"},veg_vwc_pct:[48,60],flower_vwc_pct:[45,56],pulse_seconds:15,soak_minutes:8,lights_on_delay_min:30,lights_off_cutoff_min:150,i18n:{en:{ph_range:"6.2\u20136.8",ec_veg:"Water / Organic",ec_flower:"Water / Organic"},de:{ph_range:"6,2\u20136,8",ec_veg:"Wasser / Organisch",ec_flower:"Wasser / Organisch"}}},{substrate:"coco_rockwool",names:{en:"Coco / Rockwool",de:"Coco / Steinwolle"},veg_vwc_pct:[50,68],flower_vwc_pct:[35,62],pulse_seconds:12,soak_minutes:4,lights_on_delay_min:90,lights_off_cutoff_min:180,i18n:{en:{ph_range:"5.6\u20136.2",ec_veg:"1.0\u20131.8",ec_flower:"1.6\u20132.4"},de:{ph_range:"5,6\u20136,2",ec_veg:"1,0\u20131,8",ec_flower:"1,6\u20132,4"}}}],Me={light_stress:"light_heat",foxtailing:"light_heat",ca_def:"nutrients_vpd",ph_fluct:"nutrients_vpd",fe_lock:"nutrients_vpd",mg_def:"nutrients_vpd",k_def:"nutrients_vpd",n_def:"nutrients_vpd",p_def:"nutrients_vpd",s_def:"nutrients_vpd",ec_burn:"nutrients_vpd",n_tox:"nutrients_vpd",botrytis:"mold",pm:"mold",damping_off:"mold",overwater:"roots",underwater:"roots",pythium:"roots",mites:"pests",broad_mites:"pests",thrips:"pests",aphids:"pests",whiteflies:"pests",gnats:"pests",wind_burn:"light_heat",hermie:"light_heat",hlvd:"roots"};function Rt(i){return .61094*Math.exp(17.625*i/(i+243.04))}function h(i,t=".",e=null){let r=Number(i);if(!Number.isFinite(r))return String(i??"");let a;if(e!==null)a=r.toFixed(e);else{let s=Math.round(r*10)/10;a=Number.isInteger(s)?String(s):s.toFixed(1)}return t&&t!=="."?a.replace(".",t):a}function te(i,t){return Rt(i)*(t/100)*2166.74/(i+273.15)}function xr(i,t,e){let a=te(i,t)*(e+273.15)/2166.74,s=Rt(e);return Math.min(100,Math.max(1,a/s*100))}function yr(i,t,e){if(i<=0||i<=t)return{tapL:e,roL:0,tapPct:100,roPct:0,noRoNeeded:!0};let r=Math.min(1,Math.max(0,t/i)),a=e*r,s=Math.max(0,e-a),n=Math.round(r*100);return{tapL:a,roL:s,tapPct:n,roPct:100-n,noRoNeeded:!1}}function mt(i,t,e){let r=i+e,a=Rt(i)*(t/100),s=Math.max(0,Rt(r)-a),n=Math.log(t/100)+17.625*i/(243.04+i),o=243.04*n/(17.625-n),l=r-o;return{leafTempC:r,leafVpd:s,dewPointC:o,spreadC:l}}function O(i,t,e){return!Array.isArray(t)||t.length<2||!Number.isFinite(i)?"badge-soft":i>=t[0]&&i<=t[1]?"badge-ok":i>=t[0]-e&&i<=t[1]+e?"badge-warn":"badge-danger"}function Ee(i,t,e,r,a,s,n){if(!n||!Array.isArray(t)||t.length<2||!Number.isFinite(i))return null;let o=`${h(t[0],s,r)}\u2013${h(t[1],s,r)} ${e}`.trim();return i<t[0]?{text:a.calc_tent_low.replace("{tent}",n).replace("{band}",o),cls:"badge-warn"}:i>t[1]?{text:a.calc_tent_high.replace("{tent}",n).replace("{band}",o),cls:"badge-warn"}:{text:a.calc_tent_in.replace("{tent}",n).replace("{band}",o),cls:"badge-ok"}}function $r(i,t){return i<12?{cls:"badge-info",text:t.dli_bands.low}:i<=18?{cls:"badge-info",text:t.dli_bands.seedling}:i<=40?{cls:"badge-ok",text:t.dli_bands.veg}:i<=50?{cls:"badge-ok",text:t.dli_bands.flower}:{cls:"badge-warn",text:t.dli_bands.high}}function wr(i,t){return i<.4?{cls:"badge-danger",text:t.vpd_bands.low}:i<=.8?{cls:"badge-info",text:t.vpd_bands.seedling}:i<=1.2?{cls:"badge-ok",text:t.vpd_bands.veg}:i<=1.6?{cls:"badge-ok",text:t.vpd_bands.flower}:{cls:"badge-warn",text:t.vpd_bands.high}}function kr(i,t){return i>=3?{cls:"badge-ok",text:t.mold_safe}:i>=2?{cls:"badge-warn",text:t.mold_watch}:{cls:"badge-danger",text:t.mold_risk}}function Sr(i,t){return i>=75?{text:t.calc_night_risk,cls:"badge-danger"}:i>=62?{text:t.calc_night_watch,cls:"badge-warn"}:{text:t.calc_night_safe,cls:"badge-ok"}}function Cr(i,t){return i>=1?{text:t.calc_intake_dry,cls:"badge-ok"}:i>.2?{text:t.calc_intake_marginal,cls:"badge-warn"}:{text:t.calc_intake_wet,cls:"badge-danger"}}function Fe(i,t,e){let r=t.ui,a=t.decimal_sep||".",s=t.number_locale||"en-US",n=i.dliMode==="dli_to_ppfd",o=n?i.targetDli:i.ppfd*i.hours*3600/1e6,l=n?Math.round(i.targetDli*1e6/(i.hours*3600)):i.ppfd,c=Math.round(l/.0185),m=mt(i.airTemp,i.rh,i.leafOffset),d=xr(i.airTemp,i.rh,i.nightTemp),p=te(i.airTemp,i.rh),f=te(i.roomTemp,i.roomRh),u=p-f,M=yr(i.tapEc,i.baseEc,i.mixLiters),w=M.noRoNeeded?r.calc_ro_none:r.calc_ro_ratio.replace("{tap}",String(M.tapPct)).replace("{ro}",String(M.roPct)).replace("{ec}",h(i.baseEc,a,2));return{sep:a,numLocale:s,isRev:n,dli:o,effPpfd:l,luxEst:c,luxStr:c.toLocaleString(s),dliState:$r(o,r),dliTentBadge:Ee(o,e?.targets?.dli,"mol/m\xB2/d",0,r,a,e?.name),metrics:m,vpdState:wr(m.leafVpd,r),moldState:kr(m.spreadC,r),vpdTentBadge:Ee(m.leafVpd,e?.targets?.vpd_kpa,"kPa",2,r,a,e?.name),nightRh:d,tentAh:p,roomAh:f,deltaAh:u,nightState:Sr(d,r),intakeState:Cr(u,r),ppm500:Math.round(i.ecVal*500),ppm640:Math.round(i.ecVal*640),ppm700:Math.round(i.ecVal*700),mix:M,mixNote:w}}function $(i){return String(i??"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;")}function Z(i,t){if(!t||!i?.states)return null;let e=i.states[t];if(!e||e.state==="unavailable"||e.state==="unknown")return null;let r=Number(e.state);return Number.isFinite(r)?r:null}function Pe(i,t){if(!t||!i?.states)return null;let e=i.states[t];return!e||e.state==="unavailable"||e.state==="unknown"?null:e.state==="on"}function Ne(i,t){if(!i)return null;let e=i.entities||{},r=i.snapshot||{},a=Z(t,e.temp)??(Number.isFinite(r.air_temp_c)?Number(r.air_temp_c):null),s=Z(t,e.rh)??(Number.isFinite(r.rh_pct)?Number(r.rh_pct):null),n=Z(t,e.vpd),o=Z(t,e.dp_spread),l=Pe(t,e.condensation_risk),c=Z(t,e.dli),m=Z(t,e.ppfd)??(Number.isFinite(r.ppfd)?Number(r.ppfd):null),d=Pe(t,e.drying_eq),p=Z(t,e.room_temp)??(Number.isFinite(r.room_temp_c)?Number(r.room_temp_c):null),f=Z(t,e.room_rh)??(Number.isFinite(r.room_rh_pct)?Number(r.room_rh_pct):null),M=(e.status&&t?.states?t.states[e.status]:void 0)?.attributes?.is_lights_on,w=typeof M=="boolean"?M:typeof i.is_lights_on=="boolean"?i.is_lights_on:!0,A=w?Number.isFinite(i.day_leaf_offset_c)?Number(i.day_leaf_offset_c):-1.5:Number.isFinite(i.night_leaf_offset_c)?Number(i.night_leaf_offset_c):0,N=Number.isFinite(r.leaf_offset_c)?Number(r.leaf_offset_c):A,E=o!==null?o:a!==null&&s!==null&&s>0?mt(a,s,N).spreadC:null,T=(Array.isArray(e.zones)?e.zones:[]).map(k=>({name:k.name,substrate:k.substrate,vwc:Z(t,k.vwc),ec:Z(t,k.ec),ph:Z(t,k.ph),waterTemp:Z(t,k.water_temp)})),H=(Array.isArray(e.jars)?e.jars:[]).map(k=>({name:k.name,rh:Z(t,k.rh),burpThreshold:k.burp_threshold??64}));return{temp:a,rh:s,vpd:n,dpSpread:E,condRisk:l,dli:c,ppfd:m,dryingEq:d,roomTemp:p,roomRh:f,isLightsOn:w,leafOffset:N,hoursOn:i.targets?.hours_on??r.hours_on??null,zones:T,jars:H,tentName:i.name}}function Mt(i){return g`
    <div class="live-chip">
      <div class="live-chip-head">
        <span>${i.label}</span>
        <span class="badge ${i.cls}">${i.valStr}</span>
      </div>
      ${i.targetStr?g`<div class="hint">${i.targetStr}</div>`:b}
    </div>
  `}function Tr(i,t){return!Array.isArray(t)||t.length<2||!Number.isFinite(i)?"badge-soft":i>t[1]+5?"badge-danger":i>t[1]?"badge-warn":i>=t[0]?"badge-ok":"badge-soft"}function He(i,t,e,r){if(!i||!t)return b;let a=i.targets||{},s=t.isLightsOn===!1&&a.night_temp_c?a.night_temp_c:a.day_temp_c,n=[];if(t.temp!==null){let c=s?`${e.live_target_prefix}: ${h(s[0],r,1)}\u2013${h(s[1],r,1)} \xB0C`:"";n.push({label:e.calc_air_temp.replace(" (\xB0C)",""),valStr:`${h(t.temp,r,1)} \xB0C`,targetStr:c,cls:O(t.temp,s,1.5)})}if(t.rh!==null){let c=a.rh_pct,m=Number.isFinite(a.max_rh_pct)&&t.rh>Number(a.max_rh_pct)?"badge-danger":O(t.rh,c,5),d=c?`${e.live_target_prefix}: ${h(c[0],r,0)}\u2013${h(c[1],r,0)}%`:"";n.push({label:e.col_rh,valStr:`${h(t.rh,r,0)}%`,targetStr:d,cls:m})}if(t.vpd!==null){let c=a.vpd_kpa,m=c?`${e.live_target_prefix}: ${h(c[0],r,2)}\u2013${h(c[1],r,2)} kPa`:"";n.push({label:e.col_vpd,valStr:`${h(t.vpd,r,2)} kPa`,targetStr:m,cls:O(t.vpd,c,.2)})}if(t.dpSpread!==null){let c=a.dp_spread_c??2.5,m=t.dpSpread>=c?"badge-ok":t.dpSpread>=c-.8?"badge-warn":"badge-danger";n.push({label:e.calc_dp_spread,valStr:`${h(t.dpSpread,r,1)} \xB0C`,targetStr:`${e.live_target_prefix}: \u2265 ${h(c,r,1)} \xB0C`,cls:m})}if(t.dli!==null){let c=a.dli,m=c?`${e.live_target_prefix}: ${h(c[0],r,0)}\u2013${h(c[1],r,0)}`:"";n.push({label:e.col_dli,valStr:`${h(t.dli,r,1)} mol/m\xB2/d`,targetStr:m,cls:Tr(t.dli,c)})}if(t.ppfd!==null){let c=a.ppfd,m=c?`${e.live_target_prefix}: ${c[0]}\u2013${c[1]}`:"";n.push({label:e.col_ppfd,valStr:`${Math.round(t.ppfd)} \xB5mol`,targetStr:m,cls:O(t.ppfd,c,100)})}let o=[];for(let c of t.zones){if(c.vwc!==null&&o.push({label:`${c.name} \xB7 VWC`,valStr:`${h(c.vwc,r,1)}%`,targetStr:"",cls:"badge-soft"}),c.ph!==null){let m=c.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];o.push({label:`${c.name} \xB7 pH`,valStr:h(c.ph,r,2),targetStr:`${e.live_target_prefix}: ${h(m[0],r,1)}\u2013${h(m[1],r,1)}`,cls:O(c.ph,m,.3)})}c.ec!==null&&o.push({label:`${c.name} \xB7 EC`,valStr:`${h(c.ec,r,2)} mS/cm`,targetStr:"",cls:"badge-soft"}),c.waterTemp!==null&&o.push({label:`${c.name} \xB7 H\u2082O`,valStr:`${h(c.waterTemp,r,1)} \xB0C`,targetStr:`${e.live_target_prefix}: 18\u201322 \xB0C`,cls:O(c.waterTemp,[18,22],2)})}let l=[];i.phase==="drying"&&t.dryingEq!==null&&l.push({label:"60/60",valStr:t.dryingEq?e.live_eq_ready:e.live_eq_pending,targetStr:"",cls:t.dryingEq?"badge-ok":"badge-soft"});for(let c of t.jars)if(c.rh!==null){let m=c.rh>=c.burpThreshold?"badge-danger":O(c.rh,[58,62],2),d=c.rh>=c.burpThreshold?e.live_burp_due:e.live_jar_ok;l.push({label:c.name,valStr:`${h(c.rh,r,1)}%`,targetStr:d,cls:m})}return!n.length&&!o.length&&!l.length?b:g`
    <div class="live-box">
      <div class="panel-title" style="margin-bottom: 8px;">
        ⚡ ${e.live_now_title.replace("{tent}",i.name)}
      </div>
      ${n.length?g`<div class="live-grid">${n.map(Mt)}</div>`:b}
      ${o.length?g`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${e.live_substrate_title}
            </div>
            <div class="live-grid">${o.map(Mt)}</div>
          `:b}
      ${l.length?g`
            <div class="hint" style="margin: 8px 0 4px; font-weight: 600;">
              ${e.live_postharvest_title}
            </div>
            <div class="live-grid">${l.map(Mt)}</div>
          `:b}
    </div>
  `}function De(i,t,e,r,a){if(!i||!t)return b;let s=Me[e]||"light_heat",n=i.targets||{},o=t.isLightsOn===!1&&n.night_temp_c?n.night_temp_c:n.day_temp_c,l=[];if(s==="light_heat")t.temp!==null&&l.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${h(t.temp,a,1)} \xB0C`,targetStr:"",cls:O(t.temp,o,1.5)}),t.vpd!==null&&l.push({label:r.col_vpd,valStr:`${h(t.vpd,a,2)} kPa`,targetStr:"",cls:O(t.vpd,n.vpd_kpa,.2)}),t.ppfd!==null?l.push({label:r.col_ppfd,valStr:`${Math.round(t.ppfd)} \xB5mol`,targetStr:"",cls:O(t.ppfd,n.ppfd,100)}):t.dli!==null&&l.push({label:r.col_dli,valStr:`${h(t.dli,a,1)} mol/m\xB2/d`,targetStr:"",cls:O(t.dli,n.dli,5)});else if(s==="nutrients_vpd"){t.vpd!==null&&l.push({label:r.col_vpd,valStr:`${h(t.vpd,a,2)} kPa`,targetStr:"",cls:O(t.vpd,n.vpd_kpa,.2)});for(let c of t.zones){if(c.ph!==null){let m=c.substrate==="coco_rockwool"?[5.6,6.2]:[6,6.8];l.push({label:`${c.name} \xB7 pH`,valStr:h(c.ph,a,2),targetStr:"",cls:O(c.ph,m,.3)})}c.ec!==null&&l.push({label:`${c.name} \xB7 EC`,valStr:`${h(c.ec,a,2)} mS/cm`,targetStr:"",cls:"badge-soft"})}}else if(s==="mold"){if(t.rh!==null){let c=Number.isFinite(n.max_rh_pct)&&t.rh>Number(n.max_rh_pct)?"badge-danger":O(t.rh,n.rh_pct,5);l.push({label:r.col_rh,valStr:`${h(t.rh,a,0)}%`,targetStr:"",cls:c})}if(t.dpSpread!==null){let c=n.dp_spread_c??2.5;l.push({label:r.calc_dp_spread,valStr:`${h(t.dpSpread,a,1)} \xB0C`,targetStr:"",cls:t.dpSpread>=c?"badge-ok":"badge-danger"})}t.condRisk!==null&&l.push({label:"Dew / Mold",valStr:t.condRisk?r.condensation_on:r.condensation_off,targetStr:"",cls:t.condRisk?"badge-danger":"badge-ok"})}else if(s==="roots"){for(let c of t.zones)c.vwc!==null&&l.push({label:`${c.name} \xB7 VWC`,valStr:`${h(c.vwc,a,1)}%`,targetStr:"",cls:"badge-soft"}),c.waterTemp!==null&&l.push({label:`${c.name} \xB7 H\u2082O`,valStr:`${h(c.waterTemp,a,1)} \xB0C`,targetStr:"",cls:O(c.waterTemp,[18,22],2)});!l.length&&t.temp!==null&&l.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${h(t.temp,a,1)} \xB0C`,targetStr:"",cls:O(t.temp,o,1.5)})}else s==="pests"&&(t.temp!==null&&l.push({label:r.calc_air_temp.replace(" (\xB0C)",""),valStr:`${h(t.temp,a,1)} \xB0C`,targetStr:"",cls:O(t.temp,o,1.5)}),t.rh!==null&&l.push({label:r.col_rh,valStr:`${h(t.rh,a,0)}%`,targetStr:"",cls:O(t.rh,n.rh_pct,5)}));return l.length?g`
    <div class="live-diag-box">
      <div class="hint" style="font-weight: 600; margin-bottom: 6px;">
        ⚡ ${r.live_diag_title.replace("{tent}",i.name)}
      </div>
      <div class="live-grid">${l.map(Mt)}</div>
    </div>
  `:b}var Ie=st`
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
  .ai-input-row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    align-items: center;
  }
  .ai-result-box {
    margin-top: 10px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--divider-color, rgba(127, 127, 127, 0.28));
    background: var(--ha-card-background, var(--card-background-color, rgba(127, 127, 127, 0.06)));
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
`;var Be={ATTRIBUTE:1,CHILD:2,PROPERTY:3,BOOLEAN_ATTRIBUTE:4,EVENT:5,ELEMENT:6},Ft=i=>(...t)=>({_$litDirective$:i,values:t}),Et=class{constructor(t){}get _$AU(){return this._$AM._$AU}_$AT(t,e,r){this._$Ct=t,this._$AM=e,this._$Ci=r}_$AS(t,e){return this.update(t,e)}update(t,e){return this.render(...e)}};var ct=class extends Et{constructor(t){if(super(t),this.it=b,t.type!==Be.CHILD)throw Error(this.constructor.directiveName+"() can only be used in child bindings")}render(t){if(t===b||t==null)return this._t=void 0,this.it=t;if(t===rt)return t;if(typeof t!="string")throw Error(this.constructor.directiveName+"() called with a non-string value");if(t===this.it)return this._t;this.it=t;let e=[t];return e.raw=e,this._t={_$litType$:this.constructor.resultType,strings:e,values:[]}}};ct.directiveName="unsafeHTML",ct.resultType=1;var dt=Ft(ct);var Oe=["var(--primary-color, #03a9f4)","#9c27b0","#e91e63","#009688","#ff5722","#3f51b5"];function ee(i){return Oe[i%Oe.length]}function at(i,t,e){return Math.min(e,Math.max(t,i))}function Ar(i){let t=String(i||"").split("/")[0].split("(")[0].trim();return t.length>13?`${t.slice(0,12)}\u2026`:t}function Ue({phases:i,metric:t="vpd",lang:e="en",sep:r=".",activePhase:a=null,activeEntries:s=null,live:n=null,liveEntries:o=null,t:l={}}){let c=Array.isArray(i)?i:[];if(c.length===0)return"";let m=640,d=204,p=44,f=16,u=16,M=40,w=m-p-f,A=d-u-M,N=w/c.length,E={vpd:{min:.2,max:1.8,ticks:[.4,.8,1.2,1.6],unit:"kPa",dec:2,key:"vpd"},temp:{min:15,max:28,ticks:[16,20,24,28],unit:"\xB0C",dec:1,key:"temp"},rh:{min:35,max:75,ticks:[40,50,60,70],unit:"%",dec:0,key:"rh"},dli:{min:0,max:55,ticks:[0,15,30,45],unit:"mol/m\xB2/d",dec:0,key:"dli"}},T=E[t]||E.vpd,H=v=>p+N*(v+.5),k=v=>u+A*(1-(at(v,T.min,T.max)-T.min)/(T.max-T.min)),J=T.ticks.map(v=>{let S=k(v).toFixed(1);return`
        <line x1="${p}" y1="${S}" x2="${m-f}" y2="${S}" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="${p-6}" y="${(Number(S)+3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--secondary-text-color, #888)">${$(h(v,r,t==="vpd"?1:0))}</text>
      `}).join(""),L=new Set;if(Array.isArray(s)&&s.length>0)for(let v of s)v?.phase&&L.add(v.phase);else a&&L.add(a);let y=c.map((v,S)=>{if(!L.has(v.phase))return"";let R=(p+N*S+2).toFixed(1),F=Math.max(4,N-4).toFixed(1);return`<rect x="${R}" y="${u}" width="${F}" height="${A}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.11" />`}).join(""),x=(v,S,R,F=0,j=10)=>{let U=[],q=[];for(let C=0;C<c.length;C++){let z=v(c[C]);if(!Array.isArray(z)||z.length<2)continue;let W=H(C)+F,_t=k(z[1]),ft=k(z[0]);U.push({x:W,yHi:_t,yLo:ft});let Pt=Math.max(3,ft-_t),ar=`${c[C].names?.[e]||c[C].names?.en||c[C].phase}: ${h(z[0],r,T.dec)}\u2013${h(z[1],r,T.dec)} ${T.unit}`;q.push(`<rect x="${(W-j/2).toFixed(1)}" y="${_t.toFixed(1)}" width="${j}" height="${Pt.toFixed(1)}" rx="3" fill="${S}" stroke="${R}" stroke-width="1.2"><title>${$(ar)}</title></rect>`)}let tt="";if(U.length>=2){let C=U.map(W=>`${W.x.toFixed(1)},${W.yHi.toFixed(1)}`).join(" "),z=[...U].reverse().map(W=>`${W.x.toFixed(1)},${W.yLo.toFixed(1)}`).join(" ");tt=`<polygon points="${C} ${z}" fill="${S}" fill-opacity="0.28" />`}return`${tt}${q.join("")}`},D="",_=[];if(t==="temp")D+=x(v=>v.day_temp_c,"rgba(255, 152, 0, 0.45)","rgba(230, 126, 0, 0.9)",-6,9),D+=x(v=>v.night_temp_c,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",6,9),_=[{color:"rgba(255, 152, 0, 0.85)",label:l.chart_day_temp||"Day \xB0C"},{color:"rgba(33, 150, 243, 0.85)",label:l.chart_night_temp||"Night \xB0C"}];else if(t==="rh"){D+=x(S=>S.target_rh_pct,"rgba(33, 150, 243, 0.42)","rgba(30, 136, 229, 0.9)",0,12);let v=c.map((S,R)=>Number.isFinite(S.hard_max_rh_pct)?`${H(R).toFixed(1)},${k(S.hard_max_rh_pct).toFixed(1)}`:null).filter(S=>!!S);v.length>=2&&(D+=`<polyline points="${v.join(" ")}" fill="none" stroke="rgba(244, 67, 54, 0.78)" stroke-width="1.5" stroke-dasharray="4 3" />`),_=[{color:"rgba(33, 150, 243, 0.85)",label:l.chart_target_band||"Target band"},{color:"rgba(244, 67, 54, 0.85)",label:l.chart_rh_cap||"Max RH cap",dashed:!0}]}else t==="dli"?(D+=x(v=>v.dli_mol_m2_d,"rgba(255, 193, 7, 0.48)","rgba(230, 162, 0, 0.92)",0,12),_=[{color:"rgba(230, 162, 0, 0.92)",label:l.chart_target_band||"Target band"}]):(D+=x(v=>v.leaf_vpd_kpa,"rgba(76, 175, 80, 0.42)","rgba(56, 142, 60, 0.92)",0,12),_=[{color:"rgba(76, 175, 80, 0.88)",label:l.chart_target_band||"Target band"}]);let I="",P=[];if(Array.isArray(o)&&o.length>0)o.forEach((v,S)=>{let R=v?.phase?c.findIndex(j=>j.phase===v.phase):-1,F=v?.live?.[T.key];R>=0&&typeof F=="number"&&Number.isFinite(F)&&P.push({name:v.name||l.chart_live_marker||"Live",phaseIdx:R,val:F,color:ee(S)})});else{let v=a?c.findIndex(R=>R.phase===a):-1,S=n?.[T.key];v>=0&&typeof S=="number"&&Number.isFinite(S)&&P.push({name:n?.tentName||l.chart_live_marker||"Live",phaseIdx:v,val:S,color:ee(0)})}let B=new Map;for(let v of P){let S=B.get(v.phaseIdx)||[];S.push(v),B.set(v.phaseIdx,S)}for(let v of B.values()){let S=Math.min(16,(N-10)/Math.max(1,v.length));v.forEach((R,F)=>{let j=(F-(v.length-1)/2)*S,U=H(R.phaseIdx)+j,q=k(R.val),tt=`${h(R.val,r,T.dec)} ${T.unit}`,z=q<u+22||v.length>1&&F%2===1?Math.min(u+A-4,q+16):Math.max(u+10,q-10);I+=`
        <g>
          <title>${$(R.name)}: ${$(tt)}</title>
          <circle cx="${U.toFixed(1)}" cy="${q.toFixed(1)}" r="6" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${R.color}" stroke-width="2.5" />
          <circle cx="${U.toFixed(1)}" cy="${q.toFixed(1)}" r="2.6" fill="${R.color}" />
          <text x="${U.toFixed(1)}" y="${z.toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(tt)}</text>
        </g>
      `,_.push({color:R.color,label:R.name,dot:!0})})}let K=c.map((v,S)=>{let R=v.names?.[e]||v.names?.en||v.phase,F=Ar(R),j=L.has(v.phase);return`<text x="${H(S).toFixed(1)}" y="${d-22}" text-anchor="middle" font-size="10" font-weight="${j?"700":"500"}" fill="${j?"var(--primary-text-color, #222)":"var(--secondary-text-color, #888)"}"><title>${$(R)}</title>${$(F)}</text>`}).join(""),Y=_.map(v=>`
        <span class="chart-legend-item">
          <span class="chart-swatch ${v.dot?"chart-swatch-dot":""} ${v.dashed?"chart-swatch-dashed":""}" style="--swatch: ${v.color};"></span>
          ${$(v.label)}
        </span>
      `).join(""),G=`${l.chart_phase_title||"Phase targets"} (${T.unit})`;return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${m} ${d}" role="img" aria-label="${$(G)}">
        ${J}
        ${y}
        ${D}
        ${I}
        ${K}
        <text x="${p}" y="11" font-size="10" font-weight="600" fill="var(--secondary-text-color, #888)">${$(T.unit)}</text>
      </svg>
      <div class="chart-legend">${Y}</div>
    </div>
  `}function ze({airTemp:i,rh:t,leafOffset:e,sep:r=".",live:a=null,tentName:s=null,t:n={}}){let k=12.363636363636363,J=(C,z)=>C<.4||z<2?"rgba(244, 67, 54, 0.34)":C<=.8?"rgba(33, 150, 243, 0.32)":C<=1.2?"rgba(76, 175, 80, 0.36)":C<=1.6?"rgba(0, 150, 136, 0.38)":"rgba(255, 152, 0, 0.36)",L="";for(let C=0;C<11;C++){let z=85-(C+.5)*5;for(let W=0;W<10;W++){let _t=14+(W+.5)*2,ft=mt(_t,z,e),Pt=(36+W*31.4).toFixed(1),oe=(12+C*k).toFixed(1);L+=`<rect x="${Pt}" y="${oe}" width="${(31.4+.4).toFixed(1)}" height="${(k+.4).toFixed(1)}" fill="${J(ft.leafVpd,ft.spreadC)}" />`}}let y=C=>36+(at(C,14,34)-14)/20*314,x=C=>12+(1-(at(C,30,85)-30)/55)*136,D=[14,18,22,26,30,34].map(C=>`<text x="${y(C).toFixed(1)}" y="164" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${C}\xB0</text>`).join(""),_=[30,50,70,85].map(C=>`<text x="31" y="${(x(C)+3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--secondary-text-color, #888)">${C}%</text>`).join(""),I=s||n.chart_live_marker||"Live",P="",B=a?.temp,K=a?.rh,Y=typeof B=="number"&&Number.isFinite(B)&&typeof K=="number"&&Number.isFinite(K);if(Y){let C=y(B).toFixed(1),z=x(K).toFixed(1);P=`<circle cx="${C}" cy="${z}" r="4.5" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.8" stroke-dasharray="2 1.5"><title>${$(I)}: ${$(h(B,r,1))} \xB0C / ${$(h(K,r,0))}%</title></circle>`}let G=y(i),v=x(t),S=mt(i,t,e),R=`${h(S.leafVpd,r,2)} kPa`,F=54,j=G+8+F>350?G-8-F:G+8,U=at(v-9,14,130),tt=[{color:"rgba(244, 67, 54, 0.55)",label:n.chart_vpd_low||"<0.4"},{color:"rgba(33, 150, 243, 0.55)",label:n.chart_vpd_seedling||"0.4\u20130.8"},{color:"rgba(76, 175, 80, 0.6)",label:n.chart_vpd_veg||"0.8\u20131.2"},{color:"rgba(0, 150, 136, 0.62)",label:n.chart_vpd_flower||"1.2\u20131.6"},{color:"rgba(255, 152, 0, 0.6)",label:n.chart_vpd_high||">1.6"},...Y?[{color:"var(--primary-color, #03a9f4)",label:I,dot:!0}]:[]].map(C=>`<span class="chart-legend-item"><span class="chart-swatch ${C.dot?"chart-swatch-dot":""}" style="--swatch: ${C.color};"></span>${$(C.label)}</span>`).join("");return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 176" role="img" aria-label="${$(n.chart_vpd_map_title||"Leaf VPD map")}">
        <rect x="36" y="12" width="314" height="136" rx="4" fill="none" stroke="var(--divider-color, rgba(127,127,127,0.3))" />
        ${L}
        <line x1="${G.toFixed(1)}" y1="12" x2="${G.toFixed(1)}" y2="148" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        <line x1="36" y1="${v.toFixed(1)}" x2="350" y2="${v.toFixed(1)}" stroke="var(--primary-text-color, #222)" stroke-opacity="0.45" stroke-width="1" stroke-dasharray="3 2" />
        ${P}
        <circle cx="${G.toFixed(1)}" cy="${v.toFixed(1)}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="var(--primary-color, #03a9f4)" stroke-width="2.4" />
        <rect x="${j.toFixed(1)}" y="${U.toFixed(1)}" width="${F}" height="16" rx="4" fill="var(--ha-card-background, var(--card-background-color, #fff))" fill-opacity="0.92" stroke="var(--divider-color, rgba(127,127,127,0.35))" stroke-width="0.8" />
        <text x="${(j+F/2).toFixed(1)}" y="${(U+11.5).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(R)}</text>
        ${D}
        ${_}
      </svg>
      <div class="chart-legend">${tt}</div>
    </div>
  `}function Ge({dli:i,targetBand:t=null,liveDli:e=null,tentName:r=null,sep:a=".",t:s={}}){let u=L=>10+at(L,0,60)/60*340,M=[{from:0,to:12,color:"rgba(33, 150, 243, 0.25)",label:"<12"},{from:12,to:18,color:"rgba(33, 150, 243, 0.42)",label:"12\u201318"},{from:18,to:40,color:"rgba(76, 175, 80, 0.42)",label:"18\u201340"},{from:40,to:50,color:"rgba(0, 150, 136, 0.48)",label:"40\u201350"},{from:50,to:60,color:"rgba(255, 152, 0, 0.45)",label:"50+"}],w=M.map(L=>{let y=u(L.from),x=u(L.to)-y;return`<rect x="${y.toFixed(1)}" y="24" width="${x.toFixed(1)}" height="16" fill="${L.color}" />`}).join(""),A="";if(Array.isArray(t)&&t.length>=2){let L=u(t[0]),y=u(t[1]);A=`<rect x="${L.toFixed(1)}" y="22" width="${Math.max(4,y-L).toFixed(1)}" height="20" rx="3" fill="none" stroke="var(--primary-color, #03a9f4)" stroke-width="2" />`}let N=r||s.chart_live_marker||"Live",E="",T=typeof e=="number"&&Number.isFinite(e);T&&(E=`<circle cx="${u(e).toFixed(1)}" cy="${24+16/2}" r="4" fill="none" stroke="var(--primary-text-color, #222)" stroke-width="1.6"><title>${$(N)}: ${$(h(e,a,1))} mol/m\xB2/d</title></circle>`);let H=u(i),k=`${h(i,a,1)} mol/m\xB2/d`,J=T?`<div class="chart-legend"><span class="chart-legend-item"><span class="chart-swatch chart-swatch-dot" style="--swatch: var(--primary-color, #03a9f4);"></span>${$(N)}</span></div>`:"";return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 68" role="img" aria-label="${$(s.chart_dli_band_title||"DLI target band")}">
        <clipPath id="dli-bar-clip"><rect x="10" y="24" width="340" height="16" rx="6" /></clipPath>
        <g clip-path="url(#dli-bar-clip)">${w}</g>
        ${M.map(L=>`<text x="${((u(L.from)+u(L.to))/2).toFixed(1)}" y="54" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${L.label}</text>`).join("")}
        ${A}
        ${E}
        <line x1="${H.toFixed(1)}" y1="19" x2="${H.toFixed(1)}" y2="42" stroke="var(--primary-text-color, #222)" stroke-width="2" />
        <circle cx="${H.toFixed(1)}" cy="${24+16/2}" r="4.5" fill="var(--primary-color, #03a9f4)" stroke="var(--ha-card-background, var(--card-background-color, #fff))" stroke-width="1.5" />
        <text x="${at(H,48,312).toFixed(1)}" y="14" text-anchor="middle" font-size="10" font-weight="700" fill="var(--primary-text-color, #222)">${$(k)}</text>
      </svg>
      ${J}
    </div>
  `}function je({dayRh:i,nightRh:t,tentAh:e,roomAh:r,sep:a=".",t:s={}}){let d=k=>82-at(k,0,100)/100*64,p=t>=75?"rgba(244, 67, 54, 0.72)":t>=62?"rgba(255, 152, 0, 0.72)":"rgba(76, 175, 80, 0.72)",f=d(70),u=Math.max(20,e*1.15,r*1.15),M=k=>82-at(k,0,u)/u*64,w=e-r,A=w>=1?"rgba(76, 175, 80, 0.72)":w>.2?"rgba(255, 152, 0, 0.72)":"rgba(244, 67, 54, 0.72)",N=Math.max(2,82-d(i)),E=Math.max(2,82-d(t)),T=Math.max(2,82-M(e)),H=Math.max(2,82-M(r));return`
    <div class="chart-box chart-box-compact">
      <svg class="guide-svg-chart" viewBox="0 0 360 104" role="img" aria-label="${$(s.chart_night_title||"Night RH spike and absolute humidity")}">
        <line x1="180" y1="8" x2="180" y2="96" stroke="var(--divider-color, rgba(127,127,127,0.22))" stroke-width="1" />
        <text x="90" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${$(s.chart_night_rh_panel||"RH Spike (%)")}</text>
        <line x1="18" y1="${f.toFixed(1)}" x2="164" y2="${f.toFixed(1)}" stroke="rgba(244, 67, 54, 0.7)" stroke-width="1.2" stroke-dasharray="3 2" />
        <text x="164" y="${(f-3).toFixed(1)}" text-anchor="end" font-size="8.5" fill="rgba(244, 67, 54, 0.85)">70%</text>
        <rect x="34" y="${d(i).toFixed(1)}" width="36" height="${N.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="52" y="${(d(i)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(h(i,a,0))}%</text>
        <text x="52" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${$(s.chart_day_short||"Day")}</text>
        <rect x="98" y="${d(t).toFixed(1)}" width="36" height="${E.toFixed(1)}" rx="4" fill="${p}" />
        <text x="116" y="${(d(t)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(h(t,a,0))}%</text>
        <text x="116" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${$(s.chart_night_short||"Night")}</text>

        <text x="270" y="12" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--secondary-text-color, #888)">${$(s.chart_ah_panel||"Abs. Humidity (g/m\xB3)")}</text>
        <rect x="214" y="${M(e).toFixed(1)}" width="36" height="${T.toFixed(1)}" rx="4" fill="rgba(33, 150, 243, 0.55)" />
        <text x="232" y="${(M(e)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(h(e,a,1))}</text>
        <text x="232" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${$(s.chart_tent_short||"Tent")}</text>
        <rect x="278" y="${M(r).toFixed(1)}" width="36" height="${H.toFixed(1)}" rx="4" fill="${A}" />
        <text x="296" y="${(M(r)-4).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--primary-text-color, #222)">${$(h(r,a,1))}</text>
        <text x="296" y="96" text-anchor="middle" font-size="9" fill="var(--secondary-text-color, #888)">${$(s.chart_room_short||"Room")}</text>
      </svg>
    </div>
  `}function Ve({substrates:i,lang:t="en",sep:e=".",activeSub:r=null,activeEntries:a=null,liveZones:s=null,t:n={}}){let o=Array.isArray(i)?i:[];if(o.length===0)return"";let l=640,c=30,m=152,d=20,p=14,f=24,u=p+o.length*c+f,M=l-m-d,w=y=>m+at(y,0,100)/100*M,A=new Set;if(Array.isArray(a)&&a.length>0){for(let y of a)if(Array.isArray(y?.substrates))for(let x of y.substrates)A.add(x)}else r&&A.add(r);let N=Array.isArray(s)?s:[],E=[0,25,50,75,100].map(y=>{let x=w(y).toFixed(1);return`
        <line x1="${x}" y1="${p}" x2="${x}" y2="${u-f}" stroke="var(--divider-color, rgba(127,127,127,0.2))" stroke-width="1" />
        <text x="${x}" y="${u-8}" text-anchor="middle" font-size="9.5" fill="var(--secondary-text-color, #888)">${y}%</text>
      `}).join(""),T=[],H=0,k=o.map((y,x)=>{let D=p+x*c,_=A.has(y.substrate),I=y.names?.[t]||y.names?.en||y.substrate,P=Array.isArray(y.veg_vwc_pct)?y.veg_vwc_pct:[0,0],B=Array.isArray(y.flower_vwc_pct)?y.flower_vwc_pct:[0,0],K=w(P[0]),Y=Math.max(4,w(P[1])-K),G=w(B[0]),v=Math.max(4,w(B[1])-G),S=N.filter(F=>F.substrate===y.substrate&&typeof F.vwc=="number"&&Number.isFinite(F.vwc)),R=S.map((F,j)=>{let U=ee(H++),q=F.label||F.name||n.chart_live_marker||"Live";T.push({color:U,label:q,dot:!0});let tt=w(F.vwc).toFixed(1),C=S.length>1?(j-(S.length-1)/2)*5:0,z=(D+c/2+C).toFixed(1);return`<circle cx="${tt}" cy="${z}" r="5" fill="var(--ha-card-background, var(--card-background-color, #fff))" stroke="${U}" stroke-width="2.2"><title>${$(q)}: ${$(h(F.vwc,e,1))}% VWC</title></circle>`}).join("");return`
        ${_?`<rect x="2" y="${D+2}" width="${l-4}" height="${c-4}" rx="6" fill="var(--primary-color, #03a9f4)" fill-opacity="0.09" />`:""}
        <text x="${m-8}" y="${D+18}" text-anchor="end" font-size="10.5" font-weight="${_?"700":"500"}" fill="${_?"var(--primary-text-color, #222)":"var(--secondary-text-color, #666)"}">${$(I)}</text>
        <rect x="${K.toFixed(1)}" y="${D+6}" width="${Y.toFixed(1)}" height="8" rx="3" fill="rgba(76, 175, 80, 0.52)" stroke="rgba(56, 142, 60, 0.85)" stroke-width="1"><title>${$(n.chart_vwc_veg||"Veg VWC")}: ${$(h(P[0],e))}\u2013${$(h(P[1],e))}%</title></rect>
        <rect x="${G.toFixed(1)}" y="${D+16}" width="${v.toFixed(1)}" height="8" rx="3" fill="rgba(255, 152, 0, 0.52)" stroke="rgba(230, 126, 0, 0.85)" stroke-width="1"><title>${$(n.chart_vwc_flower||"Flower VWC")}: ${$(h(B[0],e))}\u2013${$(h(B[1],e))}%</title></rect>
        ${R}
      `}).join(""),L=[{color:"rgba(76, 175, 80, 0.72)",label:n.chart_vwc_veg||"Veg VWC"},{color:"rgba(255, 152, 0, 0.72)",label:n.chart_vwc_flower||"Flower VWC"},...T].map(y=>`<span class="chart-legend-item"><span class="chart-swatch ${y.dot?"chart-swatch-dot":""}" style="--swatch: ${y.color};"></span>${$(y.label)}</span>`).join("");return`
    <div class="chart-box">
      <svg class="guide-svg-chart" viewBox="0 0 ${l} ${u}" role="img" aria-label="${$(n.chart_vwc_title||"Substrate VWC corridors")}">
        ${E}
        ${k}
      </svg>
      <div class="chart-legend">${L}</div>
    </div>
  `}function Ke({loc:i,inputs:t,activeCtx:e,hasLive:r,calcDirty:a,live:s,callbacks:n}){let o=i.ui,l=Fe(t,i,e),{sep:c,isRev:m,metrics:d,mix:p}=l,f=e?.name||null,u=Ge({dli:l.dli,targetBand:e?.targets?.dli,liveDli:s?.dli,tentName:f,sep:c,t:o}),M=ze({airTemp:t.airTemp,rh:t.rh,leafOffset:t.leafOffset,sep:c,live:s,tentName:f,t:o}),w=je({dayRh:t.rh,nightRh:l.nightRh,tentAh:l.tentAh,roomAh:l.roomAh,sep:c,t:o}),A=E=>T=>{let H=T.target;if(!H)return;let k=Number(H.value);Number.isFinite(k)&&n.onSliderInput(E,k)},N=e?.name?` (${e.name})`:"";return g`
    <div data-calc-toolbar>
      ${r&&a?g`
            <div class="calc-toolbar">
              <button
                type="button"
                class="mini-btn"
                id="btn-reset-live"
                @click=${()=>n.onResetLive()}
              >
                ↺ ${o.calc_reset_live||"Reset to live values"}${N}
              </button>
            </div>
          `:b}
    </div>
    <div class="calc-grid">
      <div class="panel-card">
        <div class="targets-bar">
          <div class="panel-title" style="margin-bottom: 0;">${o.calc_dli_title}</div>
          <div class="preset-row" style="margin-bottom: 0;">
            <button
              type="button"
              class="mini-btn ${m?"":"active"}"
              aria-pressed=${m?"false":"true"}
              data-dlimode="ppfd_to_dli"
              @click=${()=>n.onSelectDliMode("ppfd_to_dli")}
            >
              ${o.calc_mode_ppfd}
            </button>
            <button
              type="button"
              class="mini-btn ${m?"active":""}"
              aria-pressed=${m?"true":"false"}
              data-dlimode="dli_to_ppfd"
              @click=${()=>n.onSelectDliMode("dli_to_ppfd")}
            >
              ${o.calc_mode_dli}
            </button>
          </div>
        </div>
        <div class="preset-row">
          ${[12,18,20].map(E=>{let T=E===12?o.calc_preset_12:E===18?o.calc_preset_18:o.calc_preset_20;return g`
              <button
                type="button"
                class="mini-btn ${t.hours===E?"active":""}"
                aria-pressed=${t.hours===E?"true":"false"}
                data-hours=${E}
                @click=${()=>n.onSelectHoursPreset(E)}
              >
                ${T}
              </button>
            `})}
        </div>
        ${m?g`
              <label class="slider-row" for="in-target-dli">
                <span>${o.calc_target_dli}</span>
                <strong id="out-target-dli">
                  ${h(t.targetDli,c,0)} mol/m²/d
                </strong>
              </label>
              <input
                id="in-target-dli"
                type="range"
                min="10"
                max="60"
                step="1"
                .value=${String(t.targetDli)}
                @input=${A("targetDli")}
              />
            `:g`
              <label class="slider-row" for="in-ppfd">
                <span>${o.calc_ppfd}</span>
                <strong id="out-ppfd">${t.ppfd}</strong>
              </label>
              <input
                id="in-ppfd"
                type="range"
                min="100"
                max="1400"
                step="10"
                .value=${String(t.ppfd)}
                @input=${A("ppfd")}
              />
            `}
        <label class="slider-row" for="in-hours">
          <span>${o.calc_hours}</span>
          <strong id="out-hours">${h(t.hours,c)} h</strong>
        </label>
        <input
          id="in-hours"
          type="range"
          min="6"
          max="24"
          step="1"
          .value=${String(t.hours)}
          @input=${A("hours")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${m?o.calc_req_ppfd:o.calc_dli_out}</div>
            <div class="metric-value" id="out-dli">
              ${m?g`${l.effPpfd} <small>µmol/m²/s</small>`:g`${h(l.dli,c,1)} <small>mol/m²/d</small>`}
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${o.calc_lux_est}</div>
            <div class="metric-value" id="out-lux">${l.luxStr} <small>lx</small></div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-dli-badge" class="badge ${l.dliState.cls}">
            ${l.dliState.text}
          </span>
          ${l.dliTentBadge?g`<span id="out-dli-tent-badge" class="badge ${l.dliTentBadge.cls}">
                ${l.dliTentBadge.text}
              </span>`:b}
        </div>
        <div data-chart-slot="dli">${dt(u)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${o.calc_vpd_title}</div>
        <label class="slider-row" for="in-air-temp">
          <span>${o.calc_air_temp}</span>
          <strong id="out-air-temp">${h(t.airTemp,c,1)} °C</strong>
        </label>
        <input
          id="in-air-temp"
          type="range"
          min="14"
          max="34"
          step="0.5"
          .value=${String(t.airTemp)}
          @input=${A("airTemp")}
        />
        <label class="slider-row" for="in-rh">
          <span>${o.calc_rh}</span>
          <strong id="out-rh">${t.rh}%</strong>
        </label>
        <input
          id="in-rh"
          type="range"
          min="30"
          max="85"
          step="1"
          .value=${String(t.rh)}
          @input=${A("rh")}
        />
        <label class="slider-row" for="in-leaf-offset">
          <span>${o.calc_leaf_offset}</span>
          <strong id="out-leaf-offset">
            ${t.leafOffset>0?"+":""}${h(t.leafOffset,c,1)} °C
          </strong>
        </label>
        <input
          id="in-leaf-offset"
          type="range"
          min="-3"
          max="1"
          step="0.5"
          .value=${String(t.leafOffset)}
          @input=${A("leafOffset")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${o.calc_leaf_vpd}</div>
            <div class="metric-value" id="out-vpd">
              ${h(d.leafVpd,c,2)} <small>kPa</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${o.calc_leaf_temp}</div>
            <div class="metric-value" id="out-leaf-temp">
              ${h(d.leafTempC,c,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${o.calc_dew_point}</div>
            <div class="metric-value" id="out-dp">
              ${h(d.dewPointC,c,1)} <small>°C</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${o.calc_dp_spread}</div>
            <div class="metric-value" id="out-spread">
              ${h(d.spreadC,c,1)} <small>°C</small>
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
          ${l.vpdTentBadge?g`<span id="out-vpd-tent-badge" class="badge ${l.vpdTentBadge.cls}">
                ${l.vpdTentBadge.text}
              </span>`:b}
        </div>
        <div data-chart-slot="vpd">${dt(M)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${o.calc_night_title}</div>
        <label class="slider-row" for="in-night-temp">
          <span>${o.calc_night_temp}</span>
          <strong id="out-night-temp">${h(t.nightTemp,c,1)} °C</strong>
        </label>
        <input
          id="in-night-temp"
          type="range"
          min="14"
          max="26"
          step="0.5"
          .value=${String(t.nightTemp)}
          @input=${A("nightTemp")}
        />
        <label class="slider-row" for="in-room-temp">
          <span>${o.calc_room_temp}</span>
          <strong id="out-room-temp">${h(t.roomTemp,c,1)} °C</strong>
        </label>
        <input
          id="in-room-temp"
          type="range"
          min="12"
          max="30"
          step="0.5"
          .value=${String(t.roomTemp)}
          @input=${A("roomTemp")}
        />
        <label class="slider-row" for="in-room-rh">
          <span>${o.calc_room_rh}</span>
          <strong id="out-room-rh">${t.roomRh}%</strong>
        </label>
        <input
          id="in-room-rh"
          type="range"
          min="25"
          max="85"
          step="1"
          .value=${String(t.roomRh)}
          @input=${A("roomRh")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${o.calc_night_rh_out}</div>
            <div class="metric-value" id="out-night-rh">
              ${h(l.nightRh,c,1)} <small>%</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${o.calc_delta_ah}</div>
            <div class="metric-value" id="out-delta-ah">
              ${l.deltaAh>=0?"+":""}${h(l.deltaAh,c,1)}
              <small>g/m³</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${o.calc_tent_ah}</div>
            <div class="metric-value" id="out-tent-ah">
              ${h(l.tentAh,c,1)} <small>g/m³</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${o.calc_room_ah}</div>
            <div class="metric-value" id="out-room-ah">
              ${h(l.roomAh,c,1)} <small>g/m³</small>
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
        <div data-chart-slot="night">${dt(w)}</div>
      </div>

      <div class="panel-card">
        <div class="panel-title">${o.calc_ec_title}</div>
        <label class="slider-row" for="in-ec">
          <span>${o.calc_ec_in}</span>
          <strong id="out-ec">${h(t.ecVal,c,2)} mS/cm</strong>
        </label>
        <input
          id="in-ec"
          type="range"
          min="0"
          max="3.2"
          step="0.05"
          .value=${String(t.ecVal)}
          @input=${A("ecVal")}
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
          <span>${o.calc_tap_ec}</span>
          <strong id="out-tap-ec">${h(t.tapEc,c,2)} mS/cm</strong>
        </label>
        <input
          id="in-tap-ec"
          type="range"
          min="0.1"
          max="1.5"
          step="0.05"
          .value=${String(t.tapEc)}
          @input=${A("tapEc")}
        />
        <label class="slider-row" for="in-base-ec">
          <span>${o.calc_base_ec}</span>
          <strong id="out-base-ec">${h(t.baseEc,c,2)} mS/cm</strong>
        </label>
        <input
          id="in-base-ec"
          type="range"
          min="0.05"
          max="0.8"
          step="0.05"
          .value=${String(t.baseEc)}
          @input=${A("baseEc")}
        />
        <label class="slider-row" for="in-mix-l">
          <span>${o.calc_volume_l}</span>
          <strong id="out-mix-l">${t.mixLiters} L</strong>
        </label>
        <input
          id="in-mix-l"
          type="range"
          min="1"
          max="100"
          step="1"
          .value=${String(t.mixLiters)}
          @input=${A("mixLiters")}
        />
        <div class="metric-grid">
          <div class="metric-tile">
            <div class="metric-label">${o.calc_tap_out}</div>
            <div class="metric-value" id="out-tap-l">
              ${h(p.tapL,c,1)} <small>L</small>
            </div>
          </div>
          <div class="metric-tile">
            <div class="metric-label">${o.calc_ro_out}</div>
            <div class="metric-value" id="out-ro-l">
              ${h(p.roL,c,1)} <small>L</small>
            </div>
          </div>
        </div>
        <div class="status-row">
          <span id="out-mix-badge" class="badge badge-ok">${l.mixNote}</span>
        </div>
      </div>
    </div>
  `}function Lr({loc:i,handbookMode:t,search:e}){let r=e.trim().toLowerCase();if(t==="glossary"){let n=Array.isArray(i.glossary)?i.glossary:[];return{matched:(r?n.filter(l=>[l.term,l.def,l.cat].join(" ").toLowerCase().includes(r)):n).length,total:n.length}}let a=Array.isArray(i.chapters)?i.chapters:[];return{matched:(r?a.filter(n=>[n.num,n.title,n.keywords||"",...n.points||[]].join(" ").toLowerCase().includes(r)):a).length,total:a.length}}function We({loc:i,handbookMode:t,search:e,docsUrl:r,callbacks:a}){let s=i.ui,n=t==="glossary",o=n?s.glossary_search_placeholder:s.search_placeholder,l=i.glossary_file||"glossary.md",c=e.trim().toLowerCase(),m=Lr({loc:i,handbookMode:t,search:e}),d;if(n){let f=(Array.isArray(i.glossary)?i.glossary:[]).filter(u=>c?[u.term,u.def,u.cat].join(" ").toLowerCase().includes(c):!0);d=f.length>0?f.map(u=>g`
              <div class="chapter-card">
                <div class="chapter-head">
                  <strong>${u.term}</strong>
                  <span class="badge badge-soft">${u.cat}</span>
                </div>
                <p class="hint" style="margin: 4px 0 6px;">${u.def}</p>
                <a
                  class="link-btn"
                  href=${r(u.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${s.read_chapter} ↗</a
                >
              </div>
            `):g`<p class="hint">${s.no_glossary_matches}</p>`}else{let f=(Array.isArray(i.chapters)?i.chapters:[]).filter(u=>c?[u.num,u.title,u.keywords||"",...u.points||[]].join(" ").toLowerCase().includes(c):!0);d=f.length>0?f.map(u=>g`
              <div class="chapter-card">
                <div class="chapter-head">
                  <span class="chapter-head-title">
                    <span class="chapter-num">${u.num}</span>
                    <strong>${u.title}</strong>
                  </span>
                </div>
                <ul class="clean-list">
                  ${(u.points||[]).map(M=>g`<li>${M}</li>`)}
                </ul>
                <a
                  class="link-btn"
                  href=${r(u.file)}
                  target="_blank"
                  rel="noopener noreferrer"
                  >${s.read_chapter} ↗</a
                >
              </div>
            `):g`<p class="hint">${s.no_matches}</p>`}return g`
    <div class="section-block">
      <div class="pill-row" style="margin-bottom: 10px;">
        <button
          type="button"
          class="pill ${n?"":"active"}"
          aria-pressed=${n?"false":"true"}
          data-hbmode="chapters"
          @click=${()=>a.onSelectHandbookMode("chapters")}
        >
          ${s.hb_chapters}
        </button>
        <button
          type="button"
          class="pill ${n?"active":""}"
          aria-pressed=${n?"true":"false"}
          data-hbmode="glossary"
          @click=${()=>a.onSelectHandbookMode("glossary")}
        >
          ${s.hb_glossary}
        </button>
      </div>
      <div class="search-bar-row">
        <input
          id="in-search"
          class="search-input"
          type="search"
          aria-label=${o}
          placeholder=${o}
          .value=${e}
          @input=${p=>{let f=p.target;f&&a.onSearchInput(f.value)}}
        />
        <span class="search-count" data-search-count aria-live="polite">
          ${m.matched} / ${m.total}
        </span>
      </div>
      <div class="chapter-grid" data-search-results>${d}</div>
      ${n?g`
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
  `}var St=class extends ct{};St.directiveName="unsafeSVG",St.resultType=2;var re=Ft(St);var Rr=["M60 76 C53 56 54 32 60 14 C66 32 67 56 60 76 Z","M58 76 C42 62 31 44 26 26 C40 38 51 54 58 76 Z","M62 76 C78 62 89 44 94 26 C80 38 69 54 62 76 Z","M57 77 C39 74 23 64 14 52 C28 56 44 64 57 77 Z","M63 77 C81 74 97 64 106 52 C92 56 76 64 63 77 Z"],Mr=["M60 76 L60 18","M58 75 L30 30","M62 75 L90 30","M57 76 L19 54","M63 76 L101 54"];function V(i,t,e,r,a=""){let s=Rr.map(o=>`<path d="${o}" fill="${i}" stroke="${t}" stroke-width="1.5" stroke-linejoin="round"/>`).join(""),n=Mr.map(o=>`<path d="${o}" stroke="${e}" stroke-width="${r}" stroke-linecap="round" fill="none"/>`).join("");return`${s}${n}<path d="M60 76 L60 92" stroke="${t}" stroke-width="2.2" stroke-linecap="round"/>${a}`}function Ze(i){let t="#2e9e5b",e="#7b8d81",r=i==="lower"||i==="whole"?t:e,a=i==="upper"||i==="whole"?t:e;return`
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" aria-hidden="true">
      <rect x="13" y="51" width="22" height="10" rx="2" fill="none" stroke="${e}" stroke-width="1.6"/>
      <path d="M24 51 L24 14" stroke="${i==="whole"?t:e}" stroke-width="2" stroke-linecap="round"/>
      <ellipse cx="24" cy="11" rx="5" ry="7" fill="${i==="flowers"||i==="whole"?"#d99b26":e}" opacity="0.9"/>
      <path d="M24 23 C14 19 9 20 7 24 C13 26 19 26 24 23 Z" fill="${a}"/>
      <path d="M24 23 C34 19 39 20 41 24 C35 26 29 26 24 23 Z" fill="${a}"/>
      <path d="M24 38 C12 34 7 37 5 42 C12 43 19 42 24 38 Z" fill="${r}"/>
      <path d="M24 38 C36 34 41 37 43 42 C36 43 29 42 24 38 Z" fill="${r}"/>
      ${i==="pests"?'<circle cx="28" cy="36" r="11" fill="none" stroke="#d9534f" stroke-width="1.6" stroke-dasharray="3 2"/><circle cx="33" cy="32" r="1.7" fill="#d9534f"/><circle cx="25" cy="39" r="1.5" fill="#d9534f"/>':""}
    </svg>
  `}function Ye(i){let t="";switch(i){case"n_def":t=V("#d9d157","#8f8a2c","#b8b03e",1.2);break;case"mg_def":t=V("#e6c949","#2c6b36","#1f6a30",2.2);break;case"k_def":t=V("#4c9a57","#a84a1e","#2d6b37",1.2,'<path d="M60 14 C65 24 66 36 64 48 M26 26 C34 34 41 44 46 54 M94 26 C86 34 79 44 74 54 M14 52 C24 56 34 61 42 66 M106 52 C96 56 86 61 78 66" stroke="#c85c22" stroke-width="3.2" stroke-linecap="round" fill="none"/>');break;case"p_def":t=V("#2a5c4d","#1a3c32","#1d4237",1.2,'<ellipse cx="58" cy="40" rx="5" ry="7" fill="#7c4b7d" opacity="0.82"/><ellipse cx="42" cy="52" rx="4.5" ry="3.5" fill="#8b5536" opacity="0.82"/><ellipse cx="76" cy="49" rx="5" ry="3.5" fill="#7c4b7d" opacity="0.8"/>');break;case"ca_def":t=V("#489652","#275d30","#2e6d38",1.2,'<circle cx="57" cy="34" r="3" fill="#9c421d"/><circle cx="63" cy="46" r="2.6" fill="#8c3917"/><circle cx="43" cy="47" r="2.8" fill="#a44820"/><circle cx="77" cy="42" r="2.5" fill="#9c421d"/><circle cx="31" cy="60" r="2.4" fill="#8c3917"/><circle cx="88" cy="58" r="2.3" fill="#9c421d"/>');break;case"fe_lock":t=V("#f2e04b","#1e6e2f","#186b2b",2.3);break;case"s_def":t=V("#cde368","#7e9b2f","#a9c44b",1.1);break;case"ph_fluct":t=V("#589956","#326334","#2e6334",1.2,'<path d="M56 26 Q64 31 61 42 Q54 37 56 26 Z" fill="#d9a52e" opacity="0.88"/><circle cx="44" cy="45" r="4" fill="#9c4b23" opacity="0.85"/><path d="M72 44 Q83 41 81 52 Q71 53 72 44 Z" fill="#d9a52e" opacity="0.85"/><circle cx="63" cy="54" r="3.2" fill="#8a3e1c" opacity="0.85"/>');break;case"ec_burn":t=V("#43944e","#245c2c","#2b6b34",1.2,'<path d="M58 20 L60 13 L62 20 Z M25 25 L31 32 L27 33 Z M95 25 L89 32 L93 33 Z M13 51 L21 55 L19 58 Z M107 51 L99 55 L101 58 Z" fill="#7d3414"/>');break;case"pm":t=V("#468f50","#25592d","#2b6935",1.2,'<ellipse cx="59" cy="36" rx="7" ry="5" fill="#f3f5f3" opacity="0.9"/><ellipse cx="44" cy="50" rx="6" ry="4" fill="#eef2ee" opacity="0.88"/><ellipse cx="77" cy="47" rx="6.5" ry="4" fill="#f3f5f3" opacity="0.88"/><circle cx="59" cy="36" r="2" fill="#d4ddd4"/>');break;case"mites":t=V("#4a9152","#275c2e","#2e6a36",1.1,'<g fill="#f5e373"><circle cx="57" cy="30" r="1.2"/><circle cx="62" cy="34" r="1.2"/><circle cx="59" cy="42" r="1.2"/><circle cx="45" cy="46" r="1.2"/><circle cx="49" cy="51" r="1.2"/><circle cx="74" cy="45" r="1.2"/><circle cx="78" cy="50" r="1.2"/><circle cx="34" cy="58" r="1.2"/></g><path d="M48 64 L72 64 M51 60 L69 68 M69 60 L51 68" stroke="#e4ece6" stroke-width="0.9" opacity="0.85"/>');break;case"thrips":t=V("#469150","#24582b","#2c6834",1.1,'<path d="M56 30 Q62 35 58 44 Q64 48 60 55 M38 46 Q46 50 49 57 M76 42 Q81 48 74 56" stroke="#dde6ec" stroke-width="3.2" stroke-linecap="round" fill="none" opacity="0.9"/><g fill="#1d2224"><circle cx="59" cy="36" r="1.1"/><circle cx="61" cy="48" r="1.1"/><circle cx="44" cy="51" r="1.1"/><circle cx="77" cy="49" r="1.1"/></g>');break;case"aphids":t=V("#4b9453","#275c2e","#2e6a36",1.1,'<g fill="#b5e048" stroke="#3e6b1e" stroke-width="0.8"><ellipse cx="59" cy="64" rx="2.6" ry="3.5"/><ellipse cx="64" cy="68" rx="2.4" ry="3.2"/><ellipse cx="55" cy="70" rx="2.4" ry="3.2"/><ellipse cx="61" cy="57" rx="2.2" ry="3"/></g><circle cx="74" cy="54" r="2.2" fill="#e6f2ff" opacity="0.85"/>');break;case"whiteflies":t=V("#489151","#275c2e","#2e6a36",1.1,'<g fill="#ffffff" stroke="#8a9ba8" stroke-width="0.8"><path d="M84 22 L92 17 L90 25 Z M84 22 L92 27 L90 19 Z"/><path d="M26 24 L18 19 L20 27 Z M26 24 L18 29 L20 21 Z"/><path d="M96 42 L104 38 L102 46 Z"/></g>');break;case"broad_mites":t='<path d="M56 78 C46 58 48 34 61 18 C67 34 73 48 64 78 Z" fill="#3a8a49" stroke="#1e592a" stroke-width="1.6"/><path d="M55 74 C36 68 25 52 33 42 C41 48 49 58 55 74 Z" fill="#469955" stroke="#1e592a" stroke-width="1.5"/><circle cx="78" cy="34" r="14" fill="#edf4ef" stroke="#2c6b36" stroke-width="2"/><line x1="88" y1="44" x2="100" y2="56" stroke="#2c6b36" stroke-width="3.2" stroke-linecap="round"/><text x="78" y="38" text-anchor="middle" font-size="10" font-weight="700" fill="#1e592a">60\xD7</text>';break;case"light_stress":t='<path d="M60 88 L60 54" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M60 58 C42 64 26 52 20 34 C32 48 46 52 60 50 Z" fill="#529e5a" stroke="#265c2d" stroke-width="1.6"/><path d="M60 58 C78 64 94 52 100 34 C88 48 74 52 60 50 Z" fill="#e6e68a" stroke="#8a8224" stroke-width="1.6"/><g stroke="#f0b429" stroke-width="2" stroke-linecap="round"><line x1="42" y1="12" x2="46" y2="24"/><line x1="60" y1="8" x2="60" y2="22"/><line x1="78" y1="12" x2="74" y2="24"/></g>';break;case"n_tox":t='<path d="M60 88 L60 40" stroke="#174723" stroke-width="3" stroke-linecap="round"/><path d="M60 46 C44 40 24 44 20 68 C27 56 42 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/><path d="M60 46 C76 40 96 44 100 68 C93 56 78 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/>';break;case"wind_burn":t='<path d="M64 88 L64 36" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M64 46 C82 40 96 42 102 48 C90 52 78 52 64 52 Z" fill="#4c9956" stroke="#265c2d" stroke-width="1.5"/><path d="M64 46 C48 40 38 52 44 68 C48 56 54 54 64 54 Z" fill="#3a7c43" stroke="#1d4d24" stroke-width="1.6"/><g stroke="#3498db" stroke-width="2" stroke-linecap="round" fill="none"><path d="M10 38 H32 L27 33"/><path d="M8 50 H30 L25 45"/><path d="M12 62 H32 L27 57"/></g>';break;case"overwater":t='<rect x="34" y="68" width="52" height="22" rx="4" fill="#3b5f7a" stroke="#244259" stroke-width="1.6"/><path d="M60 68 L60 32" stroke="#2b6b34" stroke-width="3"/><path d="M60 38 C42 28 24 42 26 64 C34 50 46 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M60 38 C78 28 96 42 94 64 C86 50 74 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M44 79 Q52 75 60 79 T76 79" stroke="#8fd3ff" stroke-width="2" fill="none"/>';break;case"underwater":t='<rect x="34" y="68" width="52" height="22" rx="4" fill="#b59268" stroke="#7d5f3c" stroke-width="1.6"/><path d="M60 68 L60 34" stroke="#5b8248" stroke-width="2.4"/><path d="M60 40 C48 46 38 56 34 66 C42 58 50 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M60 40 C72 46 82 56 86 66 C78 58 70 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M44 74 L50 82 L56 76 M68 74 L74 83" stroke="#6e4f2c" stroke-width="1.3" fill="none"/>';break;case"pythium":t='<rect x="30" y="54" width="60" height="36" rx="4" fill="#5e4736" stroke="#3d2c20" stroke-width="1.6"/><path d="M60 54 L60 22" stroke="#5d854c" stroke-width="2.6"/><path d="M60 28 C44 34 36 44 34 50 C44 44 52 38 60 35 Z" fill="#82ab62"/><path d="M60 28 C76 34 84 44 86 50 C76 44 68 38 60 35 Z" fill="#82ab62"/><path d="M60 56 C52 66 46 76 42 86 M60 56 C58 68 62 78 58 88 M60 56 C68 66 74 74 78 86" stroke="#7a431d" stroke-width="2.8" stroke-linecap="round" fill="none"/>';break;case"damping_off":t='<rect x="26" y="66" width="68" height="24" rx="4" fill="#3f5d70" stroke="#274050" stroke-width="1.6"/><path d="M60 66 L60 58" stroke="#6e3a1c" stroke-width="1.8"/><path d="M60 58 Q74 44 88 48" stroke="#559e58" stroke-width="2.6" fill="none" stroke-linecap="round"/><ellipse cx="90" cy="44" rx="8" ry="4" fill="#6ab86d"/><ellipse cx="92" cy="52" rx="7" ry="3.5" fill="#6ab86d"/>';break;case"botrytis":t='<path d="M60 14 C76 24 82 52 74 78 L46 78 C38 52 44 24 60 14 Z" fill="#4a8c4e" stroke="#255429" stroke-width="1.6"/><ellipse cx="60" cy="48" rx="11" ry="15" fill="#7d6e60" opacity="0.95"/><path d="M74 44 L98 34 L94 42 L76 48 Z" fill="#e5cc4e" stroke="#998422" stroke-width="1.2"/><path d="M60 78 L60 92" stroke="#2b6330" stroke-width="3"/>';break;case"hermie":t='<path d="M60 16 C74 26 78 52 72 76 L48 76 C42 52 46 26 60 16 Z" fill="#468c4d" stroke="#245429" stroke-width="1.6"/><path d="M55 34 Q60 24 64 34" stroke="#f5d536" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M64 46 Q72 38 71 49" stroke="#f5d536" stroke-width="3.6" stroke-linecap="round" fill="none"/><circle cx="48" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/><circle cx="72" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/>';break;case"foxtailing":t='<path d="M60 28 C74 36 78 56 72 78 L48 78 C42 56 46 36 60 28 Z" fill="#488f4f" stroke="#245429" stroke-width="1.6"/><path d="M58 34 L54 14 L62 28 L68 12 L70 34 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.4" stroke-linejoin="round"/><path d="M46 46 L36 30 L50 40 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.3"/><line x1="48" y1="8" x2="72" y2="8" stroke="#f0b429" stroke-width="2.5" stroke-linecap="round"/>';break;case"hlvd":t='<path d="M46 88 L46 46 L72 64" stroke="#6c7d55" stroke-width="2.6" stroke-linecap="round" fill="none"/><circle cx="46" cy="36" r="6" fill="#7ca368"/><circle cx="74" cy="64" r="5" fill="#7ca368"/><rect x="66" y="18" width="38" height="22" rx="6" fill="#edf4ef" stroke="#2c6b36" stroke-width="1.5"/><text x="85" y="33" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1e592a">PCR</text>';break;case"gnats":t='<rect x="20" y="62" width="80" height="28" rx="4" fill="#4e3d2f" stroke="#30241b" stroke-width="1.6"/><rect x="78" y="22" width="18" height="26" rx="2" fill="#f5d536" stroke="#a68c16" stroke-width="1.4"/><g fill="#1c1f22"><circle cx="38" cy="40" r="2.6"/><circle cx="56" cy="32" r="2.6"/><circle cx="48" cy="50" r="2.4"/><circle cx="86" cy="33" r="2"/></g><g stroke="#667" stroke-width="1"><line x1="34" y1="37" x2="42" y2="37"/><line x1="52" y1="29" x2="60" y2="29"/></g>';break;default:t=V("#4b9453","#275c2e","#2e6a36",1.2)}return`<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${t}</svg>`}function Er(i,t,e,r){if(!i||!i.ai_task_entity||!i.entities?.status||!t)return b;let a=b;if(t.error)a=g`
      <p class="hint" style="color: var(--error-color, #d9534f); margin-top: 8px;">
        ${e.ai_error} ${t.error}
      </p>
    `;else if(t.result){let s=t.result.camera_attached?e.ai_cam_yes:t.result.camera_skipped_reason==="dark_period_guard"?e.ai_cam_dark:e.ai_cam_no;a=g`
      <div class="ai-result-box">
        <div class="status-row" style="margin-bottom: 6px;">
          <span class="badge badge-soft">${i.name}</span>
          <span class="badge ${t.result.camera_attached?"badge-ok":"badge-soft"}">
            ${s}
          </span>
        </div>
        <pre class="ai-pre">${t.result.analysis||""}</pre>
      </div>
    `}return g`
    <div class="panel-card" style="margin-top: 12px;">
      <div class="panel-title">✨ ${e.ai_title} · ${i.name}</div>
      <form
        class="ai-input-row"
        id="form-ai-check"
        @submit=${s=>{s.preventDefault(),r.onRunAiCheck()}}
      >
        <input
          id="in-ai-focus"
          class="search-input"
          style="margin-bottom: 0; flex: 1;"
          type="text"
          aria-label=${e.ai_focus_placeholder}
          placeholder=${e.ai_focus_placeholder}
          .value=${t.focus}
          @input=${s=>{let n=s.target;n&&r.onAiFocusInput(n.value)}}
        />
        <button
          type="submit"
          class="pill active"
          id="btn-run-ai"
          ?disabled=${t.busy}
        >
          ${t.busy?e.ai_running:e.ai_run_btn}
        </button>
      </form>
      ${a}
    </div>
  `}function qe({loc:i,zoneId:t,symptomId:e,docsUrl:r,activeCtx:a,live:s,aiState:n,callbacks:o}){let l=i.ui,c=i.decimal_sep||".",m=Array.isArray(i.triage_zones)?i.triage_zones:[],d=m.find(u=>u.id===t)||m[0];if(!d)return{template:b,zoneId:t,symptomId:e};let p=d.symptoms.find(u=>u.id===e)||d.symptoms[0];return{template:g`
    <div class="section-block">
      <div class="step-label">${l.diag_step1}</div>
      <div class="zone-picker-wrap">
        ${re(Ze(d.id))}
        <div class="pill-row" style="margin-bottom: 0; flex: 1;">
          ${m.map(u=>g`
              <button
                type="button"
                class="pill ${u.id===d.id?"active":""}"
                aria-pressed=${u.id===d.id?"true":"false"}
                data-zone=${u.id}
                @click=${()=>o.onSelectZone(u.id,u.symptoms[0].id)}
              >
                ${u.label}
              </button>
            `)}
        </div>
      </div>
      <div class="step-label">${l.diag_step2}</div>
      <div class="pill-row">
        ${d.symptoms.map(u=>g`
            <button
              type="button"
              class="pill pill-sub ${u.id===p.id?"active":""}"
              aria-pressed=${u.id===p.id?"true":"false"}
              data-symptom=${u.id}
              @click=${()=>o.onSelectSymptom(u.id)}
            >
              ${u.label}
            </button>
          `)}
      </div>
      <div class="result-box">
        <div class="result-header">
          <div>
            <div class="eyebrow">${l.diag_cause}</div>
            <div class="result-title">${p.cause}</div>
          </div>
          <span class="badge badge-accent">${p.tag}</span>
        </div>
        <div class="diag-visual-row">
          <div class="symptom-svg-card">
            ${re(Ye(p.id))}
            <div class="symptom-svg-caption">${l.diag_svg_caption}</div>
          </div>
          <div style="flex: 1; min-width: 210px;">
            <p class="result-text" style="margin-top: 0;">
              <strong>${l.diag_why}:</strong> ${p.why}
            </p>
            <div class="result-subhead">${l.diag_check}</div>
            <div data-live-slot="diag-live">
              ${De(a,s,p.id,l,c)}
            </div>
            <ul class="clean-list">
              ${p.check.map(u=>g`<li>${u}</li>`)}
            </ul>
          </div>
        </div>
        <div class="result-subhead">${l.diag_action}</div>
        <p class="result-text">${p.action}</p>
        ${p.confused?g`
              <p class="result-text">
                <strong>${l.diag_confused}:</strong> ${p.confused}
              </p>
            `:b}
        <div class="result-footer">
          <span class="hint">${l.diag_note}</span>
          <a
            class="link-btn"
            href=${r(p.chapter)}
            target="_blank"
            rel="noopener noreferrer"
            >${l.read_chapter} ↗</a
          >
        </div>
      </div>
      ${Er(a,n,l,o)}
    </div>
  `,zoneId:d.id,symptomId:p.id}}function Qe(i){return i==="variable"?"badge-ok":i==="stepped"||i==="on_off"?"badge-info":i==="passive"?"badge-accent":"badge-soft"}function Fr(i){return i==="P0"?"badge-danger":i==="P1"?"badge-warn":i==="P2"?"badge-info":"badge-soft"}function Pr(i){return i==="core"?"imp-core":i==="high"?"imp-high":i==="situational"?"imp-situational":i==="not_needed"?"imp-not-needed":"imp-optional"}function Nr(i){return i==="full"?"badge-ok":i==="precision"?"badge-info":i==="starter"?"badge-accent":"badge-soft"}function Je({loc:i,lang:t,reports:e,recipesUrl:r,docsUrl:a,reportStateByEntity:s,callbacks:n}){let o=i.ui,l=i.decimal_sep||".",c=Array.isArray(e)?e:[],m=c.length>1,d=Array.isArray(i.chapters)&&i.chapters[0]?.file||"00-planning-and-setup-basics.md",p=o.setup_tiers||{},f=[{code:"T0",tier:"none",label:p.none||"Not configured"},{code:"T1",tier:"passive",label:p.passive||"Monitor only"},{code:"T2",tier:"on_off",label:p.on_off||"On / Off"},{code:"T3",tier:"stepped",label:p.stepped||"Stepped"},{code:"T4",tier:"variable",label:p.variable||"Variable / Loop"}];return g`
    <div class="section-block">
      ${m?g`<div class="panel-title">${o.setup_title}</div>`:b}
      <div class="tier-legend" aria-label=${o.setup_legend_title||"Control tiers"}>
        <span class="tier-legend-title">
          ${o.setup_legend_title||"Control tiers:"}
        </span>
        ${f.map(u=>g`
            <span class="tier-legend-item">
              <span class="badge ${Qe(u.tier)}">${u.code}</span>
              ${u.label}
            </span>
          `)}
      </div>

      ${c.map((u,M)=>{let w=u.i18n?.[t]||u.i18n?.en||u,A=Array.isArray(w.capabilities)?w.capabilities:[],N=Array.isArray(w.recommendations)?w.recommendations:[],E=h(Number(u.observed_hours||0),l,1),T=h(Number(u.observed_hours||0),l,0),H=h(Number(u.warmup_hours||72),l,0),k;N.length>0?k=g`<span class="badge badge-warn">
            ${o.setup_status_recs.replace("{count}",String(N.length))}
          </span>`:u.warmup_complete?k=g`<span class="badge badge-ok">${o.setup_status_ok}</span>`:k=g`<span class="badge badge-soft">
            ${o.setup_status_warmup.replace("{observed}",E).replace("{warmup}",H)}
          </span>`;let J=m?u.growbox:o.setup_title,L=u.status_entity_id||"",y=L&&s[L]||{scope:"current",busy:!1,statusText:"",statusKind:""};return g`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${J}</div>
              <div class="setup-header-badges">
                ${w.setup_stage_label?g`<span class="badge ${Nr(u.setup_stage)}">
                      ${w.setup_stage_label}
                    </span>`:b}
                ${k}
              </div>
            </div>

            <div class="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>${o.setup_col_importance||"Importance"}</th>
                    <th>${o.setup_col_subsystem}</th>
                    <th>${o.setup_col_tier}</th>
                    <th>${o.setup_col_details}</th>
                  </tr>
                </thead>
                <tbody>
                  ${A.map(x=>{let D=!!(x.tier&&x.tier!=="none"),_=x.importance==="not_needed"&&!D,I=x.tier_code?`${x.tier_code} \xB7 `:"",P=b;if(x.advisor_status==="bottleneck"&&x.recommendation_code){let B=`rec-${M}-${x.recommendation_code}`;P=g`<button
                        type="button"
                        class="setup-rec-link"
                        data-scroll-rec=${B}
                        @click=${()=>n.onScrollToRecommendation(B)}
                      >
                        ${o.setup_row_see_rec||"See recommendation \u2193"}
                      </button>`}else x.advisor_status==="room_ok"&&x.advisor_status_label?P=g`<span class="setup-row-status setup-row-ok">
                        ${x.advisor_status_label}
                      </span>`:x.advisor_status==="not_needed"&&x.advisor_status_label&&(P=g`<span class="hint">
                        ${x.advisor_status_label}
                      </span>`);return g`
                      <tr class=${D?"":"setup-row-muted"}>
                        <td class="setup-imp-cell ${Pr(x.importance)}">
                          ${x.importance_label||"\u2014"}
                        </td>
                        <td><strong>${x.label||x.subsystem||""}</strong></td>
                        <td>
                          ${_?g`<span class="badge badge-soft">
                                ${x.importance_label||"\u2014"}
                              </span>`:g`<span class="badge ${Qe(x.tier)}">
                                ${`${I}${x.tier_label||x.tier||""}`}
                              </span>`}
                        </td>
                        <td class="setup-detail-cell">
                          ${x.detail||P!==b?g`${x.detail||""}${P}`:g`<span class="hint">—</span>`}
                        </td>
                      </tr>
                    `})}
                </tbody>
              </table>
            </div>

            ${N.length>0?g`
                  <div class="panel-card" style="margin-top: 12px;">
                    <div class="panel-title">${o.setup_rec_heading}</div>
                    <ul class="setup-rec-list">
                      ${N.map(x=>g`
                          <li
                            class="setup-rec-item"
                            id=${`rec-${M}-${x.code||""}`}
                          >
                            <span class="badge ${Fr(x.priority)}">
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

            ${u.warmup_complete?N.length===0?g`
                    <div class="checklist-box">
                      <span class="badge badge-ok">
                        ${o.setup_all_good.replace("{observed}",T)}
                      </span>
                    </div>
                  `:b:g`
                  <div class="checklist-box">
                    <span class="hint">
                      ${o.setup_warmup_note.replace("{observed}",E).replaceAll("{warmup}",H)}
                    </span>
                  </div>
                `}

            ${L?g`
                  <div class="setup-download-bar">
                    <div class="panel-title" style="margin-bottom: 8px;">
                      ⬇ ${o.setup_report_title||"Download grow report"}
                    </div>
                    <div class="setup-download-controls">
                      <select
                        class="setup-download-select"
                        data-setup-report-scope=${L}
                        aria-label=${o.setup_report_scope_label||"Run scope"}
                        ?disabled=${y.busy}
                        .value=${y.scope}
                        @change=${x=>{let _=x.target?.value;(_==="current"||_==="latest"||_==="all")&&n.onChangeReportScope(L,_)}}
                      >
                        <option
                          value="current"
                          ?selected=${y.scope==="current"}
                        >
                          ${o.setup_report_scope_current||"Current run (interim)"}
                        </option>
                        <option
                          value="latest"
                          ?selected=${y.scope==="latest"}
                        >
                          ${o.setup_report_scope_latest||"Latest finished"}
                        </option>
                        <option value="all" ?selected=${y.scope==="all"}>
                          ${o.setup_report_scope_all||"All runs"}
                        </option>
                      </select>
                      ${["markdown","json","csv"].map(x=>{let D=x==="markdown"?"Markdown":x==="json"?"JSON":"CSV";return g`
                          <button
                            type="button"
                            class="mini-btn"
                            data-setup-report-format=${x}
                            data-setup-report-entity=${L}
                            data-setup-report-name=${u.growbox}
                            ?disabled=${y.busy}
                            @click=${()=>n.onDownloadReport(L,u.growbox,x)}
                          >
                            ⬇ ${D}
                          </button>
                        `})}
                    </div>
                    ${y.statusText?g`<div
                          class="setup-download-status ${y.statusKind}"
                          role="status"
                        >
                          ${y.statusText}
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
          >${o.setup_recipes_link} ↗</a
        >
        <a
          class="link-btn"
          href=${a(d)}
          target="_blank"
          rel="noopener noreferrer"
          >${o.setup_ch00_link} ↗</a
        >
      </div>
    </div>
  `}function Xe({loc:i,lang:t,config:e,genetics:r,phaseMetric:a,phases:s,substrates:n,activeCtx:o,live:l,liveEntries:c,allLiveZones:m,callbacks:d}){let p=i.ui,f=i.decimal_sep||".",u=o?.phase||e.active_phase||null,M=e.active_substrate||null,w=Array.isArray(e.active_entries)?e.active_entries:null,A=!!(w&&w.length>=2),N=w?w.filter(_=>Array.isArray(_.deviations)&&_.deviations.length>0):[],E=r==="autoflower",T=Number(e.autoflower_hours_on)||18,H=Math.max(0,Math.round((24-T)*10)/10),k=`${h(T,f)}/${h(H,f)}`,J=p.targets_genetics_auto.replace("{sched}",k),L=s.some(_=>!!_.akf_rh_cap_active),y=[{key:"vpd",label:p.chart_metric_vpd||"Leaf VPD"},{key:"temp",label:p.chart_metric_temp||"Temp \xB0C"},{key:"rh",label:p.chart_metric_rh||"RH %"},{key:"dli",label:p.chart_metric_dli||"DLI"}],x=Ue({phases:s,metric:a,lang:t,sep:f,activePhase:u,activeEntries:w,live:l,liveEntries:c,t:p}),D=Ve({substrates:n,lang:t,sep:f,activeSub:M,activeEntries:w,liveZones:m.length?m:l?.zones||[],t:p});return g`
    <div class="section-block">
      <div data-live-slot="targets-bar">
        ${He(o,l,p,f)}
      </div>

      ${N.length>0?g`
            <div class="deviations-box">
              <div class="panel-title" style="margin-bottom: 6px;">
                ${p.deviations_title}
              </div>
              ${N.map(_=>g`
                  <div class="deviation-group">
                    <div class="deviation-tent">${_.name}</div>
                    <ul class="clean-list">
                      ${(_.deviations||[]).map(I=>{let P=I.i18n?.[t]||I.i18n?.en||{};return g`
                          <li>
                            <strong>${P.label||""}:</strong>
                            <code>${P.configured||""}</code>
                            <span class="hint">
                              (${p.deviations_rec} ${P.recommended||""} ·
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
          ${p.chart_phase_title||p.targets_phases}
        </div>
        <div class="preset-row" style="margin-bottom: 0;">
          ${y.map(_=>g`
              <button
                type="button"
                class="mini-btn ${a===_.key?"active":""}"
                aria-pressed=${a===_.key?"true":"false"}
                data-chart-metric=${_.key}
                @click=${()=>d.onSelectPhaseMetric(_.key)}
              >
                ${_.label}
              </button>
            `)}
        </div>
      </div>
      <div data-chart-slot="phase-profile">${dt(x)}</div>

      <div class="targets-bar" style="margin-top: 14px;">
        <div class="panel-title">${p.targets_phases}</div>
        <div class="preset-row">
          <button
            type="button"
            class="mini-btn ${E?"":"active"}"
            aria-pressed=${E?"false":"true"}
            data-genetics="photoperiod"
            @click=${()=>d.onSelectGenetics("photoperiod")}
          >
            ${p.targets_genetics_photo}
          </button>
          <button
            type="button"
            class="mini-btn ${E?"active":""}"
            aria-pressed=${E?"true":"false"}
            data-genetics="autoflower"
            @click=${()=>d.onSelectGenetics("autoflower")}
          >
            ${J}
          </button>
        </div>
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${p.col_phase}</th>
              <th>${p.col_light}</th>
              <th>${p.col_temp}</th>
              <th>${p.col_rh}</th>
              <th>${p.col_vpd}</th>
              <th>${p.col_dli}</th>
              <th>${p.col_ppfd}</th>
            </tr>
          </thead>
          <tbody>
            ${s.map(_=>{let I=w?w.filter(U=>U.phase===_.phase).map(U=>U.name):[],P=w?I.length>0:_.phase===u,B=A&&I.length>0?`${p.active_badge} \xB7 ${I.join(", ")}`:p.active_badge,K=_.names?.[t]||_.names?.en||_.phase,Y=_.photoperiod_h===0?"0/24":E?k:`${h(_.photoperiod_h,f)}/${h(24-_.photoperiod_h,f)}`,G=`${h(_.day_temp_c[0],f)}\u2013${h(_.day_temp_c[1],f)}\xB0 / ${h(_.night_temp_c[0],f)}\u2013${h(_.night_temp_c[1],f)}\xB0`,v=`${h(_.target_rh_pct[0],f)}\u2013${h(_.target_rh_pct[1],f)}%${_.akf_rh_cap_active?"*":""}`,S=_.leaf_vpd_kpa?`${h(_.leaf_vpd_kpa[0],f,2)}\u2013${h(_.leaf_vpd_kpa[1],f,2)}`:"\u2014",R=_.dli_mol_m2_d?`${h(_.dli_mol_m2_d[0],f)}\u2013${h(_.dli_mol_m2_d[1],f)}`:"\u2014",F=E?_.ppfd_auto||_.ppfd_18h:_.ppfd_12h||_.ppfd_18h,j=F?`${F[0]}\u2013${F[1]}`:"\u2014";return g`
                <tr class=${P?"row-active":""}>
                  <td>
                    <strong>${K}</strong>
                    ${P?g` <span class="badge badge-ok">${B}</span>`:b}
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
      ${L?g`<div class="hint" style="margin-top: 6px;">${p.targets_akf_note}</div>`:b}

      <div class="panel-title" style="margin-top: 16px;">${p.targets_substrates}</div>
      <div data-chart-slot="substrate-vwc">${dt(D)}</div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>${p.col_sub}</th>
              <th>${p.col_vwc}</th>
              <th>${p.col_pulse}</th>
              <th>${p.col_ph}</th>
              <th>${p.col_ec}</th>
            </tr>
          </thead>
          <tbody>
            ${n.map(_=>{let I=w?w.filter(R=>Array.isArray(R.substrates)&&R.substrates.includes(_.substrate)).map(R=>R.name):[],P=w?I.length>0:_.substrate===M,B=A&&I.length>0?`${p.active_badge} \xB7 ${I.join(", ")}`:p.active_badge,K=_.names?.[t]||_.names?.en||_.substrate,Y=_.i18n?.[t]||_.i18n?.en||{},G=Y.ec_veg||"",v=Y.ec_flower||"",S=G===v?G:`${G} / ${v}`;return g`
                <tr class=${P?"row-active":""}>
                  <td>
                    <strong>${K}</strong>
                    ${P?g` <span class="badge badge-ok">${B}</span>`:b}
                  </td>
                  <td>
                    ${h(_.veg_vwc_pct[0],f)}–${h(_.veg_vwc_pct[1],f)}% /
                    ${h(_.flower_vwc_pct[0],f)}–${h(_.flower_vwc_pct[1],f)}%
                  </td>
                  <td>${_.pulse_seconds}s / ${_.soak_minutes}m</td>
                  <td><code>${Y.ph_range||""}</code></td>
                  <td><code>${S}</code></td>
                </tr>
              `})}
          </tbody>
        </table>
      </div>

      <div class="checklist-box">
        <div class="panel-title" style="margin-bottom: 4px;">
          ${p.drying_checklist_title}
        </div>
        <div class="hint" style="margin-bottom: 6px;">${p.drying_checklist_note}</div>
        <ul class="clean-list">
          ${p.drying_checklist_items.map(_=>g`<li>${_}</li>`)}
        </ul>
      </div>
    </div>
  `}var Hr="https://github.com/manndreas/kraut-control/blob/main/docs/guide",Dr="https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md",Ir="/kraut_control_static/field_guide_locale",Br=typeof import.meta<"u"&&import.meta.url?new URL(import.meta.url).search:"",pt=new Map,ae=new Map,tr="kraut_control_field_guide_state_v1",er=["diagnostics","calculators","targets","chapters","setup"];function rr(i){return i.trim().toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_+|_+$/g,"")}var ie=class extends Q{constructor(){super();this._rawConfig={};this._hass=null;this._langManual=!1;this._geneticsManual=!1;this._aiStateByTent={};this._reportStateByEntity={};this._lastLiveSig="";this._hydrated=!1;this._hydrating=!1;this._config={},this._lang="en",this._loadedLang=null,this._localeError=null,this._tab="diagnostics",this._handbookMode="chapters",this._selectedTentIdx=0,this._zoneId="lower",this._symptomId="n_def",this._genetics="photoperiod",this._phaseChartMetric="vpd",this._search="",this._ppfd=750,this._dliMode="ppfd_to_dli",this._targetDli=35,this._hours=12,this._airTemp=24.5,this._rh=52,this._leafOffset=-1.5,this._nightTemp=19,this._roomTemp=21,this._roomRh=48,this._ecVal=1.4,this._tapEc=.75,this._baseEc=.35,this._mixLiters=10,this._calcDirty=!1,this._liveTick=0,this._aiRev=0,this._reportRev=0,this._restoreSessionState()}static{this.styles=Ie}static{this.properties={_config:{state:!0},_lang:{state:!0},_loadedLang:{state:!0},_localeError:{state:!0},_tab:{state:!0},_handbookMode:{state:!0},_selectedTentIdx:{state:!0},_zoneId:{state:!0},_symptomId:{state:!0},_genetics:{state:!0},_phaseChartMetric:{state:!0},_search:{state:!0},_dliMode:{state:!0},_ppfd:{state:!0},_targetDli:{state:!0},_hours:{state:!0},_airTemp:{state:!0},_rh:{state:!0},_leafOffset:{state:!0},_nightTemp:{state:!0},_roomTemp:{state:!0},_roomRh:{state:!0},_ecVal:{state:!0},_tapEc:{state:!0},_baseEc:{state:!0},_mixLiters:{state:!0},_calcDirty:{state:!0},_liveTick:{state:!0},_aiRev:{state:!0},_reportRev:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-field-guide-card",initial_tab:"diagnostics"}}_restoreSessionState(){try{let r=(typeof window<"u"?window.sessionStorage:null)?.getItem?.(tr);if(!r)return;let a=JSON.parse(r);if(!a||typeof a!="object")return;if(typeof a.tab=="string"&&er.includes(a.tab)&&(this._tab=a.tab),(a.handbookMode==="chapters"||a.handbookMode==="glossary")&&(this._handbookMode=a.handbookMode),typeof a.selectedTentIdx=="number"&&Number.isInteger(a.selectedTentIdx)&&a.selectedTentIdx>=0&&(this._selectedTentIdx=a.selectedTentIdx),typeof a.zoneId=="string"&&a.zoneId&&(this._zoneId=a.zoneId),typeof a.symptomId=="string"&&a.symptomId&&(this._symptomId=a.symptomId),typeof a.search=="string"&&(this._search=a.search),a.langManual&&typeof a.lang=="string"&&a.lang&&(this._lang=a.lang,this._langManual=!0),a.geneticsManual&&(a.genetics==="photoperiod"||a.genetics==="autoflower")&&(this._genetics=a.genetics,this._geneticsManual=!0),(a.dliMode==="ppfd_to_dli"||a.dliMode==="dli_to_ppfd")&&(this._dliMode=a.dliMode),(a.phaseChartMetric==="vpd"||a.phaseChartMetric==="temp"||a.phaseChartMetric==="rh"||a.phaseChartMetric==="dli")&&(this._phaseChartMetric=a.phaseChartMetric),typeof a.calcDirty=="boolean"&&(this._calcDirty=a.calcDirty),this._calcDirty){let s=n=>{let o=a[n];return typeof o=="number"&&Number.isFinite(o)?o:null};this._ppfd=s("_ppfd")??this._ppfd,this._targetDli=s("_targetDli")??this._targetDli,this._hours=s("_hours")??this._hours,this._airTemp=s("_airTemp")??this._airTemp,this._rh=s("_rh")??this._rh,this._leafOffset=s("_leafOffset")??this._leafOffset,this._nightTemp=s("_nightTemp")??this._nightTemp,this._roomTemp=s("_roomTemp")??this._roomTemp,this._roomRh=s("_roomRh")??this._roomRh,this._ecVal=s("_ecVal")??this._ecVal,this._tapEc=s("_tapEc")??this._tapEc,this._baseEc=s("_baseEc")??this._baseEc,this._mixLiters=s("_mixLiters")??this._mixLiters}if(a.aiStateByTent&&typeof a.aiStateByTent=="object"){for(let[s,n]of Object.entries(a.aiStateByTent))if(n&&typeof n=="object"){let o=n;this._aiStateByTent[s]={focus:typeof o.focus=="string"?o.focus:"",busy:!1,result:o.result??null,error:typeof o.error=="string"?o.error:null}}}}catch{}}_persistSessionState(){try{let e=typeof window<"u"?window.sessionStorage:null;if(!e?.setItem)return;let r={};for(let[s,n]of Object.entries(this._aiStateByTent))r[s]={focus:n.focus||"",result:n.result??null,error:n.error??null};let a={tab:this._tab,handbookMode:this._handbookMode,selectedTentIdx:this._selectedTentIdx,zoneId:this._zoneId,symptomId:this._symptomId,search:this._search,lang:this._lang,langManual:this._langManual,genetics:this._genetics,geneticsManual:this._geneticsManual,phaseChartMetric:this._phaseChartMetric,dliMode:this._dliMode,calcDirty:this._calcDirty,aiStateByTent:r,_ppfd:this._ppfd,_targetDli:this._targetDli,_hours:this._hours,_airTemp:this._airTemp,_rh:this._rh,_leafOffset:this._leafOffset,_nightTemp:this._nightTemp,_roomTemp:this._roomTemp,_roomRh:this._roomRh,_ecVal:this._ecVal,_tapEc:this._tapEc,_baseEc:this._baseEc,_mixLiters:this._mixLiters};e.setItem(tr,JSON.stringify(a))}catch{}}_aiState(e){let r=e?.entry_id||e?.name||"default";return this._aiStateByTent[r]||(this._aiStateByTent[r]={focus:"",busy:!1,result:null,error:null}),this._aiStateByTent[r]}_availableLocales(){return Array.isArray(this._config.available_locales)&&this._config.available_locales.length>0?this._config.available_locales.map(e=>String(e).trim().toLowerCase()):["en","de"]}_normalizeLang(e){let r=this._availableLocales(),a=String(e||"en").trim().toLowerCase().replace("_","-").split("-")[0];return r.includes(a)?a:r[0]||"en"}_localeBaseUrl(){return String(this._config.locale_base_url||Ir).replace(/\/+$/,"")}_localeCacheKey(e){return`${this._localeBaseUrl()}|${e}`}_localeData(){return pt.get(this._localeCacheKey(this._lang))||(this._loadedLang?pt.get(this._localeCacheKey(this._loadedLang)):null)||pt.get(this._localeCacheKey("en"))||null}_ensureLocale(e){let r=this._localeCacheKey(e);if(pt.has(r)){this._loadedLang=e,this._localeError=null;return}let a=ae.get(r);if(!a){let s=this._localeBaseUrl(),n=async o=>{let l=`${s}/${encodeURIComponent(o)}.json${Br}`,c=await fetch(l);if(!c.ok)throw new Error(`HTTP ${c.status} (${o}.json)`);return await c.json()};a=(async()=>{try{let o=await n(e);return pt.set(r,o),o}catch(o){if(e!=="en"){let l=await n("en");return pt.set(this._localeCacheKey("en"),l),pt.set(r,l),l}throw o}finally{ae.delete(r)}})(),ae.set(r,a)}a.then(()=>{this._localeError=null,this._lang===e&&(this._loadedLang=e),this.requestUpdate()}).catch(s=>{this._localeError=s instanceof Error?s.message:String(s),this.requestUpdate()})}_needsConfigHydration(e){let r=Array.isArray(e.tent_contexts)&&e.tent_contexts.length>0,a=Array.isArray(e.phases)&&e.phases.length>0;return!r&&!a}_applyEffectiveConfig(e){if(this._config=e,!this._langManual&&e.language&&(this._lang=this._normalizeLang(e.language)),e.initial_tab&&er.includes(e.initial_tab)&&e.initial_tab===this._rawConfig.initial_tab&&(this._tab=e.initial_tab),typeof e.growbox=="string"&&e.growbox.trim()){let a=rr(e.growbox),n=this._tentContexts().findIndex(o=>o.entry_id===e.growbox||rr(o.name||"")===a);n>=0&&(this._selectedTentIdx=n)}let r=this._activeTent();if(!this._geneticsManual){let a=r?.genetics||e.active_genetics;a&&(this._genetics=a==="autoflower"?"autoflower":"photoperiod")}this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang)}async _hydrateFromBackend(){if(!(!this._hass||typeof this._hass.callWS!="function"||this._hydrating||this._hydrated)){this._hydrating=!0;try{let e={type:"kraut_control/field_guide_config"},r=this._rawConfig.language||this._hass.locale?.language||this._hass.language;typeof r=="string"&&r.trim()&&(e.language=r.trim()),this._rawConfig.growbox&&(e.growbox=this._rawConfig.growbox);let a=await this._hass.callWS(e);if(this._hydrated=!0,a&&typeof a=="object"){let s={...a,...this._rawConfig,phases:this._rawConfig.phases??a.phases,substrates:this._rawConfig.substrates??a.substrates,tent_contexts:this._rawConfig.tent_contexts??a.tent_contexts,setup_advisor:this._rawConfig.setup_advisor??a.setup_advisor,active_entries:this._rawConfig.active_entries??a.active_entries,live_telemetry:this._rawConfig.live_telemetry??a.live_telemetry};this._applyEffectiveConfig(s),this._lastLiveSig=this._computeLiveSignature(this._hass)}}catch{this._hydrated=!0}finally{this._hydrating=!1}}}setConfig(e){this._rawConfig=e||{},this._hydrated=!this._needsConfigHydration(this._rawConfig),this._applyEffectiveConfig(this._rawConfig),!this._hydrated&&this._hass&&this._hydrateFromBackend()}_computeLiveSignature(e){if(!e?.states)return"";let r=[];for(let a of this._tentContexts()){let s=a.entities;if(!s)continue;let n=[s.status,s.phase,s.temp,s.rh,s.vpd,s.dp_spread,s.condensation_risk,s.dli,s.ppfd,s.drying_eq,s.room_temp,s.room_rh];for(let o of s.zones||[])n.push(o.vwc,o.ec,o.ph,o.water_temp);for(let o of s.jars||[])n.push(o.rh);for(let o of n){if(!o)continue;let l=e.states[o],c=o===s.status?String(l?.attributes?.is_lights_on??""):"";r.push(`${o}=${l?.state??""}:${c}`)}}return r.join("|")}set hass(e){if(this._hass=e,!this._hydrated&&e&&!this._hydrating&&this._hydrateFromBackend(),!this._langManual&&e){let a=e.locale?.language||e.language;if(a){let s=this._normalizeLang(a);if(s!==this._lang){this._lang=s,this._calcDirty||this._syncLiveIntoCalculators(),this._ensureLocale(this._lang),this._lastLiveSig=this._computeLiveSignature(e);return}}}let r=this._computeLiveSignature(e);r!==this._lastLiveSig&&(this._lastLiveSig=r,this._calcDirty||this._syncLiveIntoCalculators(),this._liveTick+=1)}get hass(){return this._hass}getCardSize(){return 7}getGridOptions(){return{columns:"full",rows:"auto",min_columns:6}}_tentContexts(){return Array.isArray(this._config.tent_contexts)?this._config.tent_contexts:[]}_activeTent(){let e=this._tentContexts();return e.length?((this._selectedTentIdx>=e.length||this._selectedTentIdx<0)&&(this._selectedTentIdx=0),e[this._selectedTentIdx]):null}_readLive(e){return Ne(e,this._hass)}_docsUrl(e){let a=this._localeData()?.docs_lang||this._lang;return`${String(this._config.docs_base_url||Hr).replace(/\/+$/,"")}/${a}/${e}`}_phases(){return Array.isArray(this._config.phases)&&this._config.phases.length>0?this._config.phases:Le}_substrates(){return Array.isArray(this._config.substrates)&&this._config.substrates.length>0?this._config.substrates:Re}_calcInputs(){return{dliMode:this._dliMode,ppfd:this._ppfd,targetDli:this._targetDli,hours:this._hours,airTemp:this._airTemp,rh:this._rh,leafOffset:this._leafOffset,nightTemp:this._nightTemp,roomTemp:this._roomTemp,roomRh:this._roomRh,ecVal:this._ecVal,tapEc:this._tapEc,baseEc:this._baseEc,mixLiters:this._mixLiters}}_allLiveEntries(){return this._tentContexts().map(e=>({name:e.name,phase:e.phase,live:this._readLive(e)}))}_allLiveZones(){let e=this._tentContexts(),r=e.length>=2,a=[];for(let s of e){let n=this._readLive(s);for(let o of n?.zones||[])a.push({...o,label:r&&s.name?`${s.name} \xB7 ${o.name}`:o.name})}return a}_hasReadableLiveValues(e){let r=e?this._readLive(e):null,a=this._config.live_telemetry||{};return[r?.temp??a.air_temp_c,r?.rh??a.rh_pct,r?.ppfd??a.ppfd,r?.roomTemp??a.room_temp_c,r?.roomRh??a.room_rh_pct].some(n=>typeof n=="number"&&Number.isFinite(n))}_hasSetupAdvisor(){return Array.isArray(this._config.setup_advisor)&&this._config.setup_advisor.length>0}_tabKeys(){return this._hasSetupAdvisor()?["diagnostics","calculators","targets","setup","chapters"]:["diagnostics","calculators","targets","chapters"]}_reportState(e){return this._reportStateByEntity[e]||(this._reportStateByEntity[e]={scope:"current",busy:!1,statusText:"",statusKind:""}),this._reportStateByEntity[e]}_syncLiveIntoCalculators(){let e=this._activeTent(),r=e?this._readLive(e):null,a=this._config.live_telemetry||{},s=(l,c,m,d)=>{let p=Math.round(l/d)*d;return Math.min(m,Math.max(c,Number(p.toFixed(2))))},n=!1,o=(l,c,m,d,p,f)=>{if(typeof c!="number"||!Number.isFinite(c))return;let u=s(c,m,d,p);l!==u&&(f(u),n=!0)};return o(this._airTemp,r?.temp??a.air_temp_c,14,34,.5,l=>{this._airTemp=l}),o(this._rh,r?.rh??a.rh_pct,30,85,1,l=>{this._rh=l}),o(this._leafOffset,r?.leafOffset??a.leaf_offset_c,-3,1,.5,l=>{this._leafOffset=l}),o(this._ppfd,r?.ppfd??a.ppfd,100,1400,10,l=>{this._ppfd=l}),o(this._hours,r?.hoursOn??a.hours_on,6,24,1,l=>{this._hours=l}),o(this._roomTemp,r?.roomTemp??a.room_temp_c,12,30,.5,l=>{this._roomTemp=l}),o(this._roomRh,r?.roomRh??a.room_rh_pct,25,85,1,l=>{this._roomRh=l}),n}_resetCalculatorsToLive(){this._calcDirty=!1,this._syncLiveIntoCalculators(),this._persistSessionState()}_setCalcSliderValue(e,r){switch(e){case"ppfd":this._ppfd=r;break;case"targetDli":this._targetDli=r;break;case"hours":this._hours=r;break;case"airTemp":this._airTemp=r;break;case"rh":this._rh=r;break;case"leafOffset":this._leafOffset=r;break;case"nightTemp":this._nightTemp=r;break;case"roomTemp":this._roomTemp=r;break;case"roomRh":this._roomRh=r;break;case"ecVal":this._ecVal=r;break;case"tapEc":this._tapEc=r;break;case"baseEc":this._baseEc=r;break;case"mixLiters":this._mixLiters=r;break}this._calcDirty=!0,this._persistSessionState()}async _downloadSetupReport(e,r,a){if(!e||!this._hass)return;let s=this._reportState(e);if(s.busy)return;let n=this._localeData()?.ui;s.busy=!0,s.statusText=n?.setup_report_busy||"Preparing report\u2026",s.statusKind="",this._reportRev+=1;try{let o=await Xt(this._hass,{entityId:e,growboxName:r||"Growbox",runSelection:s.scope||"current",format:a});s.statusText=(n?.setup_report_done||"Downloaded {filename}").replace("{filename}",o.filename),s.statusKind="is-ok"}catch(o){let l=o instanceof Error?o.message:String(o);s.statusText=`${n?.setup_report_error||"Download failed:"} ${l}`,s.statusKind="is-error"}finally{s.busy=!1,this._reportRev+=1}}async _runAiCheck(){let e=this._activeTent();if(!e||!e.entities?.status||!this._hass)return;let r=this._aiState(e);if(!r.busy){r.busy=!0,r.error=null,this._aiRev+=1;try{let a={};r.focus.trim()&&(a.focus=r.focus.trim());let s=await this._hass.callWS({type:"call_service",domain:"kraut_control",service:"analyze_growbox",target:{entity_id:e.entities.status},service_data:a,return_response:!0});r.result=s?.response||s||null}catch(a){r.error=a instanceof Error?a.message:String(a)}finally{r.busy=!1,this._persistSessionState(),this._aiRev+=1}}}_onTabKeydown(e){let a=e.currentTarget?.getAttribute("data-tab");if(!a)return;let s=this._tabKeys(),n=s.indexOf(a);if(n<0)return;let o=-1;if(e.key==="ArrowRight"?o=(n+1)%s.length:e.key==="ArrowLeft"?o=(n-1+s.length)%s.length:e.key==="Home"?o=0:e.key==="End"&&(o=s.length-1),o<0)return;e.preventDefault();let l=s[o];this._tab=l,this._persistSessionState(),this.updateComplete.then(()=>{let c=this.shadowRoot?.getElementById(`tab-${l}`);c instanceof HTMLElement&&c.focus()})}_onTentSelectChange(e){let r=e.target;if(!r)return;let a=Number(r.value);if(!Number.isInteger(a)||a<0)return;this._selectedTentIdx=a,this._calcDirty=!1;let s=this._activeTent();!this._geneticsManual&&s?.genetics&&(this._genetics=s.genetics==="autoflower"?"autoflower":"photoperiod"),this._syncLiveIntoCalculators(),this._persistSessionState()}render(){this._liveTick,this._aiRev,this._reportRev;let e=this._localeData();if(!e){this._ensureLocale(this._lang);let d=this._localeError?`Failed to load Field Guide translations (${this._localeError}).`:"Loading Kraut Field Guide\u2026";return g`<ha-card><div class="hint">${d}</div></ha-card>`}let r=this._lang,a=e.ui,s=this._tabKeys(),n=s.includes(this._tab)?this._tab:"diagnostics",o=this._activeTent(),l=this._readLive(o),c=b;if(n==="diagnostics"){let d=qe({loc:e,zoneId:this._zoneId,symptomId:this._symptomId,docsUrl:p=>this._docsUrl(p),activeCtx:o,live:l,aiState:o?this._aiState(o):null,callbacks:{onSelectZone:(p,f)=>{this._zoneId=p,this._symptomId=f,this._persistSessionState()},onSelectSymptom:p=>{this._symptomId=p,this._persistSessionState()},onAiFocusInput:p=>{let f=this._activeTent();f&&(this._aiState(f).focus=p,this._persistSessionState(),this._aiRev+=1)},onRunAiCheck:()=>{this._runAiCheck()}}});this._zoneId=d.zoneId,this._symptomId=d.symptomId,c=d.template}else n==="calculators"?(this._calcDirty||this._syncLiveIntoCalculators(),c=Ke({loc:e,inputs:this._calcInputs(),activeCtx:o,hasLive:this._hasReadableLiveValues(o),calcDirty:this._calcDirty,live:l,callbacks:{onSliderInput:(d,p)=>this._setCalcSliderValue(d,p),onSelectDliMode:d=>{this._dliMode=d,this._persistSessionState()},onSelectHoursPreset:d=>{this._hours=d,this._calcDirty=!0,this._persistSessionState()},onResetLive:()=>this._resetCalculatorsToLive()}})):n==="targets"?c=Xe({loc:e,lang:r,config:this._config,genetics:this._genetics,phaseMetric:this._phaseChartMetric,phases:this._phases(),substrates:this._substrates(),activeCtx:o,live:l,liveEntries:this._allLiveEntries(),allLiveZones:this._allLiveZones(),callbacks:{onSelectPhaseMetric:d=>{this._phaseChartMetric=d,this._persistSessionState()},onSelectGenetics:d=>{this._genetics=d,this._geneticsManual=!0,this._persistSessionState()}}}):n==="setup"?c=Je({loc:e,lang:r,reports:this._config.setup_advisor||[],recipesUrl:this._config.hardware_recipes_url||Dr,docsUrl:d=>this._docsUrl(d),reportStateByEntity:this._reportStateByEntity,callbacks:{onScrollToRecommendation:d=>{this.shadowRoot?.getElementById(d)?.scrollIntoView?.({behavior:"smooth",block:"center"})},onChangeReportScope:(d,p)=>{this._reportState(d).scope=p,this._reportRev+=1},onDownloadReport:(d,p,f)=>{this._downloadSetupReport(d,p,f)}}}):c=We({loc:e,handbookMode:this._handbookMode,search:this._search,docsUrl:d=>this._docsUrl(d),callbacks:{onSelectHandbookMode:d=>{this._handbookMode=d,this._persistSessionState()},onSearchInput:d=>{this._search=d,this._persistSessionState()}}});let m=this._tentContexts();return g`
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${a.title}</div>
            <div class="subtitle">${a.subtitle}</div>
          </div>
          <div class="header-controls">
            ${m.length>=2?g`
                  <select
                    id="sel-tent"
                    class="tent-select"
                    aria-label=${a.tent_selector_label}
                    .value=${String(this._selectedTentIdx)}
                    @change=${this._onTentSelectChange}
                  >
                    ${m.map((d,p)=>g`
                        <option
                          value=${p}
                          ?selected=${p===this._selectedTentIdx}
                        >
                          ${d.name}
                        </option>
                      `)}
                  </select>
                `:b}
            <div
              class="lang-switch"
              role="group"
              aria-label=${a.lang_selector_label||"Language"}
            >
              ${this._availableLocales().map(d=>g`
                  <button
                    type="button"
                    class="lang-btn ${r===d?"active":""}"
                    aria-pressed=${r===d?"true":"false"}
                    data-lang=${d}
                    @click=${()=>{this._lang=d,this._langManual=!0,this._ensureLocale(d),this._persistSessionState()}}
                  >
                    ${d.toUpperCase()}
                  </button>
                `)}
            </div>
          </div>
        </div>
        <div class="tab-bar" role="tablist">
          ${s.map(d=>{let p=n===d;return g`
              <button
                type="button"
                class="tab-btn ${p?"active":""}"
                id=${`tab-${d}`}
                role="tab"
                aria-selected=${p?"true":"false"}
                aria-controls=${`panel-${d}`}
                tabindex=${p?"0":"-1"}
                data-tab=${d}
                @click=${()=>{this._tab=d,this._persistSessionState()}}
                @keydown=${this._onTabKeydown}
              >
                ${a.tabs[d]}
              </button>
            `})}
        </div>
        <div
          id=${`panel-${n}`}
          role="tabpanel"
          aria-labelledby=${`tab-${n}`}
        >
          ${c}
        </div>
        <div class="card-footer">
          <span>${a.footer_prefix}</span>
          <a
            class="footer-link"
            href="https://github.com/sponsors/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${a.footer_sponsors}</a
          >
          <span>·</span>
          <a
            class="footer-link"
            href="https://ko-fi.com/manndreas"
            target="_blank"
            rel="noopener noreferrer"
            >${a.footer_kofi}</a
          >
        </div>
      </ha-card>
    `}};X("kraut-control-field-guide-card",ie);ht({type:"kraut-control-field-guide-card",name:"KrautControl Field Guide",description:"Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",preview:!0});var se=class extends Q{constructor(){super();this._hass=null;this._lastFetchKey="";this._fetchSeq=0;this._config={},this._data=null,this._loading=!1,this._error=null}static{this.styles=st`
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
  `}static{this.properties={_config:{state:!0},_data:{state:!0},_loading:{state:!0},_error:{state:!0}}}static getStubConfig(){return{type:"custom:kraut-control-phase-tip-card",show_header:!0}}setConfig(e){this._config=e||{},this._lastFetchKey="",this._hass&&this._maybeRefresh()}set hass(e){this._hass=e,e&&this._maybeRefresh()}get hass(){return this._hass}getCardSize(){return 4}getGridOptions(){return{columns:12,rows:"auto"}}_resolvedLang(){return this._config.language||this._hass?.locale?.language||this._hass?.language||"en"}_computeWatchKey(){let e=this._resolvedLang(),r=this._config.growbox||"",a=this._config.entity||"",s=this._hass?.states,n=this._data?.phase_entity_id||a,o=this._data?.status_entity_id||"",l=n&&s?s[n]?.state??"":"",c=o&&s?String(s[o]?.attributes?.phase??""):"";return`${e}|${r}|${a}|${l}|${c}`}async _maybeRefresh(){if(!this._hass||typeof this._hass.callWS!="function")return;let e=this._computeWatchKey();if(e===this._lastFetchKey&&this._data!==null)return;this._lastFetchKey=e;let r=++this._fetchSeq;this._loading=!0,this._error=null;try{let a={type:"kraut_control/phase_tip",language:this._resolvedLang()};this._config.growbox&&(a.growbox=this._config.growbox),this._config.entity&&(a.entity_id=this._config.entity);let s=await this._hass.callWS(a);if(r!==this._fetchSeq)return;this._data=s,this._lastFetchKey=this._computeWatchKey()}catch(a){if(r!==this._fetchSeq)return;this._error=a instanceof Error?a.message:String(a)}finally{r===this._fetchSeq&&(this._loading=!1)}}render(){if(this._error)return g`
        <ha-card>
          <div class="pt-error">${this._error}</div>
        </ha-card>
      `;if(!this._data)return g`
        <ha-card>
          <div class="pt-hint">
            ${this._loading?"Loading KrautControl phase tip\u2026":"Waiting for KrautControl\u2026"}
          </div>
        </ha-card>
      `;if(!this._data.found)return g`
        <ha-card>
          <div class="pt-hint">
            ${this._data.empty_message||"No active KrautControl growbox found."}
          </div>
        </ha-card>
      `;let e=this._data,r=this._config.show_header!==!1,a=Array.isArray(e.deviations)?e.deviations:[],s=Array.isArray(e.tips)?e.tips:[],n=Array.isArray(e.substrate_tips)?e.substrate_tips:[];return g`
      <ha-card>
        ${r?g`
              <div class="pt-header">
                <div class="pt-heading">📖 ${e.heading}</div>
                ${e.growbox?g`<span class="pt-tent-badge">${e.growbox}</span>`:b}
              </div>
            `:b}

        <div class="pt-summary">
          <strong>${e.phase_title}</strong>
          ${e.targets_summary?g` · ${e.targets_label}:
                <span class="pt-targets">${e.targets_summary}</span>`:b}
        </div>

        ${a.length>0?g`
              <div class="pt-deviations">
                <em>${e.deviates_label}:</em>
                ${a.map((o,l)=>g`
                    ${l>0?" \xB7 ":" "}
                    ${o.label} <code>${o.configured}</code>
                    (${e.rec_short} <code>${o.recommended}</code>,
                    ${o.source})
                  `)}
              </div>
            `:b}

        <ul class="pt-list">
          ${s.map(o=>g`<li>${o}</li>`)}
          ${n.map(o=>g`
              <li>
                <strong>
                  ${o.label} (${o.name}, VWC <code>${o.vwc_band}%</code>):
                </strong>
                ${o.tip}
              </li>
            `)}
        </ul>

        ${e.chapter_url&&e.chapter_label?g`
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
    `}};X("kraut-control-phase-tip-card",se);ht({type:"kraut-control-phase-tip-card",name:"KrautControl Phase Tip",description:"Live contextual phase targets, custom-recipe deviations, and substrate tips that update automatically on phase changes.",preview:!0});
